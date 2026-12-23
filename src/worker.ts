/**
 * Production Cloudflare Workers backend for Terraform AI Studio.
 * Pairs directly with the static GitHub Pages frontend build.
 *
 * Deployment:
 *   cp wrangler.toml.example wrangler.toml
 *   npx wrangler deploy
 *   npx wrangler secret put WORKER_API_TOKEN
 *   npx wrangler secret put GEMINI_API_KEY
 *   npx wrangler secret put GITHUB_DISPATCH_TOKEN
 *
 * Safety Policy:
 *   This Worker NEVER executes automated `terraform apply`. It fails closed
 *   without WORKER_API_TOKEN, enforces strict CORS allowlists on protected
 *   routes, validates AI response schemas and target file confinement, and
 *   restricts GitHub workflow_dispatch inputs to strict allowlists.
 */

import {
  isSafeGitRef,
  isSafeRepositoryPath,
  isSafeWorkingDir,
  validateAiResponsePayload,
} from './utils/patchValidator';

export interface WorkerEnv {
  WORKER_API_TOKEN?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  ALLOWED_ORIGIN?: string;
  ALLOWED_DISPATCH_REFS?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO?: string;
  RATE_LIMIT_MAX_PER_MIN?: string;
}

const ALLOWED_CLOUDS = new Set(['aws', 'azure', 'gcp']);
const ALLOWED_ENVS = new Set(['dev', 'staging', 'production']);
const RATE_BUCKETS = new Map<string, number[]>();

export function resetWorkerRateLimits(): void {
  RATE_BUCKETS.clear();
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function verifyBearerAuth(request: Request, configuredToken?: string): { ok: boolean; status: 401 | 503; error?: string } {
  const expected = configuredToken?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'Worker WORKER_API_TOKEN secret is not configured. Protected routes fail closed.',
    };
  }
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization: Bearer token.' };
  }
  const provided = authHeader.slice('Bearer '.length).trim();
  if (!provided || !constantTimeEqual(provided, expected)) {
    return { ok: false, status: 401, error: 'Invalid Bearer token.' };
  }
  return { ok: true, status: 401 };
}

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
  if (RATE_BUCKETS.size > 500) {
    const firstKey = RATE_BUCKETS.keys().next().value;
    if (firstKey) RATE_BUCKETS.delete(firstKey);
  }
  return { limited: false, retryAfterSec: 0 };
}

function buildHeaders(
  request: Request,
  env: WorkerEnv,
  allowUnsetOriginForPublicHealth: boolean
): { headers: Record<string, string>; originAllowed: boolean } {
  const requestOrigin = request.headers.get('Origin') || '';
  const allowList = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const baseHeaders: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  };

  if (!requestOrigin) {
    if (allowList.length > 0) {
      baseHeaders['Access-Control-Allow-Origin'] = allowList[0];
    }
    return { originAllowed: true, headers: baseHeaders };
  }

  if (allowList.length === 0) {
    if (allowUnsetOriginForPublicHealth) {
      return { originAllowed: true, headers: baseHeaders };
    }
    // Never emit wildcard CORS on authenticated endpoints
    return { originAllowed: false, headers: baseHeaders };
  }

  if (allowList.includes(requestOrigin)) {
    baseHeaders['Access-Control-Allow-Origin'] = requestOrigin;
    return { originAllowed: true, headers: baseHeaders };
  }

  return { originAllowed: false, headers: baseHeaders };
}

function isValidRepoSlug(slug: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const isHealth = url.pathname === '/api/health';
    const { headers, originAllowed } = buildHeaders(request, env, isHealth);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: originAllowed ? 204 : 403, headers });
    }

    if (!originAllowed) {
      return new Response(JSON.stringify({ error: 'Origin not allowed by CORS policy.' }), {
        status: 403,
        headers,
      });
    }

    if (isHealth && request.method === 'GET') {
      return new Response(
        JSON.stringify({
          ok: true,
          runtime: 'cloudflare-workers',
          authConfigured: Boolean(env.WORKER_API_TOKEN?.trim()),
          aiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
          ciConnected: Boolean(env.GITHUB_DISPATCH_TOKEN && env.GITHUB_REPO && isValidRepoSlug(env.GITHUB_REPO)),
          safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
        }),
        { headers }
      );
    }

    // Require Bearer authentication on all non-health API endpoints
    const auth = verifyBearerAuth(request, env.WORKER_API_TOKEN);
    if (!auth.ok) {
      return new Response(JSON.stringify({ error: auth.error }), {
        status: auth.status,
        headers: { ...headers, ...(auth.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) },
      });
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const maxPerMin = Number(env.RATE_LIMIT_MAX_PER_MIN) || 20;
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
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), { status: 400, headers });
      }

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      const cloud = typeof body.cloud === 'string' ? body.cloud : '';
      const environment = typeof body.environment === 'string' ? body.environment : '';
      const compliance = typeof body.compliance === 'string' ? body.compliance.slice(0, 40) : 'CIS-Benchmark';
      const haTier = typeof body.haTier === 'string' ? body.haTier.slice(0, 32) : 'multi-az';
      const targetFilePath = typeof body.targetFilePath === 'string' ? body.targetFilePath.trim() : '';
      const currentFileContent =
        typeof body.currentFileContent === 'string' ? body.currentFileContent.slice(0, 24000) : '';

      if (!prompt || prompt.length > 2000) {
        return new Response(JSON.stringify({ error: 'Prompt must be between 1 and 2000 characters.' }), {
          status: 400,
          headers,
        });
      }
      if (!ALLOWED_CLOUDS.has(cloud)) {
        return new Response(JSON.stringify({ error: 'Invalid cloud provider. Use aws, azure, or gcp.' }), {
          status: 400,
          headers,
        });
      }
      if (!ALLOWED_ENVS.has(environment)) {
        return new Response(JSON.stringify({ error: 'Invalid environment. Use dev, staging, or production.' }), {
          status: 400,
          headers,
        });
      }
      if (!isSafeRepositoryPath(targetFilePath)) {
        return new Response(JSON.stringify({ error: 'Invalid or unsafe targetFilePath.' }), {
          status: 400,
          headers,
        });
      }

      const model = env.GEMINI_MODEL || 'gemini-helium';
      const systemInstruction = [
        'You are a Principal Cloud & Terraform Infrastructure Engineer.',
        'STRICT SAFETY POLICY: Never propose or generate automated `terraform apply` commands.',
        `TARGET FILE LOCK: You may ONLY modify "${targetFilePath}". Set "targetFile" strictly to "${targetFilePath}".`,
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

      const interaction = (await upstream.json().catch(() => null)) as { output_text?: unknown } | null;
      const raw = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
      if (!raw) {
        return new Response(JSON.stringify({ error: 'Model returned an empty response.' }), {
          status: 502,
          headers,
        });
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return new Response(JSON.stringify({ error: 'Model returned malformed JSON.' }), {
          status: 502,
          headers,
        });
      }

      const validation = validateAiResponsePayload({
        payload: parsed,
        expectedTargetFile: targetFilePath,
      });

      if (!validation.valid || !validation.data) {
        return new Response(
          JSON.stringify({ error: `AI patch rejected by strict validator: ${validation.errors.join(' ')}` }),
          { status: 422, headers }
        );
      }

      return new Response(
        JSON.stringify({
          mode: 'worker-proxy',
          model,
          summary: validation.data.summary,
          bullets: validation.data.bullets.slice(0, 5),
          warnings: validation.warnings,
          targetFile: validation.data.targetFile,
          updatedContent: validation.data.updatedContent,
        }),
        { headers }
      );
    }

    if (url.pathname === '/api/runner/validate' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), { status: 400, headers });
      }

      const cloud = typeof body.cloud === 'string' ? body.cloud : '';
      const environment = typeof body.environment === 'string' ? body.environment : '';
      const ref = typeof body.ref === 'string' ? body.ref.trim() : 'main';
      const workingDir = typeof body.workingDir === 'string' ? body.workingDir.trim() : '.';

      if (!ALLOWED_CLOUDS.has(cloud)) {
        return new Response(JSON.stringify({ error: 'Invalid cloud value. Use aws, azure, or gcp.' }), {
          status: 400,
          headers,
        });
      }
      if (!ALLOWED_ENVS.has(environment)) {
        return new Response(JSON.stringify({ error: 'Invalid environment value. Use dev, staging, or production.' }), {
          status: 400,
          headers,
        });
      }
      if (!isSafeGitRef(ref)) {
        return new Response(JSON.stringify({ error: 'Invalid git ref for workflow dispatch.' }), {
          status: 400,
          headers,
        });
      }

      const allowedRefs = (env.ALLOWED_DISPATCH_REFS || 'main')
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean);
      if (!allowedRefs.includes(ref)) {
        return new Response(
          JSON.stringify({ error: `Dispatch ref "${ref}" is not in ALLOWED_DISPATCH_REFS.` }),
          { status: 403, headers }
        );
      }

      if (!isSafeWorkingDir(workingDir)) {
        return new Response(JSON.stringify({ error: 'Invalid workingDir path.' }), {
          status: 400,
          headers,
        });
      }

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
              ref,
              inputs: {
                cloud,
                environment,
                working_dir: workingDir,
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
