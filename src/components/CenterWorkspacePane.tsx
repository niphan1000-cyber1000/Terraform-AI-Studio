import { useMemo } from 'react';
import {
  CheckCircle2,
  Code2,
  DollarSign,
  FileDiff,
  GitPullRequest,
  Info,
  Network,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type {
  CenterTab,
  ProjectMeta,
  SecurityFinding,
  TfFile,
} from '../types/terraform';
import { computeUnifiedDiff, estimateMonthlyCost } from '../utils/terraformEngine';
import { HclCodeEditor } from './HclCodeEditor';
import { ArchitectureVisualizer } from './ArchitectureVisualizer';

interface CenterWorkspacePaneProps {
  activeTab: CenterTab;
  onChangeTab: (tab: CenterTab) => void;
  meta: ProjectMeta;
  files: TfFile[];
  selectedFile: TfFile;
  findings: SecurityFinding[];
  approvalGatePassed: boolean;
  onSelectFile: (path: string) => void;
  onChangeFileContent: (path: string, content: string) => void;
  onRevertFile: (path: string) => void;
  onOpenSecurityTab: () => void;
  onToggleApprovalGate: () => void;
  onOpenPrModal: () => void;
  onRegenerateModule: (moduleKey: string, label: string) => void;
}

const TABS: Array<{ id: CenterTab; label: string; icon: typeof Code2 }> = [
  { id: 'code', label: 'Code', icon: Code2 },
  { id: 'architecture', label: 'Architecture', icon: Network },
  { id: 'diff', label: 'Diff', icon: FileDiff },
  { id: 'plan', label: 'Plan', icon: ShieldCheck },
  { id: 'cost', label: 'Cost', icon: DollarSign },
  { id: 'explain', label: 'Explain', icon: Info },
];

export function CenterWorkspacePane({
  activeTab,
  onChangeTab,
  meta,
  files,
  selectedFile,
  findings,
  approvalGatePassed,
  onSelectFile,
  onChangeFileContent,
  onRevertFile,
  onOpenSecurityTab,
  onToggleApprovalGate,
  onOpenPrModal,
  onRegenerateModule,
}: CenterWorkspacePaneProps) {
  const openFindings = useMemo(() => findings.filter((f) => !f.resolved), [findings]);
  const modifiedFiles = useMemo(() => files.filter((f) => f.content !== f.originalContent), [files]);
  const diffLines = useMemo(
    () => computeUnifiedDiff(selectedFile.originalContent, selectedFile.content),
    [selectedFile.originalContent, selectedFile.content]
  );
  const cost = useMemo(
    () => estimateMonthlyCost(meta.cloud, meta.environment, meta.haTier),
    [meta.cloud, meta.environment, meta.haTier]
  );

  const criticalOpen = openFindings.filter((f) => f.severity === 'CRITICAL').length;

  return (
    <section
      aria-label="Workspace Editor and Visualizer"
      className="flex flex-col h-full min-h-0 min-w-0 bg-[#0D1017]"
    >
      {/* Top Tab Strip (Reference Match: Orange active tab pill from Attachment 1) */}
      <div
        role="tablist"
        aria-label="Workspace views"
        className="flex items-center justify-between gap-2 px-3 py-2 bg-[#11141C] border-b border-[#232938] overflow-x-auto"
      >
        <div className="flex items-center gap-1 shrink-0">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const badgeCount = tab.id === 'diff' ? modifiedFiles.length : 0;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => onChangeTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#F97316] text-white'
                    : 'text-[#9BA3B4] hover:text-white hover:bg-[#171B26]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                {badgeCount > 0 && (
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      isActive ? 'text-white/90' : 'text-[#F59E0B]'
                    }`}
                  >
                    ({badgeCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="hidden 2xl:flex items-center gap-2 text-[11px] text-[#8B93A7] shrink-0">
          <span>PR-Only</span>
          <span aria-hidden="true" className="text-[#3E475C]">
            ·
          </span>
          <span className="font-mono text-[#10B981]">No auto-apply</span>
        </div>
      </div>

      {/* Active Tab Content */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {activeTab === 'code' && (
          <HclCodeEditor
            file={selectedFile}
            openFindings={openFindings}
            onChangeContent={onChangeFileContent}
            onRevertFile={onRevertFile}
            onOpenSecurityTab={onOpenSecurityTab}
          />
        )}

        {activeTab === 'architecture' && (
          <ArchitectureVisualizer
            cloud={meta.cloud}
            environment={meta.environment}
            haTier={meta.haTier}
            onInspectFile={(path) => {
              onSelectFile(path);
              onChangeTab('code');
            }}
            onRegenerateModule={onRegenerateModule}
          />
        )}

        {activeTab === 'diff' && (
          <div className="flex flex-col h-full min-h-0">
            <div className="px-4 py-2.5 bg-[#11141C] border-b border-[#232938] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-white font-medium">Diff Review</span>
                <span aria-hidden="true" className="text-[#3E475C]">
                  ·
                </span>
                <span className="font-mono text-[#93C5FD] truncate">{selectedFile.path}</span>
              </div>
              {modifiedFiles.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {modifiedFiles.map((mf) => (
                    <button
                      key={mf.path}
                      type="button"
                      onClick={() => onSelectFile(mf.path)}
                      className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer whitespace-nowrap ${
                        mf.path === selectedFile.path
                          ? 'bg-[#F97316]/20 text-[#FB923C] border border-[#F97316]/40'
                          : 'bg-[#171B26] text-[#9BA3B4] hover:text-white border border-[#232938]'
                      }`}
                    >
                      {mf.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-auto font-mono text-[12px] leading-6 py-2">
              {selectedFile.content === selectedFile.originalContent ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm text-[#CBD5E1] font-sans font-medium">
                    No local edits in {selectedFile.path}
                  </p>
                  <p className="text-xs text-[#8B93A7] font-sans">
                    Apply a security remediation patch, run a targeted AI request, or edit HCL directly to inspect line-by-line diffs here.
                  </p>
                </div>
              ) : (
                diffLines
                  .filter((_line, idx) => {
                    const start = Math.max(0, idx - 4);
                    const end = Math.min(diffLines.length - 1, idx + 4);
                    for (let k = start; k <= end; k++) {
                      if (diffLines[k].type !== 'context') return true;
                    }
                    return false;
                  })
                  .map((line, i) => (
                    <div
                      key={i}
                      className={`flex px-4 ${
                        line.type === 'add'
                          ? 'bg-[#10B981]/12 text-[#86EFAC]'
                          : line.type === 'remove'
                            ? 'bg-[#EF4444]/12 text-[#FCA5A5]'
                            : 'text-[#9BA3B4]'
                      }`}
                    >
                      <span className="w-8 text-right pr-2 text-[#546078] select-none tabular-nums shrink-0">
                        {line.lineOld ?? ''}
                      </span>
                      <span className="w-8 text-right pr-3 text-[#546078] select-none tabular-nums shrink-0">
                        {line.lineNew ?? ''}
                      </span>
                      <span className="w-4 select-none shrink-0 font-bold">
                        {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                      </span>
                      <pre className="m-0 whitespace-pre">{line.text}</pre>
                    </div>
                  ))
              )}
            </div>
          </div>
        )}

        {activeTab === 'plan' && (
          <div className="h-full overflow-y-auto p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#232938] pb-4">
              <div>
                <h2 className="text-base font-semibold text-white">Simulated Plan & Approval Gate</h2>
                <p className="text-xs text-[#8B93A7] mt-1">
                  Offline preview of pending Terraform state changes. Authoritative <code className="font-mono text-[#CBD5E1]">terraform plan</code> runs inside GitHub Actions CI.
                </p>
              </div>
              <span className="text-xs font-mono text-[#F59E0B]">Simulated / Offline Mode</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#11141C] border border-[#232938] p-4">
                <div className="text-xs text-[#8B93A7]">Planned Additions</div>
                <div className="text-2xl font-bold font-mono text-[#10B981] tabular-nums mt-1">
                  +{files.filter((f) => f.language === 'hcl').length + 4}
                </div>
              </div>
              <div className="rounded-xl bg-[#11141C] border border-[#232938] p-4">
                <div className="text-xs text-[#8B93A7]">In-Place Updates</div>
                <div className="text-2xl font-bold font-mono text-[#F59E0B] tabular-nums mt-1">
                  ~{modifiedFiles.length}
                </div>
              </div>
              <div className="rounded-xl bg-[#11141C] border border-[#232938] p-4">
                <div className="text-xs text-[#8B93A7]">Planned Destroys</div>
                <div className="text-2xl font-bold font-mono text-[#E6E9F0] tabular-nums mt-1">0</div>
              </div>
            </div>

            {/* Human-in-the-loop Gate */}
            <div className="rounded-xl bg-[#11141C] border border-[#232938] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    {approvalGatePassed ? (
                      <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                    ) : (
                      <TriangleAlert className="w-4 h-4 text-[#F59E0B]" />
                    )}
                    Human-in-the-Loop Release Gate
                  </div>
                  <p className="text-xs text-[#9BA3B4] leading-relaxed">
                    Automated <code className="font-mono text-[#CBD5E1]">terraform apply</code> is disabled across the entire workspace. Confirm review below to mark the Pull Request payload as approved for CI handoff.
                  </p>
                </div>
              </div>

              <div className="text-xs text-[#8B93A7] space-y-1.5 pt-2 border-t border-[#232938]">
                <div className="flex items-center justify-between">
                  <span>Critical security findings remaining</span>
                  <span className={`font-mono font-semibold tabular-nums ${criticalOpen > 0 ? 'text-[#F87171]' : 'text-[#10B981]'}`}>
                    {criticalOpen}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Modified repository files staged</span>
                  <span className="font-mono text-[#E6E9F0] tabular-nums">{modifiedFiles.length}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Automated apply safeguard</span>
                  <span className="font-mono text-[#10B981]">Blocked (PR-Only)</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={onToggleApprovalGate}
                  className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    approvalGatePassed
                      ? 'bg-[#10B981]/20 text-[#6EE7B7] border border-[#10B981]/40 hover:bg-[#10B981]/30'
                      : criticalOpen > 0
                        ? 'bg-[#EF4444]/15 text-[#FCA5A5] border border-[#EF4444]/40 hover:bg-[#EF4444]/25'
                        : 'bg-[#F97316] text-white hover:bg-[#EA580C]'
                  }`}
                >
                  {approvalGatePassed
                    ? 'Approval Recorded (Revoke)'
                    : criticalOpen > 0
                      ? `Blocked (${criticalOpen} Critical Open)`
                      : 'Approve Plan for PR Export'}
                </button>
                <button
                  type="button"
                  onClick={onOpenPrModal}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-[#171B26] hover:bg-[#232938] text-[#E6E9F0] border border-[#232938] cursor-pointer whitespace-nowrap"
                >
                  <GitPullRequest className="w-3.5 h-3.5 text-[#F97316]" />
                  Open PR Export Payload
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'cost' && (
          <div className="h-full overflow-y-auto p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#232938] pb-4">
              <div>
                <h2 className="text-base font-semibold text-white">Estimated Monthly Infrastructure Cost</h2>
                <p className="text-xs text-[#8B93A7] mt-1">
                  Directional on-demand estimate for {meta.cloud.toUpperCase()} · {meta.environment} · {meta.haTier} ({meta.region})
                </p>
              </div>
              <div className="text-right">
                <div className="text-2xl font-bold font-mono text-white tabular-nums">
                  ${cost.totalMonthlyUsd.toLocaleString()}
                  <span className="text-xs font-normal text-[#8B93A7]"> / mo</span>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#232938] bg-[#11141C]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#232938] text-[#8B93A7]">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Service</th>
                    <th className="py-2.5 px-4 font-medium">Terraform Resource</th>
                    <th className="py-2.5 px-4 font-medium">Spec</th>
                    <th className="py-2.5 px-4 font-medium">Sizing</th>
                    <th className="py-2.5 px-4 font-medium text-right">Est. USD / mo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D2230]">
                  {cost.items.map((item) => (
                    <tr key={item.resourceName} className="hover:bg-[#161B26]">
                      <td className="py-2.5 px-4 text-white font-medium whitespace-nowrap">{item.service}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[#93C5FD]">{item.resourceName}</td>
                      <td className="py-2.5 px-4 text-[#CBD5E1]">{item.spec}</td>
                      <td className="py-2.5 px-4 text-[#9BA3B4]">{item.quantity}</td>
                      <td className="py-2.5 px-4 font-mono text-white text-right tabular-nums">
                        ${item.monthlyUsd.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-[#232938] bg-[#151924]">
                  <tr>
                    <td colSpan={4} className="py-2.5 px-4 text-xs font-semibold text-[#CBD5E1]">
                      Estimated Baseline Total (excl. data egress & support plans)
                    </td>
                    <td className="py-2.5 px-4 font-mono text-sm font-bold text-[#F97316] text-right tabular-nums">
                      ${cost.totalMonthlyUsd.toLocaleString()}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'explain' && (
          <div className="h-full overflow-y-auto p-5 space-y-5">
            <div className="border-b border-[#232938] pb-4">
              <h2 className="text-base font-semibold text-white">
                Architecture Explanation — {meta.cloud.toUpperCase()} ({meta.environment})
              </h2>
              <p className="text-xs text-[#9BA3B4] mt-1.5 leading-relaxed max-w-2xl">
                This repository follows a modular enterprise layout separating network topology, egress routing, security boundaries, L7 ingress, autoscaling compute, and private managed PostgreSQL storage.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[
                {
                  title: 'Network & Isolation',
                  body: 'Dedicated public and private subnet tiers prevent compute nodes and PostgreSQL databases from receiving public IP addresses. Outbound access flows strictly through managed NAT.',
                  path: 'modules/vpc/main.tf',
                },
                {
                  title: 'Security & Identity',
                  body: 'Least-privilege IAM/SSM access eliminates open SSH port 22. Database encryption at rest and CIDR scoping are checked continuously by static analyzers and CI scanners.',
                  path: 'modules/security/main.tf',
                },
                {
                  title: 'Elastic Compute & Ingress',
                  body: 'Public load balancers terminate TLS and forward validated HTTP health-checked traffic exclusively to private autoscaling compute groups.',
                  path: 'modules/compute/main.tf',
                },
                {
                  title: 'CI Validation Contract',
                  body: 'Every repository exports a GitHub Actions workflow running terraform fmt, validate, tflint, checkov, and trivy with automated apply explicitly excluded.',
                  path: 'README.md',
                },
              ].map((card) => (
                <div
                  key={card.title}
                  className="rounded-xl bg-[#11141C] border border-[#232938] p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-white">{card.title}</h3>
                    <p className="text-xs text-[#9BA3B4] mt-1.5 leading-relaxed">{card.body}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFile(card.path);
                      onChangeTab('code');
                    }}
                    className="self-start text-xs font-mono text-[#F97316] hover:text-[#FB923C] cursor-pointer"
                  >
                    Inspect {card.path} →
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
