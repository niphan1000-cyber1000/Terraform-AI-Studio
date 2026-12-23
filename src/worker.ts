/**
 * Production Cloudflare Workers backend for Terraform AI Studio.
 * Pairs directly with the static GitHub Pages frontend build.
 *
 * Deployment:
 *   cp wrangler.toml.example wrangler.toml
 *   npx wrangler deploy
 *   npx wrangler secret put GEMINI_API_KEY
 *   npx wrangler secret put GITHUB_DISPATCH_TOKEN
 *
 * Safety Policy:
 *   This Worker NEVER executes automated `terraform apply`. It only proxies
 *   validated AI code-generation prompts and dispatches/reads validation-only
 *   GitHub Actions CI workflows.
 */

import { validateAiPatch } from './utils/patchValidator';

export interface WorkerEnv {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_ORIGIN?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO?: string;
  RATE_LIMIT_MAX_PER_MIN?: string;
}

const ALLOWED_CLOUDS = new Set(['aws', 'azure', 'gcp']);
const RATE_BUCKETS = new Map<string, number[]>();

function isRateLimited(clientKey: string, maxPerMin: number): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowMs = 60_000;
  const recent = (RATE_BUCKETS.get(clientKey) ?? []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxPerMin) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    RATE_BUCKETS.set(clientKey, recent);
    return { limited: true, retryAfterSec };
  }
  recent.push(now);
  RATE_BUCKETS.set(clientKey, recent);
  // Keep isolate memory bounded
  if (RATE_BUCKETS.size > 500) {
    const firstKey = RATE_BUCKETS.keys().next().value;
    if (firstKey) RATE_BUCKETS.delete(firstKey);
  }
  return { limited: false, retryAfterSec: 0 };
}

function buildHeaders(request: Request, env: WorkerEnv): { headers: Record<string, string>; originAllowed: boolean } {
  const requestOrigin = request.headers.get('Origin') || '';
  const allowList = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let allowedOrigin = '';
  let originAllowed = true;

  if (allowList.length === 0) {
    allowedOrigin = requestOrigin || '*';
  } else if (!requestOrigin) {
    allowedOrigin = allowList[0];
  } else if (allowList.includes(requestOrigin)) {
    allowedOrigin = requestOrigin;
  } else {
    originAllowed = false;
    allowedOrigin = allowList[0];
  }

  return {
    originAllowed,
    headers: {
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    },
  };
}

function isValidRepoSlug(slug: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { headers, originAllowed } = buildHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: originAllowed ? 204 : 403, headers });
    }

    if (!originAllowed) {
      return new Response(JSON.stringify({ error: 'Origin not allowed by CORS policy.' }), {
        status: 403,
        headers,
      });
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const maxPerMin = Number(env.RATE_LIMIT_MAX_PER_MIN) || 20;

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return new Response(
        JSON.stringify({
          ok: true,
          runtime: 'cloudflare-workers',
          aiConfigured: Boolean(env.GEMINI_API_KEY),
          ciConnected: Boolean(env.GITHUB_DISPATCH_TOKEN && env.GITHUB_REPO && isValidRepoSlug(env.GITHUB_REPO)),
          safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
        }),
        { headers }
      );
    }

    // Apply rate limit on mutating/upstream routes
    if (request.method === 'POST' || url.pathname === '/api/runner/status') {
      const rate = isRateLimited(clientIp, maxPerMin);
      if (rate.limited) {
        return new Response(
          JSON.stringify({ error: 'Rate limit exceeded. Please wait before retrying.' }),
          {
            status: 429,
            headers: { ...headers, 'Retry-After': String(rate.retryAfterSec) },
          }
        );
      }
    }

    if (url.pathname === '/api/ai/generate' && request.method === 'POST') {
      if (!env.GEMINI_API_KEY) {
        return new Response(
          JSON.stringify({
            error: 'Worker GEMINI_API_KEY secret is not configured.',
            code: 'KEY_UNAVAILABLE',
          }),
          { status: 503, headers }
        );
      }

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) {
        return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), { status: 400, headers });
      }

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const cloud = typeof body.cloud === 'string' && ALLOWED_CLOUDS.has(body.cloud) ? body.cloud : 'aws';
      const environment = typeof body.environment === 'string' ? body.environment.slice(0, 32) : 'production';
      const compliance = typeof body.compliance === 'string' ? body.compliance.slice(0, 40) : 'CIS-Benchmark';
      const haTier = typeof body.haTier === 'string' ? body.haTier.slice(0, 32) : 'multi-az';
      const targetFilePath = typeof body.targetFilePath === 'string' ? body.targetFilePath.slice(0, 120) : 'main.tf';
      const currentFileContent =
        typeof body.currentFileContent === 'string' ? body.currentFileContent.slice(0, 24000) : '';

      if (!prompt || prompt.length > 2000) {
        return new Response(JSON.stringify({ error: 'Prompt must be between 1 and 2000 characters.' }), {
          status: 400,
          headers,
        });
      }

      const model = env.GEMINI_MODEL || 'gemini-helium';
      const systemInstruction = [
        'You are a Principal Cloud & Terraform Infrastructure Engineer.',
        'STRICT SAFETY POLICY: Never propose or generate automated `terraform apply` commands.',
        'Produce minimal, targeted HCL patches that satisfy the requested compliance baseline and HA tier.',
        'Return valid JSON matching: { "summary": string, "bullets": string[], "targetFile": string, "updatedContent": string }.',
      ].join(' ');

      const userInput = [
        `Cloud Provider: ${cloud.toUpperCase()}`,
        `Environment: ${environment}`,
        `Compliance Baseline: ${compliance}`,
        `HA Tier: ${haTier}`,
        `Target File: ${targetFilePath}`,
        `Requirement: ${prompt}`,
        '',
        'Current File Content:',
        currentFileContent,
      ].join('\n');

      const upstream = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          model,
          input: userInput,
          system_instruction: systemInstruction,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                targetFile: { type: 'string' },
                updatedContent: { type: 'string' },
              },
              required: ['summary', 'bullets', 'targetFile', 'updatedContent'],
            },
          },
        }),
      });

      if (!upstream.ok) {
        return new Response(
          JSON.stringify({ error: `Upstream Gemini API error (HTTP ${upstream.status}).` }),
          { status: 502, headers }
        );
      }

      const interaction = (await upstream.json()) as { output_text?: string };
      const raw = interaction.output_text?.trim();
      if (!raw) {
        return new Response(JSON.stringify({ error: 'Model returned an empty response.' }), {
          status: 502,
          headers,
        });
      }

      let parsed: { summary?: string; bullets?: string[]; targetFile?: string; updatedContent?: string };
      try {
        parsed = JSON.parse(raw) as typeof parsed;
      } catch {
        return new Response(JSON.stringify({ error: 'Model returned malformed JSON.' }), {
          status: 502,
          headers,
        });
      }

      const finalTarget = parsed.targetFile || targetFilePath;
      const finalContent = typeof parsed.updatedContent === 'string' ? parsed.updatedContent : currentFileContent;
      const check = validateAiPatch({ targetFile: finalTarget, updatedContent: finalContent });

      if (!check.valid) {
        return new Response(
          JSON.stringify({ error: `AI patch rejected by validator: ${check.errors.join(' ')}` }),
          { status: 422, headers }
        );
      }

      return new Response(
        JSON.stringify({
          mode: 'worker-proxy',
          model,
          summary: parsed.summary || 'Generated targeted Terraform update.',
          bullets: Array.isArray(parsed.bullets) ? parsed.bullets.slice(0, 5) : [],
          warnings: check.warnings,
          targetFile: finalTarget,
          updatedContent: finalContent,
        }),
        { headers }
      );
    }

    if (url.pathname === '/api/runner/validate' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        cloud?: string;
        environment?: string;
        ref?: string;
      };

      if (env.GITHUB_DISPATCH_TOKEN && env.GITHUB_REPO && isValidRepoSlug(env.GITHUB_REPO)) {
        const dispatchRes = await fetch(
          `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/tf-validate.yml/dispatches`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'terraform-ai-studio-worker',
            },
            body: JSON.stringify({
              ref: typeof body.ref === 'string' ? body.ref.slice(0, 64) : 'main',
              inputs: {
                cloud: typeof body.cloud === 'string' && ALLOWED_CLOUDS.has(body.cloud) ? body.cloud : 'aws',
                environment: typeof body.environment === 'string' ? body.environment.slice(0, 32) : 'production',
              },
            }),
          }
        );

        return new Response(
          JSON.stringify({
            mode: 'connected',
            dispatched: dispatchRes.ok,
            status: dispatchRes.status,
            safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
          }),
          { status: dispatchRes.ok ? 202 : 502, headers }
        );
      }

      return new Response(
        JSON.stringify({
          mode: 'simulated',
          dispatched: false,
          safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
          message: 'Bind GITHUB_DISPATCH_TOKEN and GITHUB_REPO secrets to trigger live GitHub Actions.',
          checks: ['terraform-fmt', 'terraform-validate', 'tflint', 'checkov', 'trivy'],
        }),
        { headers }
      );
    }

    if (url.pathname === '/api/runner/status' && request.method === 'GET') {
      if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_REPO || !isValidRepoSlug(env.GITHUB_REPO)) {
        return new Response(
          JSON.stringify({ mode: 'simulated', runs: [], safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY' }),
          { headers }
        );
      }

      const runsRes = await fetch(
        `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/tf-validate.yml/runs?per_page=5`,
        {
          headers: {
            Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'terraform-ai-studio-worker',
          },
        }
      );

      if (!runsRes.ok) {
        return new Response(
          JSON.stringify({ error: `Failed to fetch workflow runs (${runsRes.status}).` }),
          { status: 502, headers }
        );
      }

      const data = (await runsRes.json()) as {
        workflow_runs?: Array<{
          id: number;
          status: string;
          conclusion: string | null;
          html_url: string;
          head_branch: string;
          created_at: string;
        }>;
      };

      const runs = (data.workflow_runs ?? []).map((r) => ({
        id: r.id,
        status: r.status,
        conclusion: r.conclusion,
        url: r.html_url,
        branch: r.head_branch,
        createdAt: r.created_at,
      }));

      return new Response(JSON.stringify({ mode: 'connected', runs }), { headers });
    }

    return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404, headers });
  },
};
