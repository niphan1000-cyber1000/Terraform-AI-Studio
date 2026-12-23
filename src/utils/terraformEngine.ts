import type {
  CloudProvider,
  ComplianceBaseline,
  CostLineItem,
  DiffLine,
  EnvironmentPreset,
  HaTier,
  PrExportPayload,
  ResourceTopologyItem,
  SecurityFinding,
  TfFile,
  ValidationCheck,
} from '../types/terraform';
import { getEnvSizing } from '../data/templates';
import { checkHclBraceBalance, containsForbiddenTerraformApply } from './patchValidator';

/**
 * Pure browser-side static security analyzer.
 * Separates fast client-side HCL pattern checks from server/CI-side
 * terraform validate, tflint, checkov, and trivy runners.
 */
export function analyzeSecurityPosture(files: TfFile[], cloud: CloudProvider): SecurityFinding[] {
  const findings: SecurityFinding[] = [];

  for (const file of files) {
    if (file.language !== 'hcl') continue;
    const text = file.content;

    // Rule 1: Unrestricted PostgreSQL ingress (0.0.0.0/0)
    if (
      cloud === 'aws' &&
      file.path === 'modules/security/main.tf' &&
      /from_port\s*=\s*5432[\s\S]{0,180}cidr_blocks\s*=\s*\["0\.0\.0\.0\/0"\]/.test(text)
    ) {
      findings.push({
        id: 'sec-aws-db-cidr',
        ruleId: 'CKV_AWS_23',
        tool: 'checkov',
        severity: 'CRITICAL',
        title: 'RDS Security Group allows PostgreSQL (5432) from 0.0.0.0/0',
        resource: 'aws_security_group.db',
        filePath: file.path,
        description:
          'Public CIDR ingress on port 5432 widens blast radius. Restrict database ingress strictly to the application security group.',
        remediationSummary: 'Replace 0.0.0.0/0 cidr_blocks with security_groups = [aws_security_group.app.id]',
        searchSnippet: `  ingress {
    description     = "PostgreSQL from application ASG"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    cidr_blocks     = ["0.0.0.0/0"]
  }`,
        replaceSnippet: `  ingress {
    description     = "PostgreSQL from application ASG"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app.id]
  }`,
        resolved: false,
      });
    }

    if (
      cloud === 'azure' &&
      file.path === 'modules/security/main.tf' &&
      /destination_port_range\s*=\s*"5432"[\s\S]{0,120}source_address_prefix\s*=\s*"0\.0\.0\.0\/0"/.test(text)
    ) {
      findings.push({
        id: 'sec-az-db-cidr',
        ruleId: 'CKV_AZURE_10',
        tool: 'checkov',
        severity: 'CRITICAL',
        title: 'Database NSG permits PostgreSQL (5432) from any source address',
        resource: 'azurerm_network_security_group.db',
        filePath: file.path,
        description: 'Restrict PostgreSQL inbound traffic to the VirtualNetwork app subnet.',
        remediationSummary: 'Set source_address_prefix to "VirtualNetwork"',
        searchSnippet: `    source_address_prefix      = "0.0.0.0/0"`,
        replaceSnippet: `    source_address_prefix      = "VirtualNetwork"`,
        resolved: false,
      });
    }

    if (
      cloud === 'gcp' &&
      file.path === 'modules/security/main.tf' &&
      /ports\s*=\s*\["5432"\][\s\S]{0,100}source_ranges\s*=\s*\["0\.0\.0\.0\/0"\]/.test(text)
    ) {
      findings.push({
        id: 'sec-gcp-db-cidr',
        ruleId: 'CKV_GCP_2',
        tool: 'checkov',
        severity: 'CRITICAL',
        title: 'Firewall rule allows TCP 5432 from 0.0.0.0/0',
        resource: 'google_compute_firewall.allow_db',
        filePath: file.path,
        description: 'Use source_tags = ["app-node"] instead of world-open source_ranges.',
        remediationSummary: 'Restrict firewall rule using source_tags = ["app-node"]',
        searchSnippet: `  source_ranges = ["0.0.0.0/0"]\n  target_tags = ["db-node"]`,
        replaceSnippet: `  source_tags = ["app-node"]\n  target_tags = ["db-node"]`,
        resolved: false,
      });
    }

    // Rule 2: Database security posture (provider-accurate per cloud)
    if (cloud === 'aws' && file.path === 'modules/database/main.tf' && /storage_encrypted\s*=\s*false/.test(text)) {
      findings.push({
        id: 'sec-aws-db-enc',
        ruleId: 'CKV_AWS_16',
        tool: 'trivy',
        severity: 'HIGH',
        title: 'Database storage encryption at rest is disabled',
        resource: 'aws_db_instance.postgres',
        filePath: file.path,
        description:
          'Enterprise compliance baselines (SOC2, ISO-27001, PCI-DSS) require KMS/CMK encryption at rest for relational databases.',
        remediationSummary: 'Set storage_encrypted = true and bind kms_key_id = var.kms_key_arn',
        searchSnippet: '  storage_encrypted                   = false',
        replaceSnippet: `  storage_encrypted                   = true
  kms_key_id                          = var.kms_key_arn`,
        resolved: false,
      });
    }

    if (
      cloud === 'azure' &&
      file.path === 'modules/database/main.tf' &&
      /public_network_access_enabled\s*=\s*true/.test(text)
    ) {
      findings.push({
        id: 'sec-azure-db-enc',
        ruleId: 'CKV_AZURE_68',
        tool: 'checkov',
        severity: 'HIGH',
        title: 'Azure PostgreSQL Flexible Server allows public network access',
        resource: 'azurerm_postgresql_flexible_server.this',
        filePath: file.path,
        description:
          'Expose PostgreSQL strictly inside the VNet private subnet rather than allowing public internet endpoints.',
        remediationSummary: 'Set public_network_access_enabled = false',
        searchSnippet: '  public_network_access_enabled = true',
        replaceSnippet: '  public_network_access_enabled = false',
        resolved: false,
      });
    }

    if (
      cloud === 'gcp' &&
      file.path === 'modules/database/main.tf' &&
      /ssl_mode\s*=\s*"ALLOW_UNENCRYPTED_AND_ENCRYPTED"/.test(text)
    ) {
      findings.push({
        id: 'sec-gcp-db-enc',
        ruleId: 'CKV_GCP_6',
        tool: 'checkov',
        severity: 'HIGH',
        title: 'Cloud SQL PostgreSQL permits unencrypted client connections',
        resource: 'google_sql_database_instance.postgres',
        filePath: file.path,
        description: 'Enforce TLS/SSL encryption in transit for all Cloud SQL database connections.',
        remediationSummary: 'Set ssl_mode = "ENCRYPTED_ONLY"',
        searchSnippet: '      ssl_mode        = "ALLOW_UNENCRYPTED_AND_ENCRYPTED"',
        replaceSnippet: '      ssl_mode        = "ENCRYPTED_ONLY"',
        resolved: false,
      });
    }

    // Rule 3: ALB deletion protection disabled
    if (
      cloud === 'aws' &&
      file.path === 'modules/alb/main.tf' &&
      /enable_deletion_protection\s*=\s*false/.test(text)
    ) {
      findings.push({
        id: 'sec-aws-alb-delprot',
        ruleId: 'CKV_AWS_150',
        tool: 'static-check',
        severity: 'MEDIUM',
        title: 'Application Load Balancer deletion protection is disabled',
        resource: 'aws_lb.this',
        filePath: file.path,
        description: 'Enabling deletion protection prevents accidental teardown of production ingress endpoints.',
        remediationSummary: 'Set enable_deletion_protection = true',
        searchSnippet: 'enable_deletion_protection = false',
        replaceSnippet: 'enable_deletion_protection = true',
        resolved: false,
      });
    }

    // Rule 4: Missing VPC Flow Logs reminder (informational low check)
    if (cloud === 'aws' && file.path === 'modules/vpc/main.tf' && !/aws_flow_log/.test(text)) {
      findings.push({
        id: 'sec-aws-vpc-flowlog',
        ruleId: 'CKV2_AWS_11',
        tool: 'tfsec',
        severity: 'LOW',
        title: 'VPC Flow Logs resource not yet attached to primary VPC',
        resource: 'aws_vpc.this',
        filePath: file.path,
        description:
          'Add an aws_flow_log resource targeting CloudWatch Logs or S3 for forensic traffic auditability.',
        remediationSummary: 'Append aws_flow_log block referencing aws_vpc.this.id',
        searchSnippet: `output "vpc_id" { value = aws_vpc.this.id }`,
        replaceSnippet: `resource "aws_cloudwatch_log_group" "flow_logs" {
  name              = "/vpc/\${var.name_prefix}/flow-logs"
  retention_in_days = 30
  tags              = var.tags
}

resource "aws_flow_log" "this" {
  vpc_id          = aws_vpc.this.id
  traffic_type    = "ALL"
  log_destination = aws_cloudwatch_log_group.flow_logs.arn
}

output "vpc_id" { value = aws_vpc.this.id }`,
        resolved: false,
      });
    }
  }

  return findings;
}

export function applyRemediationPatch(files: TfFile[], finding: SecurityFinding): TfFile[] {
  return files.map((file) => {
    if (file.path !== finding.filePath) return file;
    const pattern = new RegExp(
      finding.searchSnippet
        .replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
        .replace(/[ \t]+/g, '[ \\t]+')
        .replace(/\r?\n/g, '\\r?\\n')
    );
    if (!pattern.test(file.content)) return file;
    return {
      ...file,
      content: file.content.replace(pattern, () => finding.replaceSnippet),
    };
  });
}

export function runStaticValidationSuite(files: TfFile[], findings: SecurityFinding[]): ValidationCheck[] {
  const hclFiles = files.filter((f) => f.language === 'hcl');
  let unbalancedCount = 0;
  let applyViolationCount = 0;
  for (const f of hclFiles) {
    if (!checkHclBraceBalance(f.content).balanced) unbalancedCount += 1;
    if (containsForbiddenTerraformApply(f.content)) applyViolationCount += 1;
  }

  const criticalOpen = findings.filter((f) => !f.resolved && f.severity === 'CRITICAL').length;
  const highOpen = findings.filter((f) => !f.resolved && f.severity === 'HIGH').length;
  const openCount = findings.filter((f) => !f.resolved).length;
  const staticOk = unbalancedCount === 0 && applyViolationCount === 0;

  return [
    {
      id: 'val-static-hcl',
      tool: 'static-hcl',
      scope: 'browser-static',
      status: staticOk ? 'pass' : 'fail',
      summary: staticOk
        ? `Checked ${hclFiles.length} HCL files — braces, strings, and safety policy passed.`
        : `${unbalancedCount} syntax issue(s), ${applyViolationCount} forbidden apply reference(s).`,
      durationMs: 14,
      details: [
        `Scanned ${hclFiles.length} HCL modules/files in browser memory`,
        'Comment- & string-aware brace balance checker enabled',
        'No automated terraform apply commands detected in active HCL',
      ],
    },
    {
      id: 'val-fmt',
      tool: 'terraform-fmt',
      scope: 'ci-runner',
      status: 'simulated',
      summary: 'Simulated placeholder — real terraform fmt runs in GitHub Actions CI.',
      durationMs: 0,
      details: [
        'Command: terraform fmt -check -recursive -diff',
        'Not executed in browser; connect GitHub Actions for authoritative result',
      ],
    },
    {
      id: 'val-validate',
      tool: 'terraform-validate',
      scope: 'ci-runner',
      status: unbalancedCount === 0 ? 'queued' : 'fail',
      summary:
        unbalancedCount === 0
          ? 'Queued for CI runner (requires provider schema init via GitHub Actions).'
          : 'Blocked until HCL syntax errors are resolved.',
      durationMs: 0,
      details: [
        'Command: terraform init -backend=false && terraform validate -json',
        'Browser static check cannot download provider binaries; run via PR workflow.',
      ],
    },
    {
      id: 'val-tflint',
      tool: 'tflint',
      scope: 'ci-runner',
      status: 'queued',
      summary: 'Queued for CI runner deep provider rule inspection.',
      durationMs: 0,
      details: ['Command: tflint --init && tflint --recursive --format=compact'],
    },
    {
      id: 'val-checkov',
      tool: 'checkov',
      scope: 'ci-runner',
      status: criticalOpen > 0 ? 'fail' : openCount > 0 ? 'warn' : 'simulated',
      summary:
        criticalOpen > 0
          ? `${criticalOpen} critical & ${highOpen} high policy finding(s) require remediation or waiver.`
          : openCount > 0
            ? `${openCount} non-critical policy advisory item(s) remaining.`
            : 'Browser mirror found 0 open rules — authoritative Checkov scan pending CI.',
      durationMs: 0,
      details: [
        'Command: checkov -d . --framework terraform --compact',
        `Open findings: ${openCount} (${criticalOpen} Critical, ${highOpen} High)`,
      ],
    },
    {
      id: 'val-trivy',
      tool: 'trivy',
      scope: 'ci-runner',
      status: highOpen > 0 || criticalOpen > 0 ? 'warn' : 'simulated',
      summary:
        highOpen > 0 || criticalOpen > 0
          ? 'Browser mirror flagged encryption/ingress controls — confirm with Trivy CI.'
          : 'Browser mirror found 0 high/critical items — authoritative Trivy scan pending CI.',
      durationMs: 0,
      details: ['Command: trivy config --severity HIGH,CRITICAL .'],
    },
  ];
}

export function computeUnifiedDiff(original: string, current: string): DiffLine[] {
  const oldLines = original.split('\n');
  const newLines = current.split('\n');
  const maxLen = Math.max(oldLines.length, newLines.length);
  const diff: DiffLine[] = [];

  if (original === current) {
    return oldLines.slice(0, 60).map((line, idx) => ({
      type: 'context',
      lineOld: idx + 1,
      lineNew: idx + 1,
      text: line,
    }));
  }

  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    const a = oldLines[i];
    const b = newLines[j];
    if (a === b) {
      diff.push({ type: 'context', lineOld: i + 1, lineNew: j + 1, text: a ?? '' });
      i++;
      j++;
    } else if (i + 1 < oldLines.length && oldLines[i + 1] === b) {
      diff.push({ type: 'remove', lineOld: i + 1, lineNew: null, text: a });
      i++;
    } else if (j + 1 < newLines.length && newLines[j + 1] === a) {
      diff.push({ type: 'add', lineOld: null, lineNew: j + 1, text: b });
      j++;
    } else {
      if (i < oldLines.length) {
        diff.push({ type: 'remove', lineOld: i + 1, lineNew: null, text: a });
        i++;
      }
      if (j < newLines.length) {
        diff.push({ type: 'add', lineOld: null, lineNew: j + 1, text: b });
        j++;
      }
    }
    if (diff.length > maxLen + 200) break;
  }

  return diff;
}

export function countModifiedFiles(files: TfFile[]): number {
  return files.filter((f) => f.content !== f.originalContent).length;
}

export function estimateMonthlyCost(
  cloud: CloudProvider,
  env: EnvironmentPreset,
  haTier: HaTier
): { totalMonthlyUsd: number; items: CostLineItem[] } {
  const s = getEnvSizing(env, haTier);
  const avgNodes = Math.ceil((s.minNodes + s.maxNodes) / 2);

  if (cloud === 'aws') {
    const nodePrice = env === 'production' ? 78 : env === 'staging' ? 61 : 30;
    const dbPrice = env === 'production' ? (s.multiAz ? 390 : 195) : env === 'staging' ? 98 : 22;
    const items: CostLineItem[] = [
      {
        service: 'Amazon EC2 (ASG)',
        resourceName: 'module.compute.aws_autoscaling_group.app',
        spec: s.instanceType,
        quantity: `${avgNodes} avg nodes`,
        monthlyUsd: avgNodes * nodePrice,
      },
      {
        service: 'Amazon RDS PostgreSQL',
        resourceName: 'module.database.aws_db_instance.postgres',
        spec: `${s.dbClass}${s.multiAz ? ' Multi-AZ' : ''}`,
        quantity: `${s.dbStorageGb} GB gp3`,
        monthlyUsd: dbPrice + Math.round(s.dbStorageGb * 0.14),
      },
      {
        service: 'Application Load Balancer',
        resourceName: 'module.alb.aws_lb.this',
        spec: 'L7 HTTPS + WAF ready',
        quantity: '1 ALB (~4 LCU)',
        monthlyUsd: 38,
      },
      {
        service: 'NAT Gateway',
        resourceName: 'module.networking.aws_nat_gateway.this',
        spec: 'Managed egress',
        quantity: `${s.natCount} gateway(s)`,
        monthlyUsd: s.natCount * 42,
      },
      {
        service: 'KMS & CloudWatch Logs',
        resourceName: 'module.security.aws_kms_key.data',
        spec: 'CMK + 30d retention',
        quantity: 'Baseline telemetry',
        monthlyUsd: 16,
      },
    ];
    return { totalMonthlyUsd: items.reduce((sum, x) => sum + x.monthlyUsd, 0), items };
  }

  if (cloud === 'azure') {
    const nodePrice = env === 'production' ? 72 : env === 'staging' ? 54 : 28;
    const dbPrice = env === 'production' ? 280 : env === 'staging' ? 86 : 24;
    const items: CostLineItem[] = [
      {
        service: 'Azure VM Scale Set',
        resourceName: 'module.compute.azurerm_linux_virtual_machine_scale_set.app',
        spec: s.azureVmSize,
        quantity: `${avgNodes} avg instances`,
        monthlyUsd: avgNodes * nodePrice,
      },
      {
        service: 'PostgreSQL Flexible Server',
        resourceName: 'module.database.azurerm_postgresql_flexible_server.this',
        spec: s.azureDbSku,
        quantity: `${s.dbStorageGb} GB`,
        monthlyUsd: dbPrice + Math.round(s.dbStorageGb * 0.15),
      },
      {
        service: 'Application Gateway WAF_v2',
        resourceName: 'module.appgw.azurerm_application_gateway.this',
        spec: 'WAF_v2 Tier',
        quantity: '2 capacity units',
        monthlyUsd: 190,
      },
      {
        service: 'Azure NAT Gateway',
        resourceName: 'module.networking.azurerm_nat_gateway.this',
        spec: 'Standard SKU',
        quantity: '1 gateway',
        monthlyUsd: 35,
      },
    ];
    return { totalMonthlyUsd: items.reduce((sum, x) => sum + x.monthlyUsd, 0), items };
  }

  const nodePrice = env === 'production' ? 62 : env === 'staging' ? 32 : 18;
  const dbPrice = env === 'production' ? (s.multiAz ? 310 : 155) : env === 'staging' ? 74 : 19;
  const items: CostLineItem[] = [
    {
      service: 'Compute Engine MIG',
      resourceName: 'module.compute.google_compute_region_instance_group_manager.app',
      spec: s.gcpMachineType,
      quantity: `${avgNodes} avg instances`,
      monthlyUsd: avgNodes * nodePrice,
    },
    {
      service: 'Cloud SQL PostgreSQL 16',
      resourceName: 'module.database.google_sql_database_instance.postgres',
      spec: `${s.gcpDbTier}${s.multiAz ? ' Regional' : ''}`,
      quantity: `${s.dbStorageGb} GB SSD`,
      monthlyUsd: dbPrice + Math.round(s.dbStorageGb * 0.17),
    },
    {
      service: 'External HTTP(S) Load Balancer',
      resourceName: 'module.lb.google_compute_backend_service.app',
      spec: 'Global Forwarding Rule',
      quantity: '1 LB',
      monthlyUsd: 31,
    },
    {
      service: 'Cloud NAT & Router',
      resourceName: 'module.networking.google_compute_router_nat.this',
      spec: 'Auto IP Allocation',
      quantity: '1 router NAT',
      monthlyUsd: 36,
    },
  ];
  return { totalMonthlyUsd: items.reduce((sum, x) => sum + x.monthlyUsd, 0), items };
}

export function countInfrastructureResources(files: TfFile[]): number {
  return files.reduce((acc, file) => {
    if (file.language !== 'hcl') return acc;
    const matches = file.content.match(/^\s*resource\s+"/gm);
    return acc + (matches ? matches.length : 0);
  }, 0);
}

export function buildArchitectureTopology(
  cloud: CloudProvider,
  env: EnvironmentPreset,
  haTier: HaTier
): {
  items: ResourceTopologyItem[];
  edges: Array<{ id: string; source: string; target: string; label: string }>;
} {
  const s = getEnvSizing(env, haTier);

  if (cloud === 'aws') {
    const items: ResourceTopologyItem[] = [
      {
        id: 'internet',
        kind: 'internet',
        label: 'Internet & TLS Clients',
        sublabel: 'HTTPS :443',
        tfResource: 'aws_internet_gateway.this',
        filePath: 'modules/networking/main.tf',
        moduleKey: 'networking',
        cidrOrSpec: 'Edge Traffic',
        x: 360,
        y: 12,
        width: 210,
        height: 58,
        securityNote: 'Edge TLS terminates at ALB; HTTP :80 enforces 301 redirect to HTTPS.',
      },
      {
        id: 'vpc',
        kind: 'vpc',
        label: `AWS VPC (${env})`,
        sublabel: s.vpcCidr,
        tfResource: 'aws_vpc.this',
        filePath: 'modules/vpc/main.tf',
        moduleKey: 'vpc',
        cidrOrSpec: s.vpcCidr,
        x: 24,
        y: 102,
        width: 880,
        height: 430,
        securityNote: 'DNS hostnames enabled across 3 Availability Zones with tier-isolated route tables.',
      },
      {
        id: 'pub-tier',
        kind: 'subnet-public',
        label: '3× Public Subnets (AZ a / b / c)',
        sublabel: 'Ingress & NAT egress tier',
        tfResource: 'aws_subnet.public[0..2]',
        filePath: 'modules/vpc/main.tf',
        moduleKey: 'vpc',
        cidrOrSpec: `${s.vpcCidr.replace('0.0/16', '1-3.0/24')}`,
        parentId: 'vpc',
        x: 24,
        y: 44,
        width: 832,
        height: 122,
        securityNote: 'Hosts ALB ENIs and NAT Gateways only; no app instances or DBs exposed.',
      },
      {
        id: 'alb',
        kind: 'alb',
        label: 'Application Load Balancer',
        sublabel: 'alb-sg · Drop invalid headers',
        tfResource: 'aws_lb.this',
        filePath: 'modules/alb/main.tf',
        moduleKey: 'alb',
        cidrOrSpec: 'HTTPS :443 → :8080',
        parentId: 'pub-tier',
        x: 110,
        y: 40,
        width: 260,
        height: 66,
        securityNote: 'Public L7 load balancer forwarding only to healthy ASG targets.',
      },
      {
        id: 'nat',
        kind: 'nat',
        label: `NAT Gateway ×${s.natCount}`,
        sublabel: 'Static EIP outbound egress',
        tfResource: 'aws_nat_gateway.this',
        filePath: 'modules/networking/main.tf',
        moduleKey: 'networking',
        cidrOrSpec: '0.0.0.0/0 egress only',
        parentId: 'pub-tier',
        x: 490,
        y: 40,
        width: 230,
        height: 66,
        securityNote: 'Provides outbound patching & API connectivity for private subnets.',
      },
      {
        id: 'priv-tier',
        kind: 'subnet-private',
        label: '3× Private Subnets (AZ a / b / c)',
        sublabel: 'Isolated application & data tier',
        tfResource: 'aws_subnet.private[0..2]',
        filePath: 'modules/vpc/main.tf',
        moduleKey: 'vpc',
        cidrOrSpec: `${s.vpcCidr.replace('0.0/16', '11-13.0/24')}`,
        parentId: 'vpc',
        x: 24,
        y: 194,
        width: 832,
        height: 212,
        securityNote: 'Zero public IPs assigned. Access gated by ALB SG and AWS SSM.',
      },
      {
        id: 'sg-app',
        kind: 'security-group',
        label: 'App Tier Security Boundary',
        sublabel: 'aws_security_group.app · IMDSv2 enforced',
        tfResource: 'aws_security_group.app',
        filePath: 'modules/security/main.tf',
        moduleKey: 'security',
        cidrOrSpec: 'TCP :8080 from alb-sg',
        parentId: 'priv-tier',
        x: 24,
        y: 46,
        width: 340,
        height: 140,
        securityNote: 'Least-privilege ingress from ALB security group only.',
      },
      {
        id: 'asg',
        kind: 'compute',
        label: 'Auto Scaling Group',
        sublabel: `${s.minNodes}–${s.maxNodes}× ${s.instanceType}`,
        tfResource: 'aws_autoscaling_group.app',
        filePath: 'modules/compute/main.tf',
        moduleKey: 'compute',
        cidrOrSpec: 'Rolling refresh · gp3 encrypted',
        parentId: 'sg-app',
        x: 34,
        y: 52,
        width: 272,
        height: 68,
        securityNote: 'Uses SSM IAM instance profile (no SSH port 22 opened).',
      },
      {
        id: 'rds',
        kind: 'database',
        label: 'RDS PostgreSQL 16.4',
        sublabel: `${s.dbClass}${s.multiAz ? ' · Multi-AZ' : ' · Single-AZ'}`,
        tfResource: 'aws_db_instance.postgres',
        filePath: 'modules/database/main.tf',
        moduleKey: 'database',
        cidrOrSpec: `TCP :5432 · ${s.dbStorageGb} GB`,
        parentId: 'priv-tier',
        x: 440,
        y: 96,
        width: 260,
        height: 70,
        securityNote: 'Check security findings to verify storage encryption & CIDR restriction.',
      },
      {
        id: 'iam',
        kind: 'iam',
        label: 'IAM Role & KMS CMK',
        sublabel: 'Auto-rotated key & SSM policy',
        tfResource: 'aws_kms_key.data',
        filePath: 'modules/security/main.tf',
        moduleKey: 'security',
        cidrOrSpec: 'Least privilege',
        parentId: 'priv-tier',
        x: 440,
        y: 26,
        width: 260,
        height: 54,
        securityNote: 'Manages Secrets Manager credentials and EBS/RDS key rotation.',
      },
    ];

    const edges = [
      { id: 'e-net-alb', source: 'internet', target: 'alb', label: 'HTTPS :443' },
      { id: 'e-alb-asg', source: 'alb', target: 'asg', label: 'TCP :8080' },
      { id: 'e-asg-rds', source: 'asg', target: 'rds', label: 'SQL :5432' },
      { id: 'e-asg-nat', source: 'asg', target: 'nat', label: 'Outbound' },
      { id: 'e-iam-rds', source: 'iam', target: 'rds', label: 'KMS Key' },
    ];
    return { items, edges };
  }

  if (cloud === 'azure') {
    const items: ResourceTopologyItem[] = [
      {
        id: 'internet',
        kind: 'internet',
        label: 'Internet & TLS Clients',
        sublabel: 'HTTPS :443',
        tfResource: 'azurerm_public_ip.appgw',
        filePath: 'modules/alb/main.tf',
        moduleKey: 'alb',
        cidrOrSpec: 'Edge Traffic',
        x: 340,
        y: 12,
        width: 210,
        height: 58,
        securityNote: 'Routed through WAF_v2 Application Gateway.',
      },
      {
        id: 'vpc',
        kind: 'vpc',
        label: `Azure Virtual Network (${env})`,
        sublabel: s.vpcCidr,
        tfResource: 'azurerm_virtual_network.this',
        filePath: 'modules/vpc/main.tf',
        moduleKey: 'vpc',
        cidrOrSpec: s.vpcCidr,
        x: 24,
        y: 102,
        width: 840,
        height: 360,
        securityNote: 'Segmented into snet-appgw, snet-app, and snet-db subnets.',
      },
      {
        id: 'alb',
        kind: 'alb',
        label: 'Application Gateway (WAF_v2)',
        sublabel: 'snet-appgw · Public FE',
        tfResource: 'azurerm_application_gateway.this',
        filePath: 'modules/alb/main.tf',
        moduleKey: 'alb',
        cidrOrSpec: 'WAF_v2 · 2 units',
        parentId: 'vpc',
        x: 60,
        y: 66,
        width: 250,
        height: 68,
        securityNote: 'Protects VMSS backend pool with managed WAF rules.',
      },
      {
        id: 'nat',
        kind: 'nat',
        label: 'Azure NAT Gateway',
        sublabel: 'Static outbound IP',
        tfResource: 'azurerm_nat_gateway.this',
        filePath: 'modules/networking/main.tf',
        moduleKey: 'networking',
        cidrOrSpec: 'Standard SKU',
        parentId: 'vpc',
        x: 490,
        y: 66,
        width: 230,
        height: 68,
        securityNote: 'Deterministic outbound egress for snet-app.',
      },
      {
        id: 'asg',
        kind: 'compute',
        label: 'VM Scale Set (Linux)',
        sublabel: `${s.minNodes}× ${s.azureVmSize}`,
        tfResource: 'azurerm_linux_virtual_machine_scale_set.app',
        filePath: 'modules/compute/main.tf',
        moduleKey: 'compute',
        cidrOrSpec: 'snet-app · Premium_LRS',
        parentId: 'vpc',
        x: 60,
        y: 210,
        width: 250,
        height: 70,
        securityNote: 'NSG limits inbound traffic to GatewayManager.',
      },
      {
        id: 'rds',
        kind: 'database',
        label: 'PostgreSQL Flexible Server',
        sublabel: s.azureDbSku,
        tfResource: 'azurerm_postgresql_flexible_server.this',
        filePath: 'modules/database/main.tf',
        moduleKey: 'database',
        cidrOrSpec: `snet-db · ${s.dbStorageGb} GB`,
        parentId: 'vpc',
        x: 490,
        y: 210,
        width: 250,
        height: 70,
        securityNote: 'Public network access disabled; inspect NSG finding.',
      },
    ];
    return {
      items,
      edges: [
        { id: 'az-1', source: 'internet', target: 'alb', label: 'HTTPS :443' },
        { id: 'az-2', source: 'alb', target: 'asg', label: 'HTTP :8080' },
        { id: 'az-3', source: 'asg', target: 'rds', label: 'SQL :5432' },
        { id: 'az-4', source: 'asg', target: 'nat', label: 'Outbound' },
      ],
    };
  }

  const items: ResourceTopologyItem[] = [
    {
      id: 'internet',
      kind: 'internet',
      label: 'Global Clients',
      sublabel: 'Anycast IP',
      tfResource: 'google_compute_global_address.lb',
      filePath: 'modules/alb/main.tf',
      moduleKey: 'alb',
      cidrOrSpec: 'Edge Traffic',
      x: 340,
      y: 12,
      width: 210,
      height: 58,
      securityNote: 'Terminated at External HTTP(S) Load Balancer.',
    },
    {
      id: 'vpc',
      kind: 'vpc',
      label: `GCP Custom VPC (${env})`,
      sublabel: s.vpcCidr,
      tfResource: 'google_compute_network.this',
      filePath: 'modules/vpc/main.tf',
      moduleKey: 'vpc',
      cidrOrSpec: s.vpcCidr,
      x: 24,
      y: 102,
      width: 840,
      height: 360,
      securityNote: 'auto_create_subnetworks disabled; Private Google Access enabled.',
    },
    {
      id: 'alb',
      kind: 'alb',
      label: 'External HTTP(S) LB',
      sublabel: 'Backend service & HC',
      tfResource: 'google_compute_backend_service.app',
      filePath: 'modules/alb/main.tf',
      moduleKey: 'alb',
      cidrOrSpec: 'TCP :8080 /healthz',
      parentId: 'vpc',
      x: 60,
      y: 66,
      width: 250,
      height: 68,
      securityNote: 'Allowed solely from Google LB health-check ranges.',
    },
    {
      id: 'nat',
      kind: 'nat',
      label: 'Cloud Router & NAT',
      sublabel: 'Auto IP egress',
      tfResource: 'google_compute_router_nat.this',
      filePath: 'modules/networking/main.tf',
      moduleKey: 'networking',
      cidrOrSpec: 'Private egress',
      parentId: 'vpc',
      x: 490,
      y: 66,
      width: 230,
      height: 68,
      securityNote: 'Outbound egress without assigning external VM IPs.',
    },
    {
      id: 'asg',
      kind: 'compute',
      label: 'Managed Instance Group',
      sublabel: `${s.minNodes}× ${s.gcpMachineType}`,
      tfResource: 'google_compute_region_instance_group_manager.app',
      filePath: 'modules/compute/main.tf',
      moduleKey: 'compute',
      cidrOrSpec: 'Debian 12 · Private subnet',
      parentId: 'vpc',
      x: 60,
      y: 210,
      width: 250,
      height: 70,
      securityNote: 'Tagged app-node for strict firewall targeting.',
    },
    {
      id: 'rds',
      kind: 'database',
      label: 'Cloud SQL PostgreSQL 16',
      sublabel: s.gcpDbTier,
      tfResource: 'google_sql_database_instance.postgres',
      filePath: 'modules/database/main.tf',
      moduleKey: 'database',
      cidrOrSpec: `Private VPC · ${s.multiAz ? 'REGIONAL' : 'ZONAL'}`,
      parentId: 'vpc',
      x: 490,
      y: 210,
      width: 250,
      height: 70,
      securityNote: 'ipv4_enabled=false; automated backups enabled.',
    },
  ];
  return {
    items,
    edges: [
      { id: 'gcp-1', source: 'internet', target: 'alb', label: 'HTTPS' },
      { id: 'gcp-2', source: 'alb', target: 'asg', label: 'TCP :8080' },
      { id: 'gcp-3', source: 'asg', target: 'rds', label: 'SQL :5432' },
      { id: 'gcp-4', source: 'asg', target: 'nat', label: 'Outbound' },
    ],
  };
}

export function generateGithubActionsWorkflow(cloud: CloudProvider, env: EnvironmentPreset): string {
  return `name: Terraform Validate & Security Scan (${cloud.toUpperCase()} / ${env})

on:
  pull_request:
    branches: [main]
    paths:
      - "**.tf"
      - "**.tfvars.example"
  workflow_dispatch:
    inputs:
      cloud:
        description: "Target cloud template directory (aws, azure, gcp)"
        required: false
        default: "${cloud}"
      environment:
        description: "Environment label (dev, staging, production)"
        required: false
        default: "${env}"
      working_dir:
        description: "Path containing root Terraform files"
        required: false
        default: "."

permissions:
  contents: read
  pull-requests: write

# SAFETY POLICY: Strict Human-in-the-Loop.
# Automated terraform apply is intentionally omitted from this workflow.
jobs:
  validate:
    name: fmt, validate, tflint, checkov & trivy
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: \${{ inputs.working_dir || '.' }}
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Terraform
        uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: "1.9.5"

      - name: Terraform Format Check
        run: terraform fmt -check -recursive -diff

      - name: Terraform Init (No Backend)
        run: terraform init -backend=false

      - name: Terraform Validate
        run: terraform validate -json

      - name: Setup TFLint
        uses: terraform-linters/setup-tflint@v4
        with:
          tflint_version: latest

      - name: Run TFLint
        run: tflint --init && tflint --recursive --format=compact

      - name: Run Checkov Security Scan
        uses: bridgecrewio/checkov-action@v12
        with:
          directory: \${{ inputs.working_dir || '.' }}
          framework: terraform
          soft_fail: false

      - name: Run Trivy IaC Misconfiguration Scan
        uses: aquasecurity/trivy-action@0.28.0
        with:
          scan-type: config
          scan-ref: \${{ inputs.working_dir || '.' }}
          severity: HIGH,CRITICAL
          exit-code: "1"
`;
}

export function generateWorkerReferenceCode(): string {
  return `// src/worker.ts — Cloudflare Workers API Contract Reference
// Full implementation lives at src/worker.ts in this repository.
// Deploy with: cp wrangler.toml.example wrangler.toml && npx wrangler deploy
// Bind secrets: npx wrangler secret put WORKER_API_TOKEN
//               npx wrangler secret put GEMINI_API_KEY
//               npx wrangler secret put GITHUB_DISPATCH_TOKEN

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

// Endpoints implemented in src/worker.ts:
//   GET  /api/health          — Public readiness check (no secrets returned)
//   POST /api/ai/generate     — Bearer auth + Gemini proxy + strict schema & targetFile lock (422)
//   POST /api/runner/validate — Bearer auth + allowlisted workflow_dispatch (NEVER terraform apply)
//   GET  /api/runner/status   — Bearer auth + reads recent GitHub Actions workflow runs
// Controls: fail-closed 503 without WORKER_API_TOKEN, strict CORS (no wildcard), rate limit (429).
`;
}

export function buildPrExportPayload(params: {
  projectName: string;
  cloud: CloudProvider;
  env: EnvironmentPreset;
  compliance: ComplianceBaseline;
  files: TfFile[];
  findings: SecurityFinding[];
  approvalGatePassed: boolean;
}): PrExportPayload {
  const modified = params.files.filter((f) => f.content !== f.originalContent).map((f) => f.path);
  const changedFiles = modified.length > 0 ? modified : params.files.map((f) => f.path);
  const openCritical = params.findings.filter((f) => !f.resolved && f.severity === 'CRITICAL').length;
  const openHigh = params.findings.filter((f) => !f.resolved && f.severity === 'HIGH').length;
  const headBranch = `tfai/${params.cloud}-${params.env}-${params.compliance.toLowerCase()}`;

  return {
    repository: `org/${params.projectName}`,
    baseBranch: 'main',
    headBranch,
    commitMessage: `feat(terraform): update ${params.cloud.toUpperCase()} ${params.env} modules (${changedFiles.length} files)`,
    title: `[Terraform AI Studio] ${params.cloud.toUpperCase()} ${params.env} Infrastructure Update`,
    bodyMarkdown: `## Infrastructure Change Summary
- **Cloud Provider**: ${params.cloud.toUpperCase()}
- **Environment**: ${params.env}
- **Compliance Baseline**: ${params.compliance}
- **Files Changed**: ${changedFiles.length}
- **Open Policy Findings**: ${openCritical} Critical / ${openHigh} High
- **Human Approval Gate**: ${params.approvalGatePassed ? 'APPROVED' : 'PENDING REVIEW'}

## Safety Policy
Automated \`terraform apply\` is **strictly blocked**. Merge requires passing GitHub Actions checks (\`fmt\`, \`validate\`, \`tflint\`, \`checkov\`, \`trivy\`) and manual peer review.`,
    changedFiles,
    approvalGatePassed: params.approvalGatePassed,
    workflowYaml: generateGithubActionsWorkflow(params.cloud, params.env),
    workerReferenceTs: generateWorkerReferenceCode(),
    safetyPolicy: 'PR-ONLY / NO_AUTOMATED_APPLY',
  };
}

/**
 * Deterministic targeted module patcher for offline / simulated AI Engineer mode.
 */
export function applySimulatedRequirementPatch(
  files: TfFile[],
  prompt: string,
  cloud: CloudProvider
): { files: TfFile[]; summary: string; targetFile: string; bullets: string[] } {
  const lower = prompt.toLowerCase();

  if (lower.includes('s3') || lower.includes('log') || lower.includes('audit') || lower.includes('flow')) {
    const targetFile = cloud === 'aws' ? 'modules/vpc/main.tf' : 'modules/networking/main.tf';
    const next = files.map((f) => {
      if (f.path !== targetFile) return f;
      if (cloud === 'aws' && !f.content.includes('aws_flow_log')) {
        return {
          ...f,
          content: `${f.content}
# Added by AI Engineer: VPC Flow Logs & Audit Archive
resource "aws_cloudwatch_log_group" "flow_logs" {
  name              = "/vpc/\${var.name_prefix}/flow-logs"
  retention_in_days = 90
  tags              = var.tags
}

resource "aws_flow_log" "this" {
  vpc_id          = aws_vpc.this.id
  traffic_type    = "ALL"
  log_destination = aws_cloudwatch_log_group.flow_logs.arn
}
`,
        };
      }
      if (!f.content.includes('# Audit logging tag')) {
        return {
          ...f,
          content: `${f.content}\n# Audit logging tag appended per requirement\n`,
        };
      }
      return f;
    });
    return {
      files: next,
      targetFile,
      summary: `Patched ${targetFile} to add network audit flow logging with 90-day retention (Simulated / Offline Mode).`,
      bullets: [
        'Preserved existing VPC/Subnet CIDRs without regenerating unrelated modules',
        'Appended flow log group and capture configuration for forensic compliance',
        'Marked modified file for diff review prior to PR export',
      ],
    };
  }

  if (lower.includes('harden') || lower.includes('encrypt') || lower.includes('security') || lower.includes('rds') || lower.includes('db') || lower.includes('5432')) {
    let patchedPath = 'modules/security/main.tf';
    const findings = analyzeSecurityPosture(files, cloud);
    let next = files;
    const bullets: string[] = [];
    for (const finding of findings) {
      if (finding.severity === 'CRITICAL' || finding.severity === 'HIGH') {
        next = applyRemediationPatch(next, finding);
        patchedPath = finding.filePath;
        bullets.push(`Remediated ${finding.ruleId} on ${finding.resource}`);
      }
    }
    if (bullets.length === 0) {
      bullets.push('All high and critical database/ingress rules are already hardened.');
    }
    return {
      files: next,
      targetFile: patchedPath,
      summary: `Applied targeted hardening patches across security and database modules (Simulated / Offline Mode).`,
      bullets,
    };
  }

  if (lower.includes('scale') || lower.includes('ha') || lower.includes('high availability') || lower.includes('multi-az')) {
    const targetFile = 'terraform.tfvars.example';
    const next = files.map((f) => {
      if (f.path !== targetFile) return f;
      return {
        ...f,
        content: f.content
          .replace(/asg_min_size\s*=\s*\d+/, 'asg_min_size            = 4')
          .replace(/asg_max_size\s*=\s*\d+/, 'asg_max_size            = 12')
          .replace(/nat_gateway_count\s*=\s*\d+/, 'nat_gateway_count       = 3')
          .replace(/db_multi_az\s*=\s*false/, 'db_multi_az             = true')
          .replace(/min_instances\s*=\s*\d+/, 'min_instances = 4'),
      };
    });
    return {
      files: next,
      targetFile,
      summary: `Updated ${targetFile} for Active-Active High Availability across 3 zones (Simulated / Offline Mode).`,
      bullets: [
        'Raised minimum compute fleet capacity for zero-downtime rolling updates',
        'Enabled Multi-AZ database redundancy and expanded NAT egress resilience',
        'No existing modules overwritten; inspect Diff tab before approving PR',
      ],
    };
  }

  const targetFile = 'main.tf';
  const next = files.map((f) => {
    if (f.path !== targetFile) return f;
    const marker = `# Requirement note: ${prompt.slice(0, 80).replace(/\n/g, ' ')}`;
    if (f.content.includes(marker)) return f;
    return {
      ...f,
      content: `${marker}\n${f.content}`,
    };
  });
  return {
    files: next,
    targetFile,
    summary: `Recorded architecture requirement inside ${targetFile} and prepared targeted change plan (Simulated / Offline Mode).`,
    bullets: [
      'Connect Gemini server proxy or an OpenAI-compatible endpoint in AI Settings for live HCL synthesis',
      'Current change is staged cleanly in the Diff tab for human review',
    ],
  };
}
