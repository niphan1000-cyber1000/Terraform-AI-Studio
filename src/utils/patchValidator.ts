/**
 * Shared pure validation logic for AI-generated Terraform patches.
 * Runs in browser, Express server, and Cloudflare Workers without Node-only imports.
 */

export interface PatchValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  { label: 'OpenAI-style API Key', regex: /\bsk-[A-Za-z0-9\-_]{20,}\b/ },
  { label: 'GitHub Personal Access Token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { label: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

const ALLOWED_EXTENSIONS = ['.tf', '.tfvars', '.tfvars.example', '.md', '.yml', '.yaml'];

/**
 * Validates that a target file path stays strictly inside the project repository.
 */
export function isSafeRepositoryPath(filePath: string): boolean {
  if (!filePath || filePath.length > 160) return false;
  if (filePath.startsWith('/') || filePath.startsWith('\\') || /^[A-Za-z]:/.test(filePath)) return false;
  if (filePath.includes('\\') || filePath.includes('\0')) return false;
  const segments = filePath.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false;
  return ALLOWED_EXTENSIONS.some((ext) => filePath.endsWith(ext));
}

/**
 * Counts brace balance while ignoring double-quoted strings and `#` / `//` / `/* *\/` comments.
 */
export function checkHclBraceBalance(content: string): { balanced: boolean; depth: number } {
  let depth = 0;
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }

    if (inString) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }

    if (ch === '#' || (ch === '/' && next === '/')) {
      inLineComment = true;
      if (ch === '/') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth < 0) {
        return { balanced: false, depth };
      }
    }
  }

  return { balanced: depth === 0 && !inString && !inBlockComment, depth };
}

/**
 * Checks whether non-comment lines contain forbidden `terraform apply` commands.
 */
export function containsForbiddenTerraformApply(content: string): boolean {
  const lines = content.split('\n');
  return lines.some((raw) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) return false;
    return /\bterraform\s+apply\b/i.test(trimmed);
  });
}

/**
 * Validates an AI-proposed file patch before applying it to workspace state.
 */
export function validateAiPatch(params: {
  targetFile: string;
  updatedContent: string;
  allowedPaths?: string[];
  maxBytes?: number;
}): PatchValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const maxBytes = params.maxBytes ?? 64_000;

  if (!isSafeRepositoryPath(params.targetFile)) {
    errors.push(`Invalid or unsafe target file path: "${params.targetFile}".`);
  }

  if (params.allowedPaths && params.allowedPaths.length > 0 && !params.allowedPaths.includes(params.targetFile)) {
    errors.push(`Target file "${params.targetFile}" is not part of the active repository.`);
  }

  if (typeof params.updatedContent !== 'string' || params.updatedContent.trim().length === 0) {
    errors.push('Patch content cannot be empty.');
  } else if (params.updatedContent.length > maxBytes) {
    errors.push(`Patch exceeds maximum allowed size (${maxBytes} characters).`);
  }

  if (params.updatedContent) {
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(params.updatedContent)) {
        errors.push(`Detected potential hardcoded secret (${pattern.label}). Remove credentials before applying.`);
      }
    }

    if (params.targetFile.endsWith('.tf') || params.targetFile.endsWith('.tfvars') || params.targetFile.endsWith('.tfvars.example')) {
      const braceCheck = checkHclBraceBalance(params.updatedContent);
      if (!braceCheck.balanced) {
        errors.push(
          braceCheck.depth < 0
            ? 'HCL syntax error: unexpected closing brace "}".'
            : `HCL syntax error: unbalanced braces or unterminated string/comment (remaining depth: ${braceCheck.depth}).`
        );
      }

      if (containsForbiddenTerraformApply(params.updatedContent)) {
        errors.push('Safety policy violation: generated HCL cannot invoke automated `terraform apply`.');
      }

      if (/0\.0\.0\.0\/0/.test(params.updatedContent) && /5432|3306|1433/.test(params.updatedContent)) {
        warnings.push('Patch references 0.0.0.0/0 alongside a database port. Verify ingress rules carefully.');
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

const ALLOWED_AI_RESPONSE_KEYS = new Set([
  'summary',
  'bullets',
  'targetFile',
  'updatedContent',
  'model',
  'mode',
  'warnings',
]);

/**
 * Strictly validates an AI JSON response against the expected schema and locks targetFile.
 */
export function validateAiResponsePayload(params: {
  payload: unknown;
  expectedTargetFile: string;
  allowedPaths?: string[];
  maxBytes?: number;
}): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  data?: { summary: string; bullets: string[]; targetFile: string; updatedContent: string };
} {
  const errors: string[] = [];
  if (!params.payload || typeof params.payload !== 'object' || Array.isArray(params.payload)) {
    return { valid: false, errors: ['AI response must be a JSON object.'], warnings: [] };
  }

  const record = params.payload as Record<string, unknown>;
  const unexpectedKeys = Object.keys(record).filter((k) => !ALLOWED_AI_RESPONSE_KEYS.has(k));
  if (unexpectedKeys.length > 0) {
    errors.push(`Unexpected field(s) in AI response: ${unexpectedKeys.join(', ')}.`);
  }

  if (typeof record.summary !== 'string' || record.summary.trim().length === 0) {
    errors.push('AI response "summary" must be a non-empty string.');
  } else if (record.summary.length > 1200) {
    errors.push('AI response "summary" exceeds maximum length (1200 characters).');
  }

  if (!Array.isArray(record.bullets)) {
    errors.push('AI response "bullets" must be an array of strings.');
  } else if (record.bullets.length > 8) {
    errors.push('AI response "bullets" exceeds maximum item count (8).');
  } else if (record.bullets.some((b) => typeof b !== 'string' || b.length > 300)) {
    errors.push('Every item in "bullets" must be a string up to 300 characters.');
  }

  if (typeof record.targetFile !== 'string' || record.targetFile.trim().length === 0) {
    errors.push('AI response "targetFile" must be a non-empty string.');
  } else if (record.targetFile !== params.expectedTargetFile) {
    errors.push(
      `AI response targetFile "${record.targetFile}" does not match requested target "${params.expectedTargetFile}".`
    );
  }

  if (typeof record.updatedContent !== 'string') {
    errors.push('AI response "updatedContent" must be a string.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings: [] };
  }

  const targetFile = record.targetFile as string;
  const updatedContent = record.updatedContent as string;
  const patchCheck = validateAiPatch({
    targetFile,
    updatedContent,
    allowedPaths: params.allowedPaths,
    maxBytes: params.maxBytes,
  });

  if (!patchCheck.valid) {
    return { valid: false, errors: patchCheck.errors, warnings: patchCheck.warnings };
  }

  return {
    valid: true,
    errors: [],
    warnings: patchCheck.warnings,
    data: {
      summary: (record.summary as string).trim(),
      bullets: (record.bullets as string[]).map((b) => b.trim()),
      targetFile,
      updatedContent,
    },
  };
}

/**
 * Validates a git ref/branch name safe for GitHub workflow_dispatch.
 */
export function isSafeGitRef(ref: string): boolean {
  if (!ref || ref.length > 64) return false;
  if (ref.startsWith('-') || ref.startsWith('/') || ref.endsWith('/') || ref.includes('..') || ref.includes('//')) {
    return false;
  }
  return /^[A-Za-z0-9._\/-]+$/.test(ref);
}

/**
 * Validates a relative working directory path safe for GitHub Actions execution.
 */
export function isSafeWorkingDir(dir: string): boolean {
  if (dir === '.') return true;
  if (!dir || dir.length > 120) return false;
  if (dir.startsWith('/') || dir.includes('..') || dir.includes('\\')) return false;
  return /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(dir);
}

