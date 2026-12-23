import { useCallback, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  FolderTree,
  GitPullRequest,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AiEngineConfig,
  AssistantMessage,
  AuditEntry,
  BottomTab,
  CenterTab,
  CloudProvider,
  ComplianceBaseline,
  EnvironmentPreset,
  HaTier,
  PipelineStage,
  PipelineStageId,
  ProjectMeta,
  SecurityFinding,
  TfFile,
} from './types/terraform';
import { buildDefaultProjectMeta, generateRepositoryFiles } from './data/templates';
import {
  analyzeSecurityPosture,
  applyRemediationPatch,
  buildPrExportPayload,
  countInfrastructureResources,
  countModifiedFiles,
  generateGithubActionsWorkflow,
  generateWorkerReferenceCode,
  runStaticValidationSuite,
} from './utils/terraformEngine';
import { executeTerraformAiRequest } from './utils/aiClient';
import { LeftExplorerPane } from './components/LeftExplorerPane';
import { CenterWorkspacePane } from './components/CenterWorkspacePane';
import { RightAiEngineerPane } from './components/RightAiEngineerPane';
import { BottomConsolePane } from './components/BottomConsolePane';
import {
  AiSettingsModal,
  NewProjectModal,
  PrExportModal,
} from './components/WorkspaceModals';

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function buildInitialMessages(meta: ProjectMeta): AssistantMessage[] {
  return [
    {
      id: 'msg-welcome',
      role: 'assistant',
      timestamp: nowTimeLabel(),
      title: 'Seed Reference Ready',
      statusTag: 'Offline Baseline',
      summary: `Loaded the enterprise ${meta.cloud.toUpperCase()} (${meta.environment}) reference repository with modular VPC, 3 public & 3 private subnets, NAT, Load Balancer, autoscaling compute, and PostgreSQL.`,
      bullets: [
        'Strict Human-in-the-Loop enabled — no automated terraform apply',
        'Static analyzer detected policy items ready for 1-click patch review',
        'Use targeted module controls below to patch without wiping the repo',
      ],
      actions: [
        { label: 'View Architecture', type: 'open-architecture' },
        { label: 'Review Findings', type: 'open-security' },
      ],
    },
  ];
}

function buildInitialStages(openFindingsCount: number, approvalPassed: boolean, modifiedCount: number): PipelineStage[] {
  return [
    {
      id: 'requirement-analysis',
      label: 'Requirement Analysis',
      shortLabel: 'Intake',
      status: 'completed',
      detail: 'Cloud provider, compliance baseline, and HA tier captured.',
    },
    {
      id: 'architecture-design',
      label: 'Architecture Design',
      shortLabel: 'Topology',
      status: 'completed',
      detail: 'Multi-tier network topology ready in Architecture tab.',
    },
    {
      id: 'terraform-generation',
      label: 'Terraform Generation',
      shortLabel: 'HCL Gen',
      status: 'completed',
      detail: modifiedCount > 0 ? `${modifiedCount} file(s) patched.` : 'Seed modules loaded.',
    },
    {
      id: 'security-review',
      label: 'Security Review',
      shortLabel: 'Security',
      status: openFindingsCount > 0 ? 'warning' : 'completed',
      detail:
        openFindingsCount > 0
          ? `${openFindingsCount} policy finding(s) awaiting review.`
          : 'All mapped static checks passed.',
    },
    {
      id: 'validation-queue',
      label: 'Validation Queue',
      shortLabel: 'Validate',
      status: 'completed',
      detail: 'Browser checks complete; CLI checks queued for GitHub Actions.',
    },
    {
      id: 'pr-export',
      label: 'PR Export',
      shortLabel: 'PR Gate',
      status: approvalPassed ? 'completed' : 'pending',
      detail: approvalPassed ? 'Approved by human engineer.' : 'Requires manual approval.',
    },
  ];
}

export default function App() {
  const initialMeta = useMemo(() => buildDefaultProjectMeta('aws', 'production', 'CIS-Benchmark', 'multi-az'), []);
  const initialFiles = useMemo(
    () => generateRepositoryFiles('aws', 'production', 'CIS-Benchmark', 'multi-az'),
    []
  );

  const [meta, setMeta] = useState<ProjectMeta>(initialMeta);
  const [files, setFiles] = useState<TfFile[]>(initialFiles);
  const [selectedFilePath, setSelectedFilePath] = useState<string>('main.tf');
  const [resolvedIds, setResolvedIds] = useState<string[]>([]);
  const [centerTab, setCenterTab] = useState<CenterTab>('code');
  const [bottomTab, setBottomTab] = useState<BottomTab>('security');
  const [consoleCollapsed, setConsoleCollapsed] = useState(false);
  const [approvalGatePassed, setApprovalGatePassed] = useState(false);
  const [targetModule, setTargetModule] = useState<string>('modules/security/main.tf');
  const [isAiRunning, setIsAiRunning] = useState(false);

  const [aiConfig, setAiConfig] = useState<AiEngineConfig>({
    mode: 'simulated',
    endpointUrl: '',
    model: 'gemini-helium',
    sessionApiKey: '',
  });

  const [messages, setMessages] = useState<AssistantMessage[]>(() => buildInitialMessages(initialMeta));
  const [auditLog, setAuditLog] = useState<AuditEntry[]>(() => [
    {
      id: 'aud-init',
      timestamp: nowTimeLabel(),
      actor: 'Static Analyzer',
      action: 'Initialized baseline repository & static policy scan',
      target: 'aws-enterprise-web-platform',
      outcome: 'info',
    },
    {
      id: 'aud-safety',
      timestamp: nowTimeLabel(),
      actor: 'Human Engineer',
      action: 'PR-Only Safety Policy active (automated apply disabled)',
      target: 'workspace-policy',
      outcome: 'approved',
    },
  ]);

  const [showPrModal, setShowPrModal] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [mobileDrawer, setMobileDrawer] = useState<'none' | 'explorer' | 'ai'>('none');
  const [toast, setToast] = useState<string | null>(null);

  const pushToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => {
      setToast((prev) => (prev === text ? null : prev));
    }, 3200);
  }, []);

  const appendAudit = useCallback(
    (entry: Omit<AuditEntry, 'id' | 'timestamp'>) => {
      setAuditLog((prev) => [
        { ...entry, id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp: nowTimeLabel() },
        ...prev,
      ]);
    },
    []
  );

  // Derived security findings (preserving resolved status when already patched)
  const rawFindings = useMemo(() => analyzeSecurityPosture(files, meta.cloud), [files, meta.cloud]);
  const findings = useMemo<SecurityFinding[]>(() => {
    const resolvedSet = new Set(resolvedIds);
    return rawFindings.map((f) => ({ ...f, resolved: resolvedSet.has(f.id) }));
  }, [rawFindings, resolvedIds]);

  const openFindingsCount = useMemo(() => findings.filter((f) => !f.resolved).length, [findings]);
  const validationChecks = useMemo(() => runStaticValidationSuite(files, findings), [files, findings]);
  const totalResources = useMemo(() => countInfrastructureResources(files), [files]);
  const modifiedCount = useMemo(() => countModifiedFiles(files), [files]);
  const stages = useMemo(
    () => buildInitialStages(openFindingsCount, approvalGatePassed, modifiedCount),
    [openFindingsCount, approvalGatePassed, modifiedCount]
  );

  const selectedFile = useMemo(
    () => files.find((f) => f.path === selectedFilePath) ?? files[0],
    [files, selectedFilePath]
  );

  const availableModules = useMemo(() => files.filter((f) => f.language === 'hcl').map((f) => f.path), [files]);

  const prPayload = useMemo(
    () =>
      buildPrExportPayload({
        projectName: meta.name,
        cloud: meta.cloud,
        env: meta.environment,
        compliance: meta.compliance,
        files,
        findings,
        approvalGatePassed,
      }),
    [meta, files, findings, approvalGatePassed]
  );

  const regenerateWorkspace = useCallback(
    (
      cloud: CloudProvider,
      env: EnvironmentPreset,
      compliance: ComplianceBaseline,
      haTier: HaTier,
      customName?: string
    ) => {
      const nextMeta = buildDefaultProjectMeta(cloud, env, compliance, haTier);
      if (customName) nextMeta.name = customName;
      const nextFiles = generateRepositoryFiles(cloud, env, compliance, haTier);
      setMeta(nextMeta);
      setFiles(nextFiles);
      setSelectedFilePath('main.tf');
      setTargetModule('modules/security/main.tf');
      setResolvedIds([]);
      setApprovalGatePassed(false);
      setMessages(buildInitialMessages(nextMeta));
      appendAudit({
        actor: 'Human Engineer',
        action: `Loaded ${cloud.toUpperCase()} (${env}) ${haTier} workspace`,
        target: nextMeta.name,
        outcome: 'generated',
      });
      pushToast(`Switched workspace to ${cloud.toUpperCase()} · ${env}`);
    },
    [appendAudit, pushToast]
  );

  const handleChangeFileContent = useCallback((path: string, content: string) => {
    setFiles((prev) => prev.map((f) => (f.path === path ? { ...f, content } : f)));
    setApprovalGatePassed(false);
  }, []);

  const handleRevertFile = useCallback(
    (path: string) => {
      setFiles((prev) => prev.map((f) => (f.path === path ? { ...f, content: f.originalContent } : f)));
      appendAudit({
        actor: 'Human Engineer',
        action: 'Reverted file to baseline template',
        target: path,
        outcome: 'info',
      });
      pushToast(`Reverted ${path}`);
    },
    [appendAudit, pushToast]
  );

  const handleApplyFindingPatch = useCallback(
    (finding: SecurityFinding) => {
      setFiles((prev) => applyRemediationPatch(prev, finding));
      setResolvedIds((prev) => (prev.includes(finding.id) ? prev : [...prev, finding.id]));
      setSelectedFilePath(finding.filePath);
      setApprovalGatePassed(false);
      appendAudit({
        actor: 'Human Engineer',
        action: `Applied remediation patch ${finding.ruleId}`,
        target: `${finding.resource} (${finding.filePath})`,
        outcome: 'patched',
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-patch-${Date.now()}`,
          role: 'assistant',
          timestamp: nowTimeLabel(),
          title: `Patched ${finding.ruleId}`,
          statusTag: finding.severity,
          summary: `Applied targeted fix in ${finding.filePath}: ${finding.remediationSummary}.`,
          actions: [
            { label: 'Inspect Diff', type: 'open-diff', filePath: finding.filePath },
            { label: 'Open Code', type: 'open-file', filePath: finding.filePath },
          ],
        },
      ]);
      pushToast(`Patched ${finding.ruleId} in ${finding.filePath}`);
    },
    [appendAudit, pushToast]
  );

  const openCriticalCount = useMemo(
    () => findings.filter((f) => !f.resolved && f.severity === 'CRITICAL').length,
    [findings]
  );

  const handleToggleApprovalGate = useCallback(() => {
    if (!approvalGatePassed && openCriticalCount > 0) {
      appendAudit({
        actor: 'Policy Gate',
        action: `Blocked PR approval: ${openCriticalCount} open CRITICAL finding(s) must be remediated`,
        target: meta.name,
        outcome: 'blocked',
      });
      setBottomTab('security');
      setConsoleCollapsed(false);
      pushToast(`Approval blocked — remediate ${openCriticalCount} CRITICAL finding(s) first`);
      return;
    }

    const next = !approvalGatePassed;
    setApprovalGatePassed(next);
    appendAudit({
      actor: 'Human Engineer',
      action: next ? 'Approved plan gate for Pull Request export' : 'Revoked PR approval gate',
      target: meta.name,
      outcome: next ? 'approved' : 'info',
    });
    pushToast(next ? 'Approval gate recorded — ready for PR export' : 'Approval gate revoked');
  }, [approvalGatePassed, openCriticalCount, appendAudit, meta.name, pushToast]);

  const handleDownloadZip = useCallback(async () => {
    try {
      const zip = new JSZip();
      for (const f of files) {
        zip.file(f.path, f.content);
      }
      zip.file('.github/workflows/tf-validate.yml', generateGithubActionsWorkflow(meta.cloud, meta.environment));
      zip.file('worker-reference/src/worker.ts', generateWorkerReferenceCode());

      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${meta.name}-${meta.environment}.zip`;
      a.click();
      URL.revokeObjectURL(url);

      appendAudit({
        actor: 'Human Engineer',
        action: 'Exported Terraform repository archive (.zip)',
        target: `${meta.name}-${meta.environment}.zip`,
        outcome: 'info',
      });
      pushToast(`Downloaded ${meta.name}-${meta.environment}.zip`);
    } catch {
      pushToast('ZIP export failed in this browser context.');
    }
  }, [files, meta, appendAudit, pushToast]);

  const handleSubmitAiPrompt = useCallback(
    async (prompt: string) => {
      setIsAiRunning(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `msg-user-${Date.now()}`,
          role: 'user',
          timestamp: nowTimeLabel(),
          summary: prompt,
        },
      ]);

      try {
        const result = await executeTerraformAiRequest({
          prompt,
          cloud: meta.cloud,
          environment: meta.environment,
          compliance: meta.compliance,
          haTier: meta.haTier,
          files,
          targetFilePath: targetModule,
          config: aiConfig,
        });

        setFiles(result.files);
        setSelectedFilePath(result.targetFile);
        setApprovalGatePassed(false);

        setMessages((prev) => [
          ...prev,
          {
            id: `msg-ai-${Date.now()}`,
            role: 'assistant',
            timestamp: nowTimeLabel(),
            title: 'Targeted Patch Applied',
            statusTag: result.isSimulated ? 'Simulated' : 'Live AI',
            summary: result.summary,
            bullets: result.bullets,
            targetFile: result.targetFile,
            actions: [
              { label: 'View Diff', type: 'open-diff', filePath: result.targetFile },
              { label: 'Open File', type: 'open-file', filePath: result.targetFile },
              { label: 'Open PR Gate', type: 'open-pr' },
            ],
          },
        ]);

        appendAudit({
          actor: 'AI Engineer',
          action: `${result.sourceLabel}: ${prompt.slice(0, 64)}`,
          target: result.targetFile,
          outcome: 'generated',
        });
        pushToast(`Updated ${result.targetFile} (${result.sourceLabel})`);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Request failed.';
        setMessages((prev) => [
          ...prev,
          {
            id: `msg-err-${Date.now()}`,
            role: 'assistant',
            timestamp: nowTimeLabel(),
            title: 'AI Engine Error',
            statusTag: 'Action Needed',
            summary: message,
            bullets: [
              'Switch to Simulated / Offline Mode in AI Settings to run deterministic local patches.',
              'Or configure a reachable Cloudflare Worker / OpenAI-compatible endpoint.',
            ],
          },
        ]);
      } finally {
        setIsAiRunning(false);
      }
    },
    [meta, files, targetModule, aiConfig, appendAudit, pushToast]
  );

  const handleRegenerateModule = useCallback(
    (moduleKey: string, label: string) => {
      const matchFile = files.find((f) => f.moduleKey === moduleKey)?.path ?? 'modules/security/main.tf';
      setTargetModule(matchFile);
      setMobileDrawer('ai');
      void handleSubmitAiPrompt(`Harden ${label} module (${moduleKey}) for ${meta.compliance} compliance`);
    },
    [files, meta.compliance, handleSubmitAiPrompt]
  );

  const handleRerunChecks = useCallback(() => {
    appendAudit({
      actor: 'CI Runner (Simulated)',
      action: 'Re-executed browser static HCL checks & queued CI validations',
      target: meta.name,
      outcome: 'queued',
    });
    setBottomTab('validation');
    setConsoleCollapsed(false);
    pushToast('Static validation checks refreshed (Simulated / Offline Mode)');
  }, [appendAudit, meta.name, pushToast]);

  const handleMessageAction = useCallback(
    (action: NonNullable<AssistantMessage['actions']>[number]) => {
      if (action.type === 'open-file') {
        if (action.filePath) setSelectedFilePath(action.filePath);
        setCenterTab('code');
        setMobileDrawer('none');
      } else if (action.type === 'open-diff') {
        if (action.filePath) setSelectedFilePath(action.filePath);
        setCenterTab('diff');
        setMobileDrawer('none');
      } else if (action.type === 'open-architecture') {
        setCenterTab('architecture');
        setMobileDrawer('none');
      } else if (action.type === 'open-security') {
        setBottomTab('security');
        setConsoleCollapsed(false);
        setMobileDrawer('none');
      } else if (action.type === 'open-pr') {
        setShowPrModal(true);
      } else if (action.type === 'approve-gate') {
        handleToggleApprovalGate();
      }
    },
    [handleToggleApprovalGate]
  );

  const handleClickStage = useCallback((stageId: PipelineStageId) => {
    switch (stageId) {
      case 'requirement-analysis':
        setMobileDrawer('ai');
        break;
      case 'architecture-design':
        setCenterTab('architecture');
        break;
      case 'terraform-generation':
        setCenterTab('code');
        break;
      case 'security-review':
        setBottomTab('security');
        setConsoleCollapsed(false);
        break;
      case 'validation-queue':
        setBottomTab('validation');
        setConsoleCollapsed(false);
        break;
      case 'pr-export':
        setShowPrModal(true);
        break;
    }
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#0B0D12] text-[#E6E9F0]">
      {/* Top Bar Contract: 3 zones (Wordmark — 4 concise view links — 1 primary action) */}
      <header className="h-12 px-4 border-b border-[#232938] bg-[#11141C] flex items-center justify-between gap-4 sm:gap-8 shrink-0">
        {/* Zone 1: Brand Wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileDrawer((d) => (d === 'explorer' ? 'none' : 'explorer'))}
            aria-label="Toggle project explorer"
            className="lg:hidden p-1.5 rounded-md bg-[#171B26] border border-[#232938] text-[#CBD5E1] cursor-pointer"
          >
            <FolderTree className="w-4 h-4" />
          </button>
          <span className="text-[15px] font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Terraform AI Studio
          </span>
        </div>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Primary workspace navigation" className="hidden md:flex items-center gap-6 text-xs font-medium text-[#9BA3B4]">
          <button
            type="button"
            onClick={() => setCenterTab('code')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              centerTab === 'code' ? 'text-white' : ''
            }`}
          >
            Editor
          </button>
          <button
            type="button"
            onClick={() => setCenterTab('architecture')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              centerTab === 'architecture' ? 'text-white' : ''
            }`}
          >
            Topology
          </button>
          <button
            type="button"
            onClick={() => setCenterTab('plan')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              centerTab === 'plan' ? 'text-white' : ''
            }`}
          >
            Plan Gate
          </button>
          <button
            type="button"
            onClick={() => {
              setBottomTab('ci-contract');
              setConsoleCollapsed(false);
            }}
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            CI Contract
          </button>
        </nav>

        {/* Zone 3: 1 Primary Action (+ mobile AI toggle) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileDrawer((d) => (d === 'ai' ? 'none' : 'ai'))}
            aria-label="Toggle AI Terraform Engineer"
            className="xl:hidden p-1.5 rounded-md bg-[#171B26] border border-[#232938] text-[#F97316] cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowPrModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <GitPullRequest className="w-3.5 h-3.5 shrink-0" />
            Export PR
          </button>
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Left Pane (Desktop docked) */}
        <div className="hidden lg:block w-[272px] shrink-0 h-full min-h-0">
          <LeftExplorerPane
            meta={meta}
            files={files}
            selectedFilePath={selectedFilePath}
            findings={findings}
            totalResources={totalResources}
            modifiedCount={modifiedCount}
            onSelectFile={(path) => {
              setSelectedFilePath(path);
              setCenterTab('code');
            }}
            onChangeCloud={(cloud) =>
              regenerateWorkspace(cloud, meta.environment, meta.compliance, meta.haTier)
            }
            onChangeEnvironment={(env) =>
              regenerateWorkspace(meta.cloud, env, meta.compliance, meta.haTier)
            }
            onOpenNewProject={() => setShowNewProject(true)}
            onDownloadZip={() => void handleDownloadZip()}
            onOpenPrModal={() => setShowPrModal(true)}
            onRescan={handleRerunChecks}
          />
        </div>

        {/* Center Pane + Bottom Console */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-hidden">
            <CenterWorkspacePane
              activeTab={centerTab}
              onChangeTab={setCenterTab}
              meta={meta}
              files={files}
              selectedFile={selectedFile}
              findings={findings}
              approvalGatePassed={approvalGatePassed}
              onSelectFile={setSelectedFilePath}
              onChangeFileContent={handleChangeFileContent}
              onRevertFile={handleRevertFile}
              onOpenSecurityTab={() => {
                setBottomTab('security');
                setConsoleCollapsed(false);
              }}
              onToggleApprovalGate={handleToggleApprovalGate}
              onOpenPrModal={() => setShowPrModal(true)}
              onRegenerateModule={handleRegenerateModule}
            />
          </div>

          <BottomConsolePane
            activeTab={bottomTab}
            onChangeTab={setBottomTab}
            collapsed={consoleCollapsed}
            onToggleCollapse={() => setConsoleCollapsed((c) => !c)}
            checks={validationChecks}
            findings={findings}
            auditLog={auditLog}
            cloud={meta.cloud}
            environment={meta.environment}
            approvalGatePassed={approvalGatePassed}
            onApplyFindingPatch={handleApplyFindingPatch}
            onInspectFile={(path) => {
              setSelectedFilePath(path);
              setCenterTab('code');
            }}
            onRerunChecks={handleRerunChecks}
            onToggleApprovalGate={handleToggleApprovalGate}
          />
        </main>

        {/* Right Pane (Desktop docked) */}
        <div className="hidden xl:block w-[348px] shrink-0 h-full min-h-0">
          <RightAiEngineerPane
            meta={meta}
            aiConfig={aiConfig}
            stages={stages}
            messages={messages}
            targetModule={targetModule}
            isRunning={isAiRunning}
            availableModules={availableModules}
            onChangeCompliance={(compliance) => {
              setMeta((prev) => ({ ...prev, compliance }));
              pushToast(`Compliance baseline updated to ${compliance}`);
            }}
            onChangeHaTier={(haTier) =>
              regenerateWorkspace(meta.cloud, meta.environment, meta.compliance, haTier, meta.name)
            }
            onChangeTargetModule={setTargetModule}
            onSubmitPrompt={(p) => void handleSubmitAiPrompt(p)}
            onClickStage={handleClickStage}
            onMessageAction={handleMessageAction}
            onOpenAiSettings={() => setShowAiSettings(true)}
          />
        </div>

        {/* Mobile / Tablet Drawers */}
        {mobileDrawer === 'explorer' && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div className="w-72 max-w-[85vw] h-full shadow-2xl relative">
              <button
                type="button"
                onClick={() => setMobileDrawer('none')}
                aria-label="Close explorer drawer"
                className="absolute right-2 top-2 z-10 p-1 rounded bg-[#171B26] text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <LeftExplorerPane
                meta={meta}
                files={files}
                selectedFilePath={selectedFilePath}
                findings={findings}
                totalResources={totalResources}
                modifiedCount={modifiedCount}
                onSelectFile={(path) => {
                  setSelectedFilePath(path);
                  setCenterTab('code');
                  setMobileDrawer('none');
                }}
                onChangeCloud={(cloud) =>
                  regenerateWorkspace(cloud, meta.environment, meta.compliance, meta.haTier)
                }
                onChangeEnvironment={(env) =>
                  regenerateWorkspace(meta.cloud, env, meta.compliance, meta.haTier)
                }
                onOpenNewProject={() => {
                  setMobileDrawer('none');
                  setShowNewProject(true);
                }}
                onDownloadZip={() => void handleDownloadZip()}
                onOpenPrModal={() => {
                  setMobileDrawer('none');
                  setShowPrModal(true);
                }}
                onRescan={handleRerunChecks}
              />
            </div>
            <div className="flex-1 bg-black/60" onClick={() => setMobileDrawer('none')} />
          </div>
        )}

        {mobileDrawer === 'ai' && (
          <div className="fixed inset-0 z-40 xl:hidden flex justify-end">
            <div className="flex-1 bg-black/60" onClick={() => setMobileDrawer('none')} />
            <div className="w-[340px] max-w-[92vw] h-full shadow-2xl relative">
              <button
                type="button"
                onClick={() => setMobileDrawer('none')}
                aria-label="Close AI Engineer drawer"
                className="absolute right-12 top-2.5 z-10 p-1 rounded bg-[#171B26] text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <RightAiEngineerPane
                meta={meta}
                aiConfig={aiConfig}
                stages={stages}
                messages={messages}
                targetModule={targetModule}
                isRunning={isAiRunning}
                availableModules={availableModules}
                onChangeCompliance={(compliance) => {
                  setMeta((prev) => ({ ...prev, compliance }));
                  pushToast(`Compliance baseline updated to ${compliance}`);
                }}
                onChangeHaTier={(haTier) =>
                  regenerateWorkspace(meta.cloud, meta.environment, meta.compliance, haTier, meta.name)
                }
                onChangeTargetModule={setTargetModule}
                onSubmitPrompt={(p) => void handleSubmitAiPrompt(p)}
                onClickStage={handleClickStage}
                onMessageAction={handleMessageAction}
                onOpenAiSettings={() => {
                  setMobileDrawer('none');
                  setShowAiSettings(true);
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {showPrModal && (
        <PrExportModal
          payload={prPayload}
          openCriticalCount={openCriticalCount}
          onClose={() => setShowPrModal(false)}
          onDownloadZip={() => void handleDownloadZip()}
          onToggleApproval={handleToggleApprovalGate}
        />
      )}

      {showAiSettings && (
        <AiSettingsModal
          config={aiConfig}
          onSave={(next) => {
            setAiConfig(next);
            pushToast(`AI engine switched to ${next.mode}`);
          }}
          onClose={() => setShowAiSettings(false)}
        />
      )}

      {showNewProject && (
        <NewProjectModal
          onCreate={(opts) =>
            regenerateWorkspace(opts.cloud, opts.environment, opts.compliance, opts.haTier, opts.name)
          }
          onClose={() => setShowNewProject(false)}
        />
      )}

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-12 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-[#1C2230] border border-[#323C52] text-xs text-white font-medium shadow-lg whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
