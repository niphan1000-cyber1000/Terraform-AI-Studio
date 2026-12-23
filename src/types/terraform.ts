export type CloudProvider = 'aws' | 'azure' | 'gcp';

export type EnvironmentPreset = 'dev' | 'staging' | 'production';

export type ComplianceBaseline = 'CIS-Benchmark' | 'SOC2-Type-II' | 'ISO-27001' | 'PCI-DSS-v4';

export type HaTier = 'standard' | 'multi-az' | 'active-active';

export type CenterTab = 'code' | 'architecture' | 'diff' | 'plan' | 'cost' | 'explain';

export type BottomTab = 'validation' | 'security' | 'ci-contract' | 'audit';

export type AiEngineMode = 'server-proxy' | 'worker-proxy' | 'openai-compatible' | 'simulated';

export type PipelineStageId =
  | 'requirement-analysis'
  | 'architecture-design'
  | 'terraform-generation'
  | 'security-review'
  | 'validation-queue'
  | 'pr-export';

export type PipelineStageStatus = 'pending' | 'active' | 'completed' | 'warning';

export interface PipelineStage {
  id: PipelineStageId;
  label: string;
  shortLabel: string;
  status: PipelineStageStatus;
  detail: string;
}

export interface TfFile {
  path: string;
  name: string;
  folder: string;
  language: 'hcl' | 'markdown' | 'yaml' | 'typescript';
  content: string;
  originalContent: string;
  moduleKey?: string;
  description: string;
}

export type FindingSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export interface SecurityFinding {
  id: string;
  ruleId: string;
  tool: 'static-check' | 'checkov' | 'tfsec' | 'trivy';
  severity: FindingSeverity;
  title: string;
  resource: string;
  filePath: string;
  description: string;
  remediationSummary: string;
  searchSnippet: string;
  replaceSnippet: string;
  resolved: boolean;
}

export type ValidationTool = 'static-hcl' | 'terraform-fmt' | 'terraform-validate' | 'tflint' | 'checkov' | 'trivy';

export interface ValidationCheck {
  id: string;
  tool: ValidationTool;
  scope: 'browser-static' | 'ci-runner';
  status: 'pass' | 'warn' | 'fail' | 'queued' | 'simulated';
  summary: string;
  durationMs: number;
  details: string[];
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: 'Human Engineer' | 'AI Engineer' | 'Static Analyzer' | 'Policy Gate' | 'CI Runner (Simulated)';
  action: string;
  target: string;
  outcome: 'approved' | 'patched' | 'generated' | 'blocked' | 'queued' | 'info';
  note?: string;
}

export interface CostLineItem {
  service: string;
  resourceName: string;
  spec: string;
  quantity: string;
  monthlyUsd: number;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  lineOld: number | null;
  lineNew: number | null;
  text: string;
}

export interface ResourceTopologyItem {
  id: string;
  kind:
    | 'internet'
    | 'vpc'
    | 'subnet-public'
    | 'subnet-private'
    | 'security-group'
    | 'nat'
    | 'alb'
    | 'compute'
    | 'database'
    | 'iam';
  label: string;
  sublabel: string;
  tfResource: string;
  filePath: string;
  moduleKey: string;
  cidrOrSpec: string;
  parentId?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  securityNote: string;
}

export interface AiEngineConfig {
  mode: AiEngineMode;
  endpointUrl: string;
  model: string;
  // Session-memory only; never persisted to localStorage or bundled
  sessionApiKey: string;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  timestamp: string;
  title?: string;
  summary: string;
  bullets?: string[];
  targetFile?: string;
  targetModule?: string;
  statusTag?: string;
  actions?: Array<{
    label: string;
    type: 'open-file' | 'open-diff' | 'open-architecture' | 'open-security' | 'open-pr' | 'approve-gate';
    filePath?: string;
  }>;
}

export interface PrExportPayload {
  repository: string;
  baseBranch: string;
  headBranch: string;
  commitMessage: string;
  title: string;
  bodyMarkdown: string;
  changedFiles: string[];
  approvalGatePassed: boolean;
  workflowYaml: string;
  workerReferenceTs: string;
  safetyPolicy: string;
}

export interface ProjectMeta {
  name: string;
  cloud: CloudProvider;
  environment: EnvironmentPreset;
  region: string;
  compliance: ComplianceBaseline;
  haTier: HaTier;
  lastSyncedLabel: string;
}
