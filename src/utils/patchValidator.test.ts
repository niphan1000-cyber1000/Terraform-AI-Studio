import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkHclBraceBalance,
  containsForbiddenTerraformApply,
  isSafeGitRef,
  isSafeRepositoryPath,
  isSafeWorkingDir,
  validateAiPatch,
  validateAiResponsePayload,
} from './patchValidator';

test('isSafeRepositoryPath permits safe Terraform/doc paths and blocks traversal', () => {
  assert.equal(isSafeRepositoryPath('main.tf'), true);
  assert.equal(isSafeRepositoryPath('modules/database/variables.tf'), true);
  assert.equal(isSafeRepositoryPath('terraform.tfvars.example'), true);
  assert.equal(isSafeRepositoryPath('.github/workflows/tf-validate.yml'), true);

  assert.equal(isSafeRepositoryPath('../etc/passwd'), false);
  assert.equal(isSafeRepositoryPath('modules/../../main.tf'), false);
  assert.equal(isSafeRepositoryPath('/etc/main.tf'), false);
  assert.equal(isSafeRepositoryPath('modules\\vpc\\main.tf'), false);
  assert.equal(isSafeRepositoryPath('script.sh'), false);
  assert.equal(isSafeRepositoryPath(''), false);
});

test('checkHclBraceBalance ignores braces inside strings and comments', () => {
  const validHcl = `
# Comment with stray { brace
resource "aws_vpc" "this" {
  // Another stray } brace
  cidr_block = "10.0.0.0/16"
  tags = {
    note = "literal { unbalanced } inside string"
  }
  /* block comment { */
}
`;
  assert.deepEqual(checkHclBraceBalance(validHcl), { balanced: true, depth: 0 });

  assert.equal(checkHclBraceBalance('resource "a" "b" { x = 1').balanced, false);
  assert.equal(checkHclBraceBalance('resource "a" "b" { } }').balanced, false);
  assert.equal(checkHclBraceBalance('x = "unterminated').balanced, false);
});

test('containsForbiddenTerraformApply ignores comments and detects executable apply', () => {
  assert.equal(containsForbiddenTerraformApply('# Do not run terraform apply\n// terraform apply'), false);
  assert.equal(containsForbiddenTerraformApply('provisioner "local-exec" { command = "terraform apply -auto-approve" }'), true);
});

test('validateAiPatch blocks secrets, unsafe paths, unbalanced HCL, and terraform apply', () => {
  const awsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
  const secretRes = validateAiPatch({
    targetFile: 'main.tf',
    updatedContent: `variable "k" { default = "${awsKey}" }`,
  });
  assert.equal(secretRes.valid, false);
  assert.ok(secretRes.errors.some((e) => e.includes('AWS Access Key ID')));

  const pathRes = validateAiPatch({
    targetFile: '../evil.tf',
    updatedContent: 'variable "a" {}',
  });
  assert.equal(pathRes.valid, false);

  const applyRes = validateAiPatch({
    targetFile: 'modules/compute/main.tf',
    updatedContent: 'command = "terraform apply -auto-approve"',
  });
  assert.equal(applyRes.valid, false);

  const braceRes = validateAiPatch({
    targetFile: 'modules/vpc/main.tf',
    updatedContent: 'resource "aws_vpc" "x" {',
  });
  assert.equal(braceRes.valid, false);

  const warnRes = validateAiPatch({
    targetFile: 'modules/security/main.tf',
    updatedContent: `resource "aws_security_group" "db" {
  ingress {
    from_port   = 5432
    to_port     = 5432
    cidr_blocks = ["0.0.0.0/0"]
  }
}`,
  });
  assert.equal(warnRes.valid, true);
  assert.ok(warnRes.warnings.length > 0);
});

test('validateAiResponsePayload enforces strict schema and target-file lock', () => {
  const valid = validateAiResponsePayload({
    expectedTargetFile: 'modules/security/main.tf',
    payload: {
      summary: 'Hardened SG ingress',
      bullets: ['Scoped 5432 to app SG'],
      targetFile: 'modules/security/main.tf',
      updatedContent: 'resource "aws_security_group" "db" {}',
    },
  });
  assert.equal(valid.valid, true);

  const mismatch = validateAiResponsePayload({
    expectedTargetFile: 'modules/security/main.tf',
    payload: {
      summary: 'Moved file',
      bullets: [],
      targetFile: 'providers.tf',
      updatedContent: 'provider "aws" {}',
    },
  });
  assert.equal(mismatch.valid, false);

  const extraField = validateAiResponsePayload({
    expectedTargetFile: 'modules/security/main.tf',
    payload: {
      summary: 'Bad payload',
      bullets: [],
      targetFile: 'modules/security/main.tf',
      updatedContent: 'resource "aws_security_group" "db" {}',
      unexpected: true,
    },
  });
  assert.equal(extraField.valid, false);
});

test('isSafeGitRef and isSafeWorkingDir reject traversal and injection characters', () => {
  assert.equal(isSafeGitRef('main'), true);
  assert.equal(isSafeGitRef('release/v0.2.0'), true);
  assert.equal(isSafeGitRef('../main'), false);
  assert.equal(isSafeGitRef('-bad'), false);
  assert.equal(isSafeGitRef('main;rm -rf /'), false);

  assert.equal(isSafeWorkingDir('.'), true);
  assert.equal(isSafeWorkingDir('infra/prod'), true);
  assert.equal(isSafeWorkingDir('../etc'), false);
  assert.equal(isSafeWorkingDir('/abs/path'), false);
  assert.equal(isSafeWorkingDir('infra;whoami'), false);
});
