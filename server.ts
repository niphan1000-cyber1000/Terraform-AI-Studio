import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_CLOUDS = new Set(['aws', 'azure', 'gcp']);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const geminiReady = Boolean(getGeminiClient());
    res.json({
      ok: true,
      mode: geminiReady ? 'server-proxy-ready' : 'offline-fallback',
      geminiConfigured: geminiReady,
      ciRunnerConnected: false,
      safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
    });
  });

  app.post('/api/ai/generate', async (req, res) => {
    const body = req.body as {
      prompt?: unknown;
      cloud?: unknown;
      environment?: unknown;
      compliance?: unknown;
      haTier?: unknown;
      targetFilePath?: unknown;
      currentFileContent?: unknown;
    };

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const cloud = typeof body.cloud === 'string' && ALLOWED_CLOUDS.has(body.cloud) ? body.cloud : 'aws';
    const environment = typeof body.environment === 'string' ? body.environment.slice(0, 32) : 'production';
    const compliance = typeof body.compliance === 'string' ? body.compliance.slice(0, 40) : 'CIS-Benchmark';
    const haTier = typeof body.haTier === 'string' ? body.haTier.slice(0, 32) : 'multi-az';
    const targetFilePath = typeof body.targetFilePath === 'string' ? body.targetFilePath.slice(0, 120) : 'main.tf';
    const currentFileContent =
      typeof body.currentFileContent === 'string' ? body.currentFileContent.slice(0, 24000) : '';

    if (!prompt || prompt.length > 2000) {
      res.status(400).json({ error: 'Prompt must be between 1 and 2000 characters.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Server GEMINI_API_KEY is not configured. Switch to Simulated / Offline Mode or configure a custom endpoint.',
        code: 'KEY_UNAVAILABLE',
      });
      return;
    }

    try {
      const systemInstruction = [
        'You are a Principal Cloud & Terraform Infrastructure Engineer.',
        'STRICT SAFETY POLICY: Never propose or generate automated `terraform apply` commands.',
        'Produce minimal, targeted HCL patches that satisfy the requested compliance baseline and HA tier.',
        'Return valid JSON matching the requested schema: { "summary": string, "bullets": string[], "targetFile": string, "updatedContent": string }.',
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

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: userInput,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string', description: 'Concise 1-2 sentence explanation of the change.' },
              bullets: {
                type: 'array',
                items: { type: 'string' },
                description: '2-4 short engineering highlights.',
              },
              targetFile: { type: 'string', description: 'Relative path of the modified Terraform file.' },
              updatedContent: {
                type: 'string',
                description: 'Complete updated HCL/file content for targetFile preserving existing valid blocks.',
              },
            },
            required: ['summary', 'bullets', 'targetFile', 'updatedContent'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'Model returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        summary?: string;
        bullets?: string[];
        targetFile?: string;
        updatedContent?: string;
      };

      res.json({
        mode: 'server-proxy',
        model: 'gemini-helium',
        summary: parsed.summary || 'Generated targeted Terraform update.',
        bullets: Array.isArray(parsed.bullets) ? parsed.bullets.slice(0, 5) : [],
        targetFile: parsed.targetFile || targetFilePath,
        updatedContent: typeof parsed.updatedContent === 'string' ? parsed.updatedContent : currentFileContent,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upstream AI error';
      res.status(502).json({ error: `AI generation failed: ${message}` });
    }
  });

  app.post('/api/runner/validate', (_req, res) => {
    res.json({
      mode: 'simulated',
      safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
      note: 'Simulated / Offline Runner active. Connect Cloudflare Worker + GitHub Actions for real terraform validate/tflint/checkov/trivy runs.',
      executedAt: new Date().toISOString(),
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Terraform AI Studio server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
