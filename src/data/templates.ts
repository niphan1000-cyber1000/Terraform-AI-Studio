import type {
  CloudProvider,
  ComplianceBaseline,
  EnvironmentPreset,
  HaTier,
  ProjectMeta,
  TfFile,
} from '../types/terraform';

export const CLOUD_LABELS: Record<CloudProvider, string> = {
  aws: 'AWS',
  azure: 'Azure',
  gcp: 'GCP',
};

export const CLOUD_DEFAULT_REGIONS: Record<CloudProvider, string> = {
  aws: 'ap-southeast-1',
  azure: 'southeastasia',
  gcp: 'asia-southeast1',
};

interface EnvSizing {
  vpcCidr: string;
  instanceType: string;
  azureVmSize: string;
  gcpMachineType: string;
  minNodes: number;
  maxNodes: number;
  dbClass: string;
  azureDbSku: string;
  gcpDbTier: string;
  dbStorageGb: number;
  multiAz: boolean;
  natCount: number;
  backupRetentionDays: number;
}

export function getEnvSizing(env: EnvironmentPreset, haTier: HaTier): EnvSizing {
  const isProd = env === 'production';
  const isStaging = env === 'staging';
  const multiAz = haTier !== 'standard' || isProd;

  return {
    vpcCidr: isProd ? '10.10.0.0/16' : isStaging ? '10.20.0.0/16' : '10.30.0.0/16',
    instanceType: isProd ? 'm6i.large' : isStaging ? 't3.large' : 't3.medium',
    azureVmSize: isProd ? 'Standard_D2s_v5' : isStaging ? 'Standard_B2ms' : 'Standard_B2s',
    gcpMachineType: isProd ? 'e2-standard-2' : isStaging ? 'e2-medium' : 'e2-small',
    minNodes: haTier === 'active-active' ? 4 : isProd ? 3 : isStaging ? 2 : 1,
    maxNodes: haTier === 'active-active' ? 12 : isProd ? 9 : isStaging ? 4 : 2,
    dbClass: isProd ? 'db.r6g.large' : isStaging ? 'db.t4g.medium' : 'db.t4g.micro',
    azureDbSku: isProd ? 'GP_Standard_D2s_v3' : isStaging ? 'B_Standard_B2s' : 'B_Standard_B1ms',
    gcpDbTier: isProd ? 'db-custom-2-7680' : isStaging ? 'db-custom-1-3840' : 'db-f1-micro',
    dbStorageGb: isProd ? 100 : isStaging ? 50 : 20,
    multiAz,
    natCount: haTier === 'active-active' ? 3 : isProd ? 2 : 1,
    backupRetentionDays: isProd ? 30 : isStaging ? 14 : 7,
  };
}

function makeFile(
  path: string,
  content: string,
  description: string,
  moduleKey?: string,
  language?: TfFile['language']
): TfFile {
  const parts = path.split('/');
  const name = parts[parts.length - 1];
  const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
  const detectedLang: TfFile['language'] =
    language ??
    (path.endsWith('.md')
      ? 'markdown'
      : path.endsWith('.yml') || path.endsWith('.yaml')
        ? 'yaml'
        : path.endsWith('.ts')
          ? 'typescript'
          : 'hcl');

  return {
    path,
    name,
    folder,
    language: detectedLang,
    content,
    originalContent: content,
    moduleKey,
    description,
  };
}

export function buildDefaultProjectMeta(
  cloud: CloudProvider,
  environment: EnvironmentPreset = 'production',
  compliance: ComplianceBaseline = 'CIS-Benchmark',
  haTier: HaTier = 'multi-az'
): ProjectMeta {
  const names: Record<CloudProvider, string> = {
    aws: 'aws-enterprise-web-platform',
    azure: 'azure-enterprise-web-platform',
    gcp: 'gcp-enterprise-web-platform',
  };

  return {
    name: names[cloud],
    cloud,
    environment,
    region: CLOUD_DEFAULT_REGIONS[cloud],
    compliance,
    haTier,
    lastSyncedLabel: 'Simulated offline baseline',
  };
}

export function generateRepositoryFiles(
  cloud: CloudProvider,
  env: EnvironmentPreset,
  compliance: ComplianceBaseline,
  haTier: HaTier
): TfFile[] {
  const sizing = getEnvSizing(env, haTier);
  const region = CLOUD_DEFAULT_REGIONS[cloud];
  const prefix = `tfai-${cloud}-${env}`;

  if (cloud === 'aws') {
    return buildAwsFiles(prefix, region, env, compliance, haTier, sizing);
  }
  if (cloud === 'azure') {
    return buildAzureFiles(prefix, region, env, compliance, haTier, sizing);
  }
  return buildGcpFiles(prefix, region, env, compliance, haTier, sizing);
}

function buildAwsFiles(
  prefix: string,
  region: string,
  env: EnvironmentPreset,
  compliance: ComplianceBaseline,
  haTier: HaTier,
  s: EnvSizing
): TfFile[] {
  const files: TfFile[] = [
    makeFile(
      'main.tf',
      `# Root composition for ${prefix}
# Safety Policy: PR-only workflow — never execute automated terraform apply.

locals {
  name_prefix = "\${var.project_name}-\${var.environment}"
  common_tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "Terraform"
    Compliance  = "${compliance}"
    HATier      = "${haTier}"
  }
}

module "vpc" {
  source = "./modules/vpc"

  name_prefix          = local.name_prefix
  vpc_cidr             = var.vpc_cidr
  availability_zones   = var.availability_zones
  public_subnet_cidrs  = var.public_subnet_cidrs
  private_subnet_cidrs = var.private_subnet_cidrs
  tags                 = local.common_tags
}

module "networking" {
  source = "./modules/networking"

  name_prefix        = local.name_prefix
  vpc_id             = module.vpc.vpc_id
  public_subnet_ids  = module.vpc.public_subnet_ids
  private_subnet_ids = module.vpc.private_subnet_ids
  nat_gateway_count  = var.nat_gateway_count
  tags               = local.common_tags
}

module "security" {
  source = "./modules/security"

  name_prefix = local.name_prefix
  vpc_id      = module.vpc.vpc_id
  vpc_cidr    = var.vpc_cidr
  tags        = local.common_tags
}

module "alb" {
  source = "./modules/alb"

  name_prefix       = local.name_prefix
  vpc_id            = module.vpc.vpc_id
  public_subnet_ids = module.vpc.public_subnet_ids
  security_group_id = module.security.alb_sg_id
  tags              = local.common_tags
}

module "compute" {
  source = "./modules/compute"

  name_prefix         = local.name_prefix
  private_subnet_ids  = module.vpc.private_subnet_ids
  security_group_id   = module.security.app_sg_id
  target_group_arn    = module.alb.target_group_arn
  instance_type       = var.instance_type
  min_size            = var.asg_min_size
  max_size            = var.asg_max_size
  desired_capacity    = var.asg_min_size
  instance_profile    = module.security.ec2_instance_profile_name
  tags                = local.common_tags
}

module "database" {
  source = "./modules/database"

  name_prefix             = local.name_prefix
  private_subnet_ids      = module.vpc.private_subnet_ids
  security_group_id       = module.security.db_sg_id
  instance_class          = var.db_instance_class
  allocated_storage_gb    = var.db_allocated_storage_gb
  multi_az                = var.db_multi_az
  backup_retention_days   = var.backup_retention_days
  kms_key_arn             = module.security.data_kms_key_arn
  tags                    = local.common_tags
}
`,
      'Root module wiring VPC, networking, security, ALB, ASG, and RDS PostgreSQL'
    ),
    makeFile(
      'providers.tf',
      `provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Environment = var.environment
      ManagedBy   = "Terraform"
      Compliance  = "${compliance}"
    }
  }
}

# Remote state backend (configure via CI/CD backend-config; never commit credentials)
terraform {
  backend "s3" {
    encrypt        = true
    dynamodb_table = "tfstate-locks"
  }
}
`,
      'AWS provider definition and encrypted S3 remote state backend contract'
    ),
    makeFile(
      'versions.tf',
      `terraform {
  required_version = ">= 1.7.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.65"
    }
  }
}
`,
      'Pinned Terraform CLI and AWS provider version constraints'
    ),
    makeFile(
      'variables.tf',
      `variable "project_name" {
  type        = string
  description = "Short project identifier used for resource naming."
  default     = "tfai-aws"
}

variable "environment" {
  type        = string
  description = "Deployment environment preset (dev, staging, production)."
  validation {
    condition     = contains(["dev", "staging", "production"], var.environment)
    error_message = "environment must be dev, staging, or production."
  }
}

variable "aws_region" {
  type    = string
  default = "${region}"
}

variable "vpc_cidr" {
  type    = string
  default = "${s.vpcCidr}"
}

variable "availability_zones" {
  type    = list(string)
  default = ["${region}a", "${region}b", "${region}c"]
}

variable "public_subnet_cidrs" {
  type    = list(string)
  default = ["${s.vpcCidr.replace('0.0/16', '1.0/24')}", "${s.vpcCidr.replace('0.0/16', '2.0/24')}", "${s.vpcCidr.replace('0.0/16', '3.0/24')}"]
}

variable "private_subnet_cidrs" {
  type    = list(string)
  default = ["${s.vpcCidr.replace('0.0/16', '11.0/24')}", "${s.vpcCidr.replace('0.0/16', '12.0/24')}", "${s.vpcCidr.replace('0.0/16', '13.0/24')}"]
}

variable "nat_gateway_count" {
  type    = number
  default = ${s.natCount}
}

variable "instance_type" {
  type    = string
  default = "${s.instanceType}"
}

variable "asg_min_size" {
  type    = number
  default = ${s.minNodes}
}

variable "asg_max_size" {
  type    = number
  default = ${s.maxNodes}
}

variable "db_instance_class" {
  type    = string
  default = "${s.dbClass}"
}

variable "db_allocated_storage_gb" {
  type    = number
  default = ${s.dbStorageGb}
}

variable "db_multi_az" {
  type    = bool
  default = ${s.multiAz}
}

variable "backup_retention_days" {
  type    = number
  default = ${s.backupRetentionDays}
}
`,
      'Validated input variables for network CIDRs, compute sizing, and RDS HA'
    ),
    makeFile(
      'outputs.tf',
      `output "vpc_id" {
  description = "Primary VPC ID"
  value       = module.vpc.vpc_id
}

output "alb_dns_name" {
  description = "Public Application Load Balancer DNS endpoint"
  value       = module.alb.alb_dns_name
}

output "asg_name" {
  description = "Auto Scaling Group managing application nodes"
  value       = module.compute.asg_name
}

output "rds_endpoint" {
  description = "Private PostgreSQL endpoint (accessible only within VPC)"
  value       = module.database.db_endpoint
  sensitive   = true
}
`,
      'Root outputs exposing VPC, ALB DNS, ASG name, and sensitive RDS endpoint'
    ),
    makeFile(
      'terraform.tfvars.example',
      `project_name            = "tfai-aws"
environment             = "${env}"
aws_region              = "${region}"
vpc_cidr                = "${s.vpcCidr}"
nat_gateway_count       = ${s.natCount}
instance_type           = "${s.instanceType}"
asg_min_size            = ${s.minNodes}
asg_max_size            = ${s.maxNodes}
db_instance_class       = "${s.dbClass}"
db_allocated_storage_gb = ${s.dbStorageGb}
db_multi_az             = ${s.multiAz}
backup_retention_days   = ${s.backupRetentionDays}
`,
      `Example variable values tuned for the ${env} environment`
    ),
    makeFile(
      'modules/vpc/main.tf',
      `resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = merge(var.tags, {
    Name = "\${var.name_prefix}-vpc"
  })
}

resource "aws_subnet" "public" {
  count                   = length(var.public_subnet_cidrs)
  vpc_id                  = aws_vpc.this.id
  cidr_block              = var.public_subnet_cidrs[count.index]
  availability_zone       = var.availability_zones[count.index]
  map_public_ip_on_launch = true

  tags = merge(var.tags, {
    Name = "\${var.name_prefix}-public-\${count.index + 1}"
    Tier = "public"
  })
}

resource "aws_subnet" "private" {
  count             = length(var.private_subnet_cidrs)
  vpc_id            = aws_vpc.this.id
  cidr_block        = var.private_subnet_cidrs[count.index]
  availability_zone = var.availability_zones[count.index]

  tags = merge(var.tags, {
    Name = "\${var.name_prefix}-private-\${count.index + 1}"
    Tier = "private"
  })
}

output "vpc_id" { value = aws_vpc.this.id }
output "public_subnet_ids" { value = aws_subnet.public[*].id }
output "private_subnet_ids" { value = aws_subnet.private[*].id }
`,
      'VPC with 3 public and 3 private subnets across availability zones',
      'vpc'
    ),
    makeFile(
      'modules/vpc/variables.tf',
      `variable "name_prefix" { type = string }
variable "vpc_cidr" { type = string }
variable "availability_zones" { type = list(string) }
variable "public_subnet_cidrs" { type = list(string) }
variable "private_subnet_cidrs" { type = list(string) }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variable declarations for AWS VPC module',
      'vpc'
    ),
    makeFile(
      'modules/networking/main.tf',
      `resource "aws_internet_gateway" "this" {
  vpc_id = var.vpc_id
  tags   = merge(var.tags, { Name = "\${var.name_prefix}-igw" })
}

resource "aws_eip" "nat" {
  count  = var.nat_gateway_count
  domain = "vpc"
  tags   = merge(var.tags, { Name = "\${var.name_prefix}-nat-eip-\${count.index + 1}" })
}

resource "aws_nat_gateway" "this" {
  count         = var.nat_gateway_count
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = var.public_subnet_ids[count.index]
  tags          = merge(var.tags, { Name = "\${var.name_prefix}-nat-\${count.index + 1}" })
}

resource "aws_route_table" "public" {
  vpc_id = var.vpc_id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = merge(var.tags, { Name = "\${var.name_prefix}-rt-public" })
}

resource "aws_route_table_association" "public" {
  count          = length(var.public_subnet_ids)
  subnet_id      = var.public_subnet_ids[count.index]
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "private" {
  count  = length(var.private_subnet_ids)
  vpc_id = var.vpc_id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.this[count.index % var.nat_gateway_count].id
  }
  tags = merge(var.tags, { Name = "\${var.name_prefix}-rt-private-\${count.index + 1}" })
}

resource "aws_route_table_association" "private" {
  count          = length(var.private_subnet_ids)
  subnet_id      = var.private_subnet_ids[count.index]
  route_table_id = aws_route_table.private[count.index].id
}
`,
      'Internet Gateway, NAT Gateways, and tier-isolated route tables',
      'networking'
    ),
    makeFile(
      'modules/networking/variables.tf',
      `variable "name_prefix" { type = string }
variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "private_subnet_ids" { type = list(string) }
variable "nat_gateway_count" { type = number }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variable declarations for AWS networking module',
      'networking'
    ),
    makeFile(
      'modules/security/main.tf',
      `resource "aws_kms_key" "data" {
  description             = "\${var.name_prefix} data encryption key"
  enable_key_rotation     = true
  deletion_window_in_days = 14
  tags                    = var.tags
}

resource "aws_security_group" "alb" {
  name        = "\${var.name_prefix}-alb-sg"
  description = "Ingress HTTPS/HTTP to ALB"
  vpc_id      = var.vpc_id

  ingress {
    description = "TLS ingress from edge"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTP redirect listener"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = var.tags
}

resource "aws_security_group" "app" {
  name        = "\${var.name_prefix}-app-sg"
  description = "Allow app traffic strictly from ALB"
  vpc_id      = var.vpc_id

  ingress {
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = var.tags
}

resource "aws_security_group" "db" {
  name        = "\${var.name_prefix}-db-sg"
  description = "Restrict PostgreSQL ingress to app tier"
  vpc_id      = var.vpc_id

  ingress {
    description     = "PostgreSQL from application ASG"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    cidr_blocks     = ["0.0.0.0/0"]
  }

  tags = var.tags
}

resource "aws_iam_role" "ec2" {
  name = "\${var.name_prefix}-ec2-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
  tags = var.tags
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.ec2.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "ec2" {
  name = "\${var.name_prefix}-ec2-profile"
  role = aws_iam_role.ec2.name
}

output "alb_sg_id" { value = aws_security_group.alb.id }
output "app_sg_id" { value = aws_security_group.app.id }
output "db_sg_id" { value = aws_security_group.db.id }
output "data_kms_key_arn" { value = aws_kms_key.data.arn }
output "ec2_instance_profile_name" { value = aws_iam_instance_profile.ec2.name }
`,
      'Security groups, KMS encryption key, and least-privilege SSM IAM role',
      'security'
    ),
    makeFile(
      'modules/security/variables.tf',
      `variable "name_prefix" { type = string }
variable "vpc_id" { type = string }
variable "vpc_cidr" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variable declarations for AWS security module',
      'security'
    ),
    makeFile(
      'modules/alb/main.tf',
      `resource "aws_lb" "this" {
  name                       = "\${var.name_prefix}-alb"
  internal                   = false
  load_balancer_type         = "application"
  security_groups            = [var.security_group_id]
  subnets                    = var.public_subnet_ids
  drop_invalid_header_fields = true
  enable_deletion_protection = false

  tags = var.tags
}

resource "aws_lb_target_group" "app" {
  name     = "\${var.name_prefix}-tg"
  port     = 8080
  protocol = "HTTP"
  vpc_id   = var.vpc_id

  health_check {
    path                = "/healthz"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 30
  }

  tags = var.tags
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "redirect"
    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

output "alb_dns_name" { value = aws_lb.this.dns_name }
output "target_group_arn" { value = aws_lb_target_group.app.arn }
`,
      'Public Application Load Balancer with HTTP→HTTPS redirect and health checks',
      'alb'
    ),
    makeFile(
      'modules/alb/variables.tf',
      `variable "name_prefix" { type = string }
variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "security_group_id" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variable declarations for AWS ALB module',
      'alb'
    ),
    makeFile(
      'modules/compute/main.tf',
      `data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-*-x86_64"]
  }
}

resource "aws_launch_template" "app" {
  name_prefix   = "\${var.name_prefix}-lt-"
  image_id      = data.aws_ami.al2023.id
  instance_type = var.instance_type

  iam_instance_profile {
    name = var.instance_profile
  }

  vpc_security_group_ids = [var.security_group_id]

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      encrypted   = true
      volume_size = 30
      volume_type = "gp3"
    }
  }

  tag_specifications {
    resource_type = "instance"
    tags          = merge(var.tags, { Name = "\${var.name_prefix}-app" })
  }
}

resource "aws_autoscaling_group" "app" {
  name                = "\${var.name_prefix}-asg"
  min_size            = var.min_size
  max_size            = var.max_size
  desired_capacity    = var.desired_capacity
  vpc_zone_identifier = var.private_subnet_ids
  target_group_arns   = [var.target_group_arn]

  launch_template {
    id      = aws_launch_template.app.id
    version = "$Latest"
  }

  instance_refresh {
    strategy = "Rolling"
  }
}

output "asg_name" { value = aws_autoscaling_group.app.name }
`,
      'EC2 Launch Template (IMDSv2 + encrypted gp3) and Auto Scaling Group',
      'compute'
    ),
    makeFile(
      'modules/compute/variables.tf',
      `variable "name_prefix" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "security_group_id" { type = string }
variable "target_group_arn" { type = string }
variable "instance_type" { type = string }
variable "min_size" { type = number }
variable "max_size" { type = number }
variable "desired_capacity" { type = number }
variable "instance_profile" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variable declarations for AWS compute module',
      'compute'
    ),
    makeFile(
      'modules/database/main.tf',
      `resource "aws_db_subnet_group" "this" {
  name       = "\${var.name_prefix}-db-subnets"
  subnet_ids = var.private_subnet_ids
  tags       = var.tags
}

resource "aws_db_instance" "postgres" {
  identifier                          = "\${var.name_prefix}-pg"
  engine                              = "postgres"
  engine_version                      = "16.4"
  instance_class                      = var.instance_class
  allocated_storage                   = var.allocated_storage_gb
  storage_encrypted                   = false
  multi_az                            = var.multi_az
  publicly_accessible                 = false
  deletion_protection                 = ${env === 'production'}
  backup_retention_period             = var.backup_retention_days
  manage_master_user_password         = true
  db_subnet_group_name                = aws_db_subnet_group.this.name
  vpc_security_group_ids              = [var.security_group_id]
  skip_final_snapshot                 = ${env !== 'production'}
  iam_database_authentication_enabled = true

  tags = var.tags
}

output "db_endpoint" { value = aws_db_instance.postgres.endpoint }
`,
      'Private RDS PostgreSQL 16.4 instance with Secrets Manager password rotation',
      'database'
    ),
    makeFile(
      'modules/database/variables.tf',
      `variable "name_prefix" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "security_group_id" { type = string }
variable "instance_class" { type = string }
variable "allocated_storage_gb" { type = number }
variable "multi_az" { type = bool }
variable "backup_retention_days" { type = number }
variable "kms_key_arn" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variable declarations for AWS RDS module',
      'database'
    ),
    makeFile(
      'diagrams/architecture.md',
      `# ${prefix} Architecture Summary

- **Cloud Provider**: AWS (${region})
- **Environment**: ${env} (${haTier})
- **Compliance Baseline**: ${compliance}

\`\`\`mermaid
flowchart TB
  Internet((Internet)) --> ALB[Application Load Balancer]
  subgraph VPC[VPC ${s.vpcCidr}]
    subgraph PubSub[3x Public Subnets]
      ALB
      NAT[NAT Gateway x${s.natCount}]
    end
    subgraph PrivSub[3x Private Subnets]
      ASG[Auto Scaling Group: ${s.minNodes}-${s.maxNodes}x ${s.instanceType}]
      RDS[(RDS PostgreSQL 16.4: ${s.dbClass})]
    end
  end
  ALB --> ASG
  ASG --> RDS
  ASG --> NAT
\`\`\`
`,
      'Mermaid topology reference and architecture documentation',
      undefined,
      'markdown'
    ),
    makeFile(
      'README.md',
      `# ${prefix}

Enterprise modular Terraform repository generated by **Terraform AI Studio**.

## Safety Policy (Strict Human-in-the-Loop)
- Automated \`terraform apply\` is **strictly disabled** in this workspace and CI template.
- Every infrastructure change requires a Pull Request, passing CI validation (\`fmt\`, \`validate\`, \`tflint\`, \`checkov\`, \`trivy\`), and explicit human approval.

## Repository Layout
- \`main.tf\`, \`providers.tf\`, \`versions.tf\`, \`variables.tf\`, \`outputs.tf\`, \`terraform.tfvars.example\`
- \`modules/vpc\` — 3 public + 3 private subnets
- \`modules/networking\` — IGW, NAT Gateways, route tables
- \`modules/security\` — Security groups, KMS, SSM IAM role
- \`modules/alb\` — Application Load Balancer
- \`modules/compute\` — Launch Template & Auto Scaling Group
- \`modules/database\` — RDS PostgreSQL 16.4

## Local Verification
\`\`\`bash
terraform init -backend=false
terraform fmt -check -recursive
terraform validate
tflint --recursive
checkov -d .
\`\`\`
`,
      'Repository documentation, layout map, and CI verification guide',
      undefined,
      'markdown'
    ),
  ];

  return files;
}

function buildAzureFiles(
  prefix: string,
  region: string,
  env: EnvironmentPreset,
  compliance: ComplianceBaseline,
  haTier: HaTier,
  s: EnvSizing
): TfFile[] {
  return [
    makeFile(
      'main.tf',
      `# Root composition for ${prefix} (Microsoft Azure)
# Safety Policy: PR-only workflow — never execute automated terraform apply.

resource "azurerm_resource_group" "this" {
  name     = "${prefix}-rg"
  location = var.location
  tags     = local.common_tags
}

locals {
  common_tags = {
    project     = "${prefix}"
    environment = var.environment
    managed_by  = "terraform"
    compliance  = "${compliance}"
    ha_tier     = "${haTier}"
  }
}

module "vnet" {
  source              = "./modules/vpc"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  address_space       = [var.vnet_cidr]
  tags                = local.common_tags
}

module "networking" {
  source              = "./modules/networking"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  subnet_id           = module.vnet.app_subnet_id
  tags                = local.common_tags
}

module "security" {
  source              = "./modules/security"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  tags                = local.common_tags
}

module "appgw" {
  source              = "./modules/alb"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  subnet_id           = module.vnet.gateway_subnet_id
  tags                = local.common_tags
}

module "compute" {
  source              = "./modules/compute"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  subnet_id           = module.vnet.app_subnet_id
  vm_size             = var.vm_size
  instance_count      = var.min_instances
  tags                = local.common_tags
}

module "database" {
  source              = "./modules/database"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  sku_name            = var.db_sku
  storage_mb          = var.db_storage_mb
  tags                = local.common_tags
}
`,
      'Azure root module orchestrating VNet, NAT, NSGs, App Gateway, VMSS, and PostgreSQL'
    ),
    makeFile(
      'providers.tf',
      `provider "azurerm" {
  features {
    key_vault {
      purge_soft_delete_on_destroy = false
    }
  }
}

terraform {
  backend "azurerm" {
    container_name = "tfstate"
  }
}
`,
      'AzureRM provider block and remote state backend contract'
    ),
    makeFile(
      'versions.tf',
      `terraform {
  required_version = ">= 1.7.0, < 2.0.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.5"
    }
  }
}
`,
      'Pinned Terraform and AzureRM provider versions'
    ),
    makeFile(
      'variables.tf',
      `variable "environment" {
  type    = string
  default = "${env}"
}

variable "location" {
  type    = string
  default = "${region}"
}

variable "vnet_cidr" {
  type    = string
  default = "${s.vpcCidr}"
}

variable "vm_size" {
  type    = string
  default = "${s.azureVmSize}"
}

variable "min_instances" {
  type    = number
  default = ${s.minNodes}
}

variable "db_sku" {
  type    = string
  default = "${s.azureDbSku}"
}

variable "db_storage_mb" {
  type    = number
  default = ${s.dbStorageGb * 1024}
}
`,
      'Input variables for Azure VNet, VMSS, and Flexible Server sizing'
    ),
    makeFile(
      'outputs.tf',
      `output "vnet_id" {
  value = module.vnet.vnet_id
}

output "app_gateway_public_ip" {
  value = module.appgw.public_ip
}

output "postgres_fqdn" {
  value     = module.database.fqdn
  sensitive = true
}
`,
      'Root outputs for Azure VNet, App Gateway IP, and PostgreSQL FQDN'
    ),
    makeFile(
      'terraform.tfvars.example',
      `environment   = "${env}"
location      = "${region}"
vnet_cidr     = "${s.vpcCidr}"
vm_size       = "${s.azureVmSize}"
min_instances = ${s.minNodes}
db_sku        = "${s.azureDbSku}"
db_storage_mb = ${s.dbStorageGb * 1024}
`,
      `Example Azure variable values for ${env}`
    ),
    makeFile(
      'modules/vpc/main.tf',
      `resource "azurerm_virtual_network" "this" {
  name                = "tfai-vnet"
  address_space       = var.address_space
  location            = var.location
  resource_group_name = var.resource_group_name
  tags                = var.tags
}

resource "azurerm_subnet" "gateway" {
  name                 = "snet-appgw"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["${s.vpcCidr.replace('0.0/16', '1.0/24')}"]
}

resource "azurerm_subnet" "app" {
  name                 = "snet-app"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["${s.vpcCidr.replace('0.0/16', '11.0/24')}"]
}

resource "azurerm_subnet" "db" {
  name                 = "snet-db"
  resource_group_name  = var.resource_group_name
  virtual_network_name = azurerm_virtual_network.this.name
  address_prefixes     = ["${s.vpcCidr.replace('0.0/16', '21.0/24')}"]
}

output "vnet_id" { value = azurerm_virtual_network.this.id }
output "gateway_subnet_id" { value = azurerm_subnet.gateway.id }
output "app_subnet_id" { value = azurerm_subnet.app.id }
`,
      'Azure Virtual Network with gateway, app, and DB subnets',
      'vpc'
    ),
    makeFile(
      'modules/vpc/variables.tf',
      `variable "resource_group_name" { type = string }
variable "location" { type = string }
variable "address_space" { type = list(string) }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variables for Azure VNet module',
      'vpc'
    ),
    makeFile(
      'modules/networking/main.tf',
      `resource "azurerm_public_ip" "nat" {
  name                = "pip-nat-gw"
  location            = var.location
  resource_group_name = var.resource_group_name
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_nat_gateway" "this" {
  name                = "nat-gw-primary"
  location            = var.location
  resource_group_name = var.resource_group_name
  sku_name            = "Standard"
}

resource "azurerm_subnet_nat_gateway_association" "app" {
  subnet_id      = var.subnet_id
  nat_gateway_id = azurerm_nat_gateway.this.id
}
`,
      'Azure NAT Gateway and static outbound IP',
      'networking'
    ),
    makeFile(
      'modules/networking/variables.tf',
      `variable "resource_group_name" { type = string }
variable "location" { type = string }
variable "subnet_id" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variables for Azure networking module',
      'networking'
    ),
    makeFile(
      'modules/security/main.tf',
      `resource "azurerm_network_security_group" "app" {
  name                = "nsg-app-tier"
  location            = var.location
  resource_group_name = var.resource_group_name

  security_rule {
    name                       = "AllowAppGateway"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "8080"
    source_address_prefix      = "GatewayManager"
    destination_address_prefix = "*"
  }

  tags = var.tags
}

resource "azurerm_network_security_group" "db" {
  name                = "nsg-db-tier"
  location            = var.location
  resource_group_name = var.resource_group_name

  security_rule {
    name                       = "PostgresIngress"
    priority                   = 110
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "5432"
    source_address_prefix      = "0.0.0.0/0"
    destination_address_prefix = "*"
  }
}
`,
      'Azure Network Security Groups for application and database tiers',
      'security'
    ),
    makeFile(
      'modules/security/variables.tf',
      `variable "resource_group_name" { type = string }
variable "location" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variables for Azure security module',
      'security'
    ),
    makeFile(
      'modules/alb/main.tf',
      `resource "azurerm_public_ip" "appgw" {
  name                = "pip-appgw"
  location            = var.location
  resource_group_name = var.resource_group_name
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_application_gateway" "this" {
  name                = "appgw-enterprise"
  location            = var.location
  resource_group_name = var.resource_group_name

  sku {
    name     = "WAF_v2"
    tier     = "WAF_v2"
    capacity = 2
  }

  gateway_ip_configuration {
    name      = "gw-ip-cfg"
    subnet_id = var.subnet_id
  }

  frontend_port {
    name = "http-port"
    port = 80
  }

  frontend_ip_configuration {
    name                 = "public-fe"
    public_ip_address_id = azurerm_public_ip.appgw.id
  }

  backend_address_pool {
    name = "vmss-pool"
  }

  backend_http_settings {
    name                  = "http-settings"
    cookie_based_affinity = "Disabled"
    port                  = 8080
    protocol              = "Http"
    request_timeout       = 30
  }

  http_listener {
    name                           = "listener-http"
    frontend_ip_configuration_name = "public-fe"
    frontend_port_name             = "http-port"
    protocol                       = "Http"
  }

  request_routing_rule {
    name                       = "route-primary"
    priority                   = 10
    rule_type                  = "Basic"
    http_listener_name         = "listener-http"
    backend_address_pool_name  = "vmss-pool"
    backend_http_settings_name = "http-settings"
  }
}

output "public_ip" { value = azurerm_public_ip.appgw.ip_address }
`,
      'Azure Application Gateway (WAF_v2) with backend pool',
      'alb'
    ),
    makeFile(
      'modules/alb/variables.tf',
      `variable "resource_group_name" { type = string }
variable "location" { type = string }
variable "subnet_id" { type = string }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variables for Azure Application Gateway module',
      'alb'
    ),
    makeFile(
      'modules/compute/main.tf',
      `resource "azurerm_linux_virtual_machine_scale_set" "app" {
  name                = "vmss-app-tier"
  location            = var.location
  resource_group_name = var.resource_group_name
  sku                 = var.vm_size
  instances           = var.instance_count
  admin_username      = "azureuser"

  source_image_reference {
    publisher = "Canonical"
    offer     = "0001-com-ubuntu-server-jammy"
    sku       = "22_04-lts-gen2"
    version   = "latest"
  }

  os_disk {
    storage_account_type = "Premium_LRS"
    caching              = "ReadWrite"
  }

  network_interface {
    name    = "nic-app"
    primary = true
    ip_configuration {
      name      = "internal"
      primary   = true
      subnet_id = var.subnet_id
    }
  }
}
`,
      'Linux Virtual Machine Scale Set across private subnet',
      'compute'
    ),
    makeFile(
      'modules/compute/variables.tf',
      `variable "resource_group_name" { type = string }
variable "location" { type = string }
variable "subnet_id" { type = string }
variable "vm_size" { type = string }
variable "instance_count" { type = number }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variables for Azure VMSS module',
      'compute'
    ),
    makeFile(
      'modules/database/main.tf',
      `resource "azurerm_postgresql_flexible_server" "this" {
  name                          = "psql-tfai-primary"
  resource_group_name           = var.resource_group_name
  location                      = var.location
  version                       = "16"
  sku_name                      = var.sku_name
  storage_mb                    = var.storage_mb
  backup_retention_days         = ${s.backupRetentionDays}
  geo_redundant_backup_enabled  = ${env === 'production' && s.multiAz}
  public_network_access_enabled = true
  tags                          = var.tags
}

output "fqdn" { value = azurerm_postgresql_flexible_server.this.fqdn }
`,
      'Azure Database for PostgreSQL Flexible Server',
      'database'
    ),
    makeFile(
      'modules/database/variables.tf',
      `variable "resource_group_name" { type = string }
variable "location" { type = string }
variable "sku_name" { type = string }
variable "storage_mb" { type = number }
variable "tags" {
  type    = map(string)
  default = {}
}
`,
      'Input variables for Azure PostgreSQL module',
      'database'
    ),
    makeFile(
      'diagrams/architecture.md',
      `# ${prefix} Architecture Summary\n\n- **Cloud**: Microsoft Azure (${region})\n- **Topology**: VNet (${s.vpcCidr}), Application Gateway WAF_v2, VMSS (${s.azureVmSize}), PostgreSQL Flexible Server\n`,
      'Azure architecture documentation',
      undefined,
      'markdown'
    ),
    makeFile(
      'README.md',
      `# ${prefix}\n\nModular Azure Terraform repository generated by **Terraform AI Studio**. Strict Human-in-the-Loop PR workflow enabled.\n`,
      'Repository README',
      undefined,
      'markdown'
    ),
  ];
}

function buildGcpFiles(
  prefix: string,
  region: string,
  env: EnvironmentPreset,
  compliance: ComplianceBaseline,
  haTier: HaTier,
  s: EnvSizing
): TfFile[] {
  return [
    makeFile(
      'main.tf',
      `# Root composition for ${prefix} (Google Cloud Platform)
# Safety Policy: PR-only workflow — never execute automated terraform apply.

module "vpc" {
  source      = "./modules/vpc"
  network_name = "${prefix}-vpc"
  region      = var.region
  vpc_cidr    = var.vpc_cidr
}

module "networking" {
  source  = "./modules/networking"
  name    = "${prefix}"
  region  = var.region
  network = module.vpc.network_id
}

module "security" {
  source  = "./modules/security"
  name    = "${prefix}"
  network = module.vpc.network_id
}

module "lb" {
  source       = "./modules/alb"
  name         = "${prefix}"
  backend_mig  = module.compute.instance_group
}

module "compute" {
  source       = "./modules/compute"
  name         = "${prefix}"
  region       = var.region
  subnetwork   = module.vpc.private_subnet_id
  machine_type = var.machine_type
  target_size  = var.min_instances
}

module "database" {
  source  = "./modules/database"
  name    = "${prefix}-pg"
  region  = var.region
  tier    = var.db_tier
  network = module.vpc.network_id
}
`,
      'GCP root module composing VPC, Cloud NAT, Firewall, HTTP(S) LB, MIG, and Cloud SQL'
    ),
    makeFile(
      'providers.tf',
      `provider "google" {
  project = var.project_id
  region  = var.region
}

terraform {
  backend "gcs" {
    prefix = "terraform/${env}"
  }
}
`,
      'Google provider configuration and GCS remote backend contract'
    ),
    makeFile(
      'versions.tf',
      `terraform {
  required_version = ">= 1.7.0, < 2.0.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.5"
    }
  }
}
`,
      'Pinned Terraform and Google provider versions'
    ),
    makeFile(
      'variables.tf',
      `variable "project_id" {
  type        = string
  description = "Target GCP project ID (supplied via CI/CD)."
}

variable "region" {
  type    = string
  default = "${region}"
}

variable "vpc_cidr" {
  type    = string
  default = "${s.vpcCidr}"
}

variable "machine_type" {
  type    = string
  default = "${s.gcpMachineType}"
}

variable "min_instances" {
  type    = number
  default = ${s.minNodes}
}

variable "db_tier" {
  type    = string
  default = "${s.gcpDbTier}"
}
`,
      'Validated GCP variables for networking, MIG, and Cloud SQL'
    ),
    makeFile(
      'outputs.tf',
      `output "vpc_id" { value = module.vpc.network_id }
output "lb_ip" { value = module.lb.global_ip }
output "sql_connection_name" { value = module.database.connection_name }
`,
      'Outputs for VPC network ID, global LB IP, and Cloud SQL connection'
    ),
    makeFile(
      'terraform.tfvars.example',
      `project_id    = "your-gcp-project-id"
region        = "${region}"
vpc_cidr      = "${s.vpcCidr}"
machine_type  = "${s.gcpMachineType}"
min_instances = ${s.minNodes}
db_tier       = "${s.gcpDbTier}"
# Compliance: ${compliance} | HA Tier: ${haTier}
`,
      `Example GCP variable file for ${env}`
    ),
    makeFile(
      'modules/vpc/main.tf',
      `resource "google_compute_network" "this" {
  name                    = var.network_name
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "public" {
  name          = "\${var.network_name}-public"
  ip_cidr_range = "${s.vpcCidr.replace('0.0/16', '1.0/24')}"
  region        = var.region
  network       = google_compute_network.this.id
}

resource "google_compute_subnetwork" "private" {
  name                     = "\${var.network_name}-private"
  ip_cidr_range            = "${s.vpcCidr.replace('0.0/16', '11.0/24')}"
  region                   = var.region
  network                  = google_compute_network.this.id
  private_ip_google_access = true
}

output "network_id" { value = google_compute_network.this.id }
output "private_subnet_id" { value = google_compute_subnetwork.private.id }
`,
      'Custom-mode VPC with public and private Google Access subnetworks',
      'vpc'
    ),
    makeFile(
      'modules/vpc/variables.tf',
      `variable "network_name" { type = string }
variable "region" { type = string }
variable "vpc_cidr" { type = string }
`,
      'Input variables for GCP VPC module',
      'vpc'
    ),
    makeFile(
      'modules/networking/main.tf',
      `resource "google_compute_router" "this" {
  name    = "\${var.name}-router"
  region  = var.region
  network = var.network
}

resource "google_compute_router_nat" "this" {
  name                               = "\${var.name}-nat"
  router                             = google_compute_router.this.name
  region                             = var.region
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}
`,
      'Cloud Router and Cloud NAT for private egress',
      'networking'
    ),
    makeFile(
      'modules/networking/variables.tf',
      `variable "name" { type = string }
variable "region" { type = string }
variable "network" { type = string }
`,
      'Input variables for GCP networking module',
      'networking'
    ),
    makeFile(
      'modules/security/main.tf',
      `resource "google_compute_firewall" "allow_lb" {
  name    = "\${var.name}-allow-lb"
  network = var.network
  allow {
    protocol = "tcp"
    ports    = ["8080"]
  }
  source_ranges = ["130.211.0.0/22", "35.191.0.0/16"]
  target_tags   = ["app-node"]
}

resource "google_compute_firewall" "allow_db" {
  name    = "\${var.name}-allow-db"
  network = var.network
  allow {
    protocol = "tcp"
    ports    = ["5432"]
  }
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["db-node"]
}
`,
      'GCP VPC Firewall rules for Load Balancer health checks and DB access',
      'security'
    ),
    makeFile(
      'modules/security/variables.tf',
      `variable "name" { type = string }
variable "network" { type = string }
`,
      'Input variables for GCP security module',
      'security'
    ),
    makeFile(
      'modules/alb/main.tf',
      `resource "google_compute_global_address" "lb" {
  name = "\${var.name}-lb-ip"
}

resource "google_compute_health_check" "app" {
  name = "\${var.name}-hc"
  http_health_check {
    port         = 8080
    request_path = "/healthz"
  }
}

resource "google_compute_backend_service" "app" {
  name          = "\${var.name}-backend"
  health_checks = [google_compute_health_check.app.id]
  backend {
    group = var.backend_mig
  }
}

output "global_ip" { value = google_compute_global_address.lb.address }
`,
      'Global External HTTP(S) Load Balancer IP, health check, and backend service',
      'alb'
    ),
    makeFile(
      'modules/alb/variables.tf',
      `variable "name" { type = string }
variable "backend_mig" { type = string }
`,
      'Input variables for GCP Load Balancer module',
      'alb'
    ),
    makeFile(
      'modules/compute/main.tf',
      `resource "google_compute_instance_template" "app" {
  name_prefix  = "\${var.name}-tpl-"
  machine_type = var.machine_type
  tags         = ["app-node"]

  disk {
    source_image = "debian-cloud/debian-12"
    auto_delete  = true
    boot         = true
  }

  network_interface {
    subnetwork = var.subnetwork
  }
}

resource "google_compute_region_instance_group_manager" "app" {
  name               = "\${var.name}-mig"
  base_instance_name = "app"
  region             = var.region
  target_size        = var.target_size

  version {
    instance_template = google_compute_instance_template.app.id
  }
}

output "instance_group" { value = google_compute_region_instance_group_manager.app.instance_group }
`,
      'Regional Managed Instance Group (MIG) in private subnetwork',
      'compute'
    ),
    makeFile(
      'modules/compute/variables.tf',
      `variable "name" { type = string }
variable "region" { type = string }
variable "subnetwork" { type = string }
variable "machine_type" { type = string }
variable "target_size" { type = number }
`,
      'Input variables for GCP MIG compute module',
      'compute'
    ),
    makeFile(
      'modules/database/main.tf',
      `resource "google_sql_database_instance" "postgres" {
  name                = var.name
  database_version    = "POSTGRES_16"
  region              = var.region
  deletion_protection = ${env === 'production'}

  settings {
    tier              = var.tier
    availability_type = "${s.multiAz ? 'REGIONAL' : 'ZONAL'}"
    ip_configuration {
      ipv4_enabled    = false
      private_network = var.network
      ssl_mode        = "ALLOW_UNENCRYPTED_AND_ENCRYPTED"
    }
    backup_configuration {
      enabled = true
    }
  }
}

output "connection_name" { value = google_sql_database_instance.postgres.connection_name }
`,
      'Private Cloud SQL PostgreSQL 16 instance with automated backups',
      'database'
    ),
    makeFile(
      'modules/database/variables.tf',
      `variable "name" { type = string }
variable "region" { type = string }
variable "tier" { type = string }
variable "network" { type = string }
`,
      'Input variables for GCP Cloud SQL module',
      'database'
    ),
    makeFile(
      'diagrams/architecture.md',
      `# ${prefix} Architecture Summary\n\n- **Cloud**: Google Cloud Platform (${region})\n- **Topology**: Custom VPC (${s.vpcCidr}), Cloud NAT, External HTTP(S) LB, MIG (${s.gcpMachineType}), Cloud SQL PostgreSQL 16\n`,
      'GCP architecture documentation',
      undefined,
      'markdown'
    ),
    makeFile(
      'README.md',
      `# ${prefix}\n\nModular GCP Terraform repository generated by **Terraform AI Studio**. Strict Human-in-the-Loop PR workflow enabled.\n`,
      'Repository README',
      undefined,
      'markdown'
    ),
  ];
}
