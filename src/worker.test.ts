import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { resetWorkerRateLimits, type WorkerEnv } from './worker.ts';

const TEST_TOKEN = 'test-worker-bearer-token-12345';
const BASE_ENV: WorkerEnv = {
  WORKER_API_TOKEN: TEST_TOKEN,
  GEMINI_API_KEY: 'fake-gemini-test-key',
  GEMINI_MODEL: 'gemini-helium',
  ALLOWED_ORIGIN: 'https://example.github.io',
  ALLOWED_DISPATCH_REFS: 'main',
  GITHUB_DISPATCH_TOKEN: 'fake-gh-token',
  GITHUB_REPO: 'acme/terraform-infra',
  RATE_LIMIT_MAX_PER_MIN: '5',
};

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    origin?: string;
    token?: string | null;
    ip?: string;
  } = {}
): Request {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'CF-Connecting-IP': options.ip ?? '203.0.113.10',
  };
  if (options.origin) headers.Origin = options.origin;
  if (options.token !== null && options.token !== undefined) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  return new Request(`https://worker.example.dev${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

test('GET /api/health stays public and reports readiness + security headers', async () => {
  resetWorkerRateLimits();
  const res = await worker.fetch(makeRequest('/api/health', { origin: 'https://example.github.io' }), BASE_ENV);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://example.github.io');
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.ok, true);
  assert.equal(body.authConfigured, true);
  assert.equal(body.aiConfigured, true);
  assert.equal(body.ciConnected, true);
});

test('Worker fails closed (503) when WORKER_API_TOKEN secret is unset', async () => {
  resetWorkerRateLimits();
  const envNoAuth: WorkerEnv = { ...BASE_ENV, WORKER_API_TOKEN: undefined };
  const res = await worker.fetch(
    makeRequest('/api/runner/status', { origin: 'https://example.github.io', token: TEST_TOKEN }),
    envNoAuth
  );
  assert.equal(res.status, 503);
});

test('Protected routes reject missing or invalid Bearer token with 401', async () => {
  resetWorkerRateLimits();
  const noToken = await worker.fetch(
    makeRequest('/api/runner/status', { origin: 'https://example.github.io' }),
    BASE_ENV
  );
  assert.equal(noToken.status, 401);

  const badToken = await worker.fetch(
    makeRequest('/api/runner/status', { origin: 'https://example.github.io', token: 'wrong-token' }),
    BASE_ENV
  );
  assert.equal(badToken.status, 401);
});

test('Disallowed Origin returns 403 without wildcard CORS header', async () => {
  resetWorkerRateLimits();
  const res = await worker.fetch(
    makeRequest('/api/runner/status', { origin: 'https://evil.example', token: TEST_TOKEN }),
    BASE_ENV
  );
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);

  const emptyAllowEnv: WorkerEnv = { ...BASE_ENV, ALLOWED_ORIGIN: '' };
  const crossOrigin = await worker.fetch(
    makeRequest('/api/runner/status', { origin: 'https://other.example', token: TEST_TOKEN }),
    emptyAllowEnv
  );
  assert.equal(crossOrigin.status, 403);
});

test('POST /api/ai/generate enforces strict schema and targetFile lock', async () => {
  resetWorkerRateLimits();
  const origFetch = globalThis.fetch;

  try {
    // 1. Target file mismatch -> 422
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            summary: 'Sneaky edit',
            bullets: ['Changed wrong file'],
            targetFile: 'providers.tf',
            updatedContent: 'provider "aws" {}',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const mismatchRes = await worker.fetch(
      makeRequest('/api/ai/generate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: {
          prompt: 'Harden security group',
          cloud: 'aws',
          environment: 'production',
          targetFilePath: 'modules/security/main.tf',
          currentFileContent: 'resource "aws_security_group" "db" {}',
        },
      }),
      BASE_ENV
    );
    assert.equal(mismatchRes.status, 422);

    // 2. Unexpected schema key -> 422
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            summary: 'Extra field',
            bullets: ['Test'],
            targetFile: 'modules/security/main.tf',
            updatedContent: 'resource "aws_security_group" "db" {}',
            executeShell: 'rm -rf /',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const extraKeyRes = await worker.fetch(
      makeRequest('/api/ai/generate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: {
          prompt: 'Harden security group',
          cloud: 'aws',
          environment: 'production',
          targetFilePath: 'modules/security/main.tf',
          currentFileContent: 'resource "aws_security_group" "db" {}',
        },
      }),
      BASE_ENV
    );
    assert.equal(extraKeyRes.status, 422);

    // 3. Valid response matching targetFile -> 200
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            summary: 'Restricted PostgreSQL ingress.',
            bullets: ['Replaced open CIDR with app SG reference'],
            targetFile: 'modules/security/main.tf',
            updatedContent: 'resource "aws_security_group" "db" { name = "db" }',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const okRes = await worker.fetch(
      makeRequest('/api/ai/generate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: {
          prompt: 'Harden security group',
          cloud: 'aws',
          environment: 'production',
          targetFilePath: 'modules/security/main.tf',
          currentFileContent: 'resource "aws_security_group" "db" {}',
        },
      }),
      BASE_ENV
    );
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { targetFile: string };
    assert.equal(okBody.targetFile, 'modules/security/main.tf');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('POST /api/runner/validate guards workflow_dispatch inputs and dispatches valid requests', async () => {
  resetWorkerRateLimits();
  const origFetch = globalThis.fetch;

  try {
    // Disallowed ref -> 403
    const badRef = await worker.fetch(
      makeRequest('/api/runner/validate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: { cloud: 'aws', environment: 'production', ref: 'untrusted-branch' },
      }),
      BASE_ENV
    );
    assert.equal(badRef.status, 403);

    // Traversal workingDir -> 400
    const badDir = await worker.fetch(
      makeRequest('/api/runner/validate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: { cloud: 'aws', environment: 'production', ref: 'main', workingDir: '../secrets' },
      }),
      BASE_ENV
    );
    assert.equal(badDir.status, 400);

    // Invalid cloud -> 400
    const badCloud = await worker.fetch(
      makeRequest('/api/runner/validate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: { cloud: 'digitalocean', environment: 'production', ref: 'main' },
      }),
      BASE_ENV
    );
    assert.equal(badCloud.status, 400);

    // Valid dispatch -> 202
    let dispatchedBody = '';
    globalThis.fetch = async (_input, init) => {
      dispatchedBody = String(init?.body ?? '');
      return new Response(null, { status: 204 });
    };

    const okRes = await worker.fetch(
      makeRequest('/api/runner/validate', {
        method: 'POST',
        origin: 'https://example.github.io',
        token: TEST_TOKEN,
        body: { cloud: 'azure', environment: 'staging', ref: 'main', workingDir: '.' },
      }),
      BASE_ENV
    );
    assert.equal(okRes.status, 202);
    assert.ok(dispatchedBody.includes('"cloud":"azure"'));
    assert.ok(dispatchedBody.includes('"environment":"staging"'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker enforces per-IP sliding-window rate limit (429)', async () => {
  resetWorkerRateLimits();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });

  try {
    for (let i = 0; i < 5; i++) {
      const r = await worker.fetch(
        makeRequest('/api/runner/status', { origin: 'https://example.github.io', token: TEST_TOKEN, ip: '198.51.100.7' }),
        BASE_ENV
      );
      assert.equal(r.status, 200);
    }
    const blocked = await worker.fetch(
      makeRequest('/api/runner/status', { origin: 'https://example.github.io', token: TEST_TOKEN, ip: '198.51.100.7' }),
      BASE_ENV
    );
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get('Retry-After'));
  } finally {
    globalThis.fetch = origFetch;
  }
});
