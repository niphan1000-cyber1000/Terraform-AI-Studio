# Terraform AI Studio (`v0.2.0`)

Multi-cloud Terraform engineering workspace for designing AWS, Azure, and GCP architectures, reviewing modular HCL, visualizing topology with React Flow, enforcing security policy gates, and preparing PR-only GitHub Actions workflows.

> **Safety Policy — Strict Human-in-the-Loop:** Automated `terraform apply` is intentionally excluded from generated HCL, AI system instructions, the Cloudflare Worker, the Express proxy, and all GitHub Actions workflows.

## Local Development

```bash
npm ci
cp .env.example .env
npm run dev
```

Verify types, unit + Worker integration tests, and the production bundle:

```bash
npm run lint
npm test
npm run build
```

Export generated templates for any cloud into a local inspection folder (runs brace-balance and safety-policy checks automatically):

```bash
npx tsx scripts/export-templates.ts aws production .tf-check/aws
npx tsx scripts/export-templates.ts azure production .tf-check/azure
npx tsx scripts/export-templates.ts gcp production .tf-check/gcp
```

## Architecture & Security Controls

- **Static frontend (`src/`)**: GitHub Pages-compatible React 19 + TypeScript + Vite SPA (`base: './'`).
- **Local Express proxy (`server.ts`)**: Reads `GEMINI_API_KEY` from server environment only. Enforces `ALLOWED_ORIGIN`, security headers, sliding-window rate limits, strict JSON response schema validation, and target-file locking.
- **Cloudflare Worker (`src/worker.ts`)**: Fails closed (`503`) unless `WORKER_API_TOKEN` is bound. All non-health routes require constant-time `Authorization: Bearer <WORKER_API_TOKEN>`, strict CORS origin matching (no wildcard `*` on protected routes), per-IP rate limiting, strict AI response schema validation + `targetFile` lock, and allowlisted `workflow_dispatch` inputs (`cloud`, `environment`, `ref`, `workingDir`).
- **Honest Validation States**: Offline browser checks (`static-hcl`) are distinguished from CI-runner tools (`terraform-fmt`, `terraform-validate`, `tflint`, `checkov`, `trivy`). Simulated checks display `SIMULATED` / `QUEUED` rather than `PASS`.

## Deployment Guide

### 1. GitHub Pages (Static Frontend)
1. Commit `package-lock.json` alongside `package.json` so CI uses locked `npm ci`.
2. In repository **Settings → Pages → Build and deployment → Source**, choose **GitHub Actions**.
3. Push to `main`. `.github/workflows/deploy-pages.yml` runs `npm run lint`, `npm test`, and `npm run build` in `verify_and_build` before the `deploy` job can run.

### 2. Cloudflare Worker Backend (`src/worker.ts`)
1. Copy `wrangler.toml.example` to `wrangler.toml` and set `ALLOWED_ORIGIN`, `ALLOWED_DISPATCH_REFS`, and `GITHUB_REPO`.
2. Deploy and bind secrets (never commit secret values):
   ```bash
   npx wrangler deploy
   npx wrangler secret put WORKER_API_TOKEN
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put GITHUB_DISPATCH_TOKEN
   ```
3. In the app's **AI Engine Settings**, select **Cloudflare Workers Proxy URL**, enter your deployed Worker URL, and provide `WORKER_API_TOKEN` in the session-memory-only Bearer Token field (never stored in `localStorage`).

### 3. Real Terraform Validation CI (AWS / Azure / GCP)
`.github/workflows/tf-validate.yml` exports AWS, Azure, and GCP templates via `scripts/export-templates.ts` and runs real `terraform fmt -check -recursive`, `terraform init -backend=false`, `terraform validate -json`, `tflint`, `checkov`, and `trivy` across all three clouds in a GitHub Actions matrix.
