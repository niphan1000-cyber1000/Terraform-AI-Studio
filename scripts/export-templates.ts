import fs from 'node:fs';
import path from 'node:path';
import { generateRepositoryFiles } from '../src/data/templates.ts';
import type { CloudProvider, EnvironmentPreset } from '../src/types/terraform.ts';
import { checkHclBraceBalance, containsForbiddenTerraformApply } from '../src/utils/patchValidator.ts';

const ALLOWED_CLOUDS = new Set<CloudProvider>(['aws', 'azure', 'gcp']);
const ALLOWED_ENVS = new Set<EnvironmentPreset>(['dev', 'staging', 'production']);

const [, , rawCloud = 'aws', rawEnv = 'production', rawOutDir = '.tf-check'] = process.argv;

if (!ALLOWED_CLOUDS.has(rawCloud as CloudProvider)) {
  console.error(`Invalid cloud "${rawCloud}". Expected one of: aws, azure, gcp.`);
  process.exit(1);
}
if (!ALLOWED_ENVS.has(rawEnv as EnvironmentPreset)) {
  console.error(`Invalid environment "${rawEnv}". Expected one of: dev, staging, production.`);
  process.exit(1);
}

const cloud = rawCloud as CloudProvider;
const env = rawEnv as EnvironmentPreset;
const baseDir = path.resolve(process.cwd());
const outDir = path.resolve(baseDir, rawOutDir);

if (!outDir.startsWith(baseDir + path.sep)) {
  console.error('Refusing to write outside the repository workspace.');
  process.exit(1);
}

const files = generateRepositoryFiles(cloud, env, 'CIS-Benchmark', 'multi-az');
fs.mkdirSync(outDir, { recursive: true });

let hclCount = 0;
for (const file of files) {
  const dest = path.resolve(outDir, file.path);
  if (!dest.startsWith(outDir + path.sep)) {
    throw new Error(`Unsafe template output path rejected: ${file.path}`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, file.content, 'utf8');

  if (file.language === 'hcl') {
    hclCount += 1;
    const balance = checkHclBraceBalance(file.content);
    if (!balance.balanced) {
      throw new Error(`Unbalanced HCL in ${cloud}/${file.path} (depth=${balance.depth})`);
    }
    if (containsForbiddenTerraformApply(file.content)) {
      throw new Error(`Forbidden terraform apply detected in ${cloud}/${file.path}`);
    }
  }
}

console.log(`Exported ${files.length} files (${hclCount} HCL) for ${cloud.toUpperCase()} (${env}) -> ${path.relative(baseDir, outDir)}`);

// ci-smoke: trigger PR-only tf-validate
