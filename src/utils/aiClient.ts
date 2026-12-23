import type {
  AiEngineConfig,
  CloudProvider,
  ComplianceBaseline,
  EnvironmentPreset,
  HaTier,
  TfFile,
} from '../types/terraform';
import { applySimulatedRequirementPatch } from './terraformEngine';
import { validateAiPatch } from './patchValidator';

export interface AiPatchResult {
  files: TfFile[];
  summary: string;
  bullets: string[];
  targetFile: string;
  sourceLabel: string;
  isSimulated: boolean;
}

export interface AiPatchRequest {
  prompt: string;
  cloud: CloudProvider;
  environment: EnvironmentPreset;
  compliance: ComplianceBaseline;
  haTier: HaTier;
  files: TfFile[];
  targetFilePath: string;
  config: AiEngineConfig;
}

/**
 * Provider-agnostic hybrid AI adapter.
 * - `server-proxy`: calls local Express `/api/ai/generate` backed by server env GEMINI_API_KEY
 * - `worker-proxy`: calls user-configured Cloudflare Workers endpoint
 * - `openai-compatible`: calls OpenAI / Ollama / LM Studio compatible chat completions endpoint
 *   using optional session-memory-only BYOK key (never persisted or hardcoded)
 * - `simulated`: deterministic offline Terraform patch engine
 */
export async function executeTerraformAiRequest(req: AiPatchRequest): Promise<AiPatchResult> {
  const targetFileObj = req.files.find((f) => f.path === req.targetFilePath) ?? req.files[0];

  if (req.config.mode === 'simulated') {
    const sim = applySimulatedRequirementPatch(req.files, req.prompt, req.cloud);
    return {
      ...sim,
      sourceLabel: 'Simulated / Offline Mode',
      isSimulated: true,
    };
  }

  if (req.config.mode === 'server-proxy' || req.config.mode === 'worker-proxy') {
    const url =
      req.config.mode === 'worker-proxy' && req.config.endpointUrl.trim()
        ? `${req.config.endpointUrl.replace(/\/$/, '')}/api/ai/generate`
        : '/api/ai/generate';

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (req.config.mode === 'worker-proxy' && req.config.sessionApiKey.trim()) {
      headers.Authorization = `Bearer ${req.config.sessionApiKey.trim()}`;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: req.prompt,
        cloud: req.cloud,
        environment: req.environment,
        compliance: req.compliance,
        haTier: req.haTier,
        targetFilePath: targetFileObj.path,
        currentFileContent: targetFileObj.content,
      }),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Proxy request failed (${res.status}).`);
    }

    const data = (await res.json()) as {
      summary: string;
      bullets?: string[];
      targetFile?: string;
      updatedContent?: string;
      model?: string;
    };

    const resolvedPath = data.targetFile || targetFileObj.path;
    const nextContent =
      typeof data.updatedContent === 'string' && data.updatedContent.trim().length > 0
        ? data.updatedContent
        : targetFileObj.content;

    const validation = validateAiPatch({
      targetFile: resolvedPath,
      updatedContent: nextContent,
      allowedPaths: req.files.map((f) => f.path),
    });

    if (!validation.valid) {
      throw new Error(`Rejected unsafe or invalid AI patch: ${validation.errors.join(' ')}`);
    }

    const nextFiles = req.files.map((f) =>
      f.path === resolvedPath ? { ...f, content: nextContent } : f
    );

    const bullets = Array.isArray(data.bullets) ? [...data.bullets] : [];
    for (const w of validation.warnings) {
      bullets.push(`Warning: ${w}`);
    }

    return {
      files: nextFiles,
      summary: data.summary,
      bullets,
      targetFile: resolvedPath,
      sourceLabel:
        req.config.mode === 'worker-proxy'
          ? 'Cloudflare Worker Proxy'
          : `Gemini Proxy (${data.model || 'gemini-helium'})`,
      isSimulated: false,
    };
  }

  // OpenAI-compatible or local endpoint (BYOK in session memory only)
  const endpoint = req.config.endpointUrl.trim();
  if (!endpoint) {
    throw new Error('Enter an OpenAI-compatible endpoint URL in AI Engine Settings.');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (req.config.sessionApiKey.trim()) {
    headers.Authorization = `Bearer ${req.config.sessionApiKey.trim()}`;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: req.config.model || 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content:
            'You are a Principal Terraform Engineer. Never generate automated terraform apply commands. Respond with concise HCL remediation guidance.',
        },
        {
          role: 'user',
          content: `Cloud: ${req.cloud.toUpperCase()} | Env: ${req.environment} | File: ${targetFileObj.path}\nRequirement: ${req.prompt}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`Endpoint returned HTTP ${res.status}. Verify CORS and credentials.`);
  }

  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content?.trim() || 'Received response from endpoint.';

  return {
    files: req.files,
    summary: content.slice(0, 420),
    bullets: ['Response returned by custom OpenAI-compatible endpoint', 'No files overwritten automatically'],
    targetFile: targetFileObj.path,
    sourceLabel: `Custom Endpoint (${req.config.model || 'default'})`,
    isSimulated: false,
  };
}
