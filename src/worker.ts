/**
 * Reference Cloudflare Workers backend for Terraform AI Studio.
 * Designed to pair with the static GitHub Pages frontend build.
 *
 * Deployment:
 *   npx wrangler deploy src/worker.ts --name terraform-ai-studio-api
 *   npx wrangler secret put GEMINI_API_KEY
 *   npx wrangler secret put GITHUB_DISPATCH_TOKEN
 *
 * Safety Policy:
 *   This Worker NEVER executes automated `terraform apply`. It only proxies
 *   AI code-generation prompts and dispatches validation-only CI workflows.
 */

export interface WorkerEnv {
  GEMINI_API_KEY?: string;
  ALLOWED_ORIGIN?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO?: string;
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json',
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const origin = env.ALLOWED_ORIGIN || '*';
    const headers = corsHeaders(origin);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return new Response(
        JSON.stringify({
          ok: true,
          runtime: 'cloudflare-workers',
          aiConfigured: Boolean(env.GEMINI_API_KEY),
          ciConnected: Boolean(env.GITHUB_DISPATCH_TOKEN && env.GITHUB_REPO),
          safetyPolicy: 'NO_AUTOMATED_APPLY',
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

      if (env.GITHUB_DISPATCH_TOKEN && env.GITHUB_REPO) {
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
              ref: body.ref || 'main',
              inputs: {
                cloud: body.cloud || 'aws',
                environment: body.environment || 'production',
              },
            }),
          }
        );

        return new Response(
          JSON.stringify({
            mode: 'connected',
            dispatched: dispatchRes.ok,
            status: dispatchRes.status,
            safetyPolicy: 'NO_AUTOMATED_APPLY',
          }),
          { status: dispatchRes.ok ? 202 : 502, headers }
        );
      }

      return new Response(
        JSON.stringify({
          mode: 'simulated',
          dispatched: false,
          safetyPolicy: 'NO_AUTOMATED_APPLY',
          message: 'Bind GITHUB_DISPATCH_TOKEN and GITHUB_REPO secrets to trigger live GitHub Actions.',
          checks: ['terraform-fmt', 'terraform-validate', 'tflint', 'checkov', 'trivy'],
        }),
        { headers }
      );
    }

    return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404, headers });
  },
};
