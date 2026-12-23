import test from 'node:test';
import assert from 'node:assert/strict';
import { generateRepositoryFiles } from '../data/templates';
import {
  analyzeSecurityPosture,
  applyRemediationPatch,
  applySimulatedRequirementPatch,
  buildArchitectureTopology,
  buildPrExportPayload,
  computeUnifiedDiff,
  countInfrastructureResources,
  estimateMonthlyCost,
  generateGithubActionsWorkflow,
  runStaticValidationSuite,
} from './terraformEngine';

test('AWS seed template contains required enterprise modules and resources', () => {
  const files = generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az');
  const paths = files.map((f) => f.path);

  for (const required of [
    'main.tf',
    'providers.tf',
    'versions.tf',
    'variables.tf',
    'outputs.tf',
    'terraform.tfvars.example',
    'modules/vpc/main.tf',
    'modules/networking/main.tf',
    'modules/security/main.tf',
    'modules/alb/main.tf',
    'modules/compute/main.tf',
    'modules/database/main.tf',
    'diagrams/architecture.md',
    'README.md',
  ]) {
    assert.ok(paths.includes(required), `Missing ${required}`);
  }

  assert.ok(countInfrastructureResources(files) >= 12);
});

test('Multi-cloud switching generates distinct Azure and GCP HCL repositories', () => {
  const azureFiles = generateRepositoryFiles('azure', 'staging', 'SOC2-Type-II', 'multi-az');
  const gcpFiles = generateRepositoryFiles('gcp', 'dev', 'ISO-27001', 'standard');

  assert.ok(azureFiles.find((f) => f.path === 'main.tf')?.content.includes('azurerm_resource_group'));
  assert.ok(gcpFiles.find((f) => f.path === 'main.tf')?.content.includes('google_compute') || gcpFiles.find((f) => f.path === 'modules/vpc/main.tf')?.content.includes('google_compute_network'));
});

test('Static security analyzer flags open DB CIDR and unencrypted RDS, and remediation clears them', () => {
  const files = generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az');
  const initialFindings = analyzeSecurityPosture(files, 'aws');
  const dbCidr = initialFindings.find((f) => f.id === 'sec-aws-db-cidr');
  const dbEnc = initialFindings.find((f) => f.id === 'sec-aws-db-enc');

  assert.ok(dbCidr, 'Should detect 0.0.0.0/0 on port 5432');
  assert.ok(dbEnc, 'Should detect storage_encrypted = false');

  let patched = applyRemediationPatch(files, dbCidr);
  patched = applyRemediationPatch(patched, dbEnc);

  const afterFindings = analyzeSecurityPosture(patched, 'aws');
  assert.equal(afterFindings.find((f) => f.id === 'sec-aws-db-cidr'), undefined);
  assert.equal(afterFindings.find((f) => f.id === 'sec-aws-db-enc'), undefined);
});

test('Validation suite separates browser static checks, marks simulated CI honestly, and never contains terraform apply', () => {
  const files = generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az');
  const findings = analyzeSecurityPosture(files, 'aws');
  const checks = runStaticValidationSuite(files, findings);

  assert.ok(checks.some((c) => c.scope === 'browser-static'));
  assert.ok(checks.some((c) => c.scope === 'ci-runner'));
  assert.equal(checks.find((c) => c.tool === 'terraform-fmt')?.status, 'simulated');
  assert.equal(checks.some((c) => c.scope === 'ci-runner' && c.status === 'pass'), false);

  const workflow = generateGithubActionsWorkflow('aws', 'production');
  const executableLines = workflow
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#'));
  assert.equal(
    executableLines.some((line) => /terraform\s+apply/i.test(line)),
    false
  );
  assert.ok(workflow.includes('terraform validate'));
  assert.ok(workflow.includes('tflint'));
  assert.ok(workflow.includes('checkov'));
  assert.ok(workflow.includes('trivy'));
});

test('Diff calculator detects additions and removals cleanly', () => {
  const diff = computeUnifiedDiff('a = 1\nb = 2', 'a = 1\nb = 3');
  assert.ok(diff.some((d) => d.type === 'remove' && d.text === 'b = 2'));
  assert.ok(diff.some((d) => d.type === 'add' && d.text === 'b = 3'));
});

test('Cost estimator scales production higher than dev', () => {
  const dev = estimateMonthlyCost('aws', 'dev', 'standard');
  const prod = estimateMonthlyCost('aws', 'production', 'active-active');
  assert.ok(prod.totalMonthlyUsd > dev.totalMonthlyUsd);
});

test('PR export payload enforces approval gate flag and safety policy', () => {
  const files = generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az');
  const findings = analyzeSecurityPosture(files, 'aws');
  const payload = buildPrExportPayload({
    projectName: 'aws-enterprise-web-platform',
    cloud: 'aws',
    env: 'production',
    compliance: 'CIS-Benchmark',
    files,
    findings,
    approvalGatePassed: false,
  });

  assert.equal(payload.approvalGatePassed, false);
  assert.equal(payload.safetyPolicy, 'PR-ONLY / NO_AUTOMATED_APPLY');
  assert.ok(payload.workflowYaml.includes('Automated terraform apply is intentionally omitted'));
});

test('Simulated targeted patcher updates only the relevant module', () => {
  const files = generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az');
  const result = applySimulatedRequirementPatch(files, 'Add VPC flow logs for audit compliance', 'aws');
  assert.equal(result.targetFile, 'modules/vpc/main.tf');
  const updated = result.files.find((f) => f.path === 'modules/vpc/main.tf');
  assert.ok(updated?.content.includes('aws_flow_log'));
});

test('Architecture topology returns nested nodes and valid edge targets for all clouds', () => {
  for (const cloud of ['aws', 'azure', 'gcp'] as const) {
    const topo = buildArchitectureTopology(cloud, 'production', 'multi-az');
    const ids = new Set(topo.items.map((i) => i.id));
    assert.ok(topo.items.length >= 6);
    for (const edge of topo.edges) {
      assert.ok(ids.has(edge.source), `Missing edge source ${edge.source} for ${cloud}`);
      assert.ok(ids.has(edge.target), `Missing edge target ${edge.target} for ${cloud}`);
    }
  }
});

test('All three cloud templates declare variables.tf for every child module and omit invalid DB attributes', () => {
  const modules = ['vpc', 'networking', 'security', 'alb', 'compute', 'database'];
  for (const cloud of ['aws', 'azure', 'gcp'] as const) {
    const files = generateRepositoryFiles(cloud, 'production', 'CIS-Benchmark', 'multi-az');
    const paths = new Set(files.map((f) => f.path));
    for (const mod of modules) {
      assert.ok(paths.has(`modules/${mod}/variables.tf`), `${cloud} missing modules/${mod}/variables.tf`);
    }
    const dbMain = files.find((f) => f.path === 'modules/database/main.tf')?.content ?? '';
    if (cloud === 'azure' || cloud === 'gcp') {
      assert.equal(dbMain.includes('storage_encrypted'), false, `${cloud} DB must not use invalid storage_encrypted`);
    } else {
      assert.equal(dbMain.includes('kms_key_id'), false, 'AWS DB should not bind kms_key_id while storage_encrypted = false');
    }
  }
});

test('Provider-accurate database security findings detect and remediate cleanly across AWS, Azure, and GCP', () => {
  const awsFiles = generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az');
  const awsEnc = analyzeSecurityPosture(awsFiles, 'aws').find((f) => f.ruleId === 'CKV_AWS_16');
  assert.ok(awsEnc);
  const awsPatched = applyRemediationPatch(awsFiles, awsEnc);
  const awsDb = awsPatched.find((f) => f.path === 'modules/database/main.tf')?.content ?? '';
  assert.ok(awsDb.includes('storage_encrypted                   = true'));
  assert.ok(awsDb.includes('kms_key_id                          = var.kms_key_arn'));

  const azFiles = generateRepositoryFiles('azure', 'production', 'CIS-Benchmark', 'multi-az');
  const azFindings = analyzeSecurityPosture(azFiles, 'azure');
  assert.ok(azFindings.some((f) => f.severity === 'CRITICAL'));
  const azDbRule = azFindings.find((f) => f.ruleId === 'CKV_AZURE_68');
  assert.ok(azDbRule);
  const azPatched = applyRemediationPatch(azFiles, azDbRule);
  assert.equal(analyzeSecurityPosture(azPatched, 'azure').find((f) => f.ruleId === 'CKV_AZURE_68'), undefined);

  const gcpFiles = generateRepositoryFiles('gcp', 'production', 'CIS-Benchmark', 'multi-az');
  const gcpFindings = analyzeSecurityPosture(gcpFiles, 'gcp');
  assert.ok(gcpFindings.some((f) => f.severity === 'CRITICAL'));
  const gcpDbRule = gcpFindings.find((f) => f.ruleId === 'CKV_GCP_6');
  assert.ok(gcpDbRule);
  const gcpPatched = applyRemediationPatch(gcpFiles, gcpDbRule);
  assert.equal(analyzeSecurityPosture(gcpPatched, 'gcp').find((f) => f.ruleId === 'CKV_GCP_6'), undefined);
});

