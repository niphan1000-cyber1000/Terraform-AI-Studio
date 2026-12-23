import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FlaskConical,
  History,
  Play,
  ShieldAlert,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  AuditEntry,
  BottomTab,
  CloudProvider,
  EnvironmentPreset,
  SecurityFinding,
  ValidationCheck,
} from '../types/terraform';
import {
  generateGithubActionsWorkflow,
  generateWorkerReferenceCode,
} from '../utils/terraformEngine';

interface BottomConsolePaneProps {
  activeTab: BottomTab;
  onChangeTab: (tab: BottomTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  checks: ValidationCheck[];
  findings: SecurityFinding[];
  auditLog: AuditEntry[];
  cloud: CloudProvider;
  environment: EnvironmentPreset;
  approvalGatePassed: boolean;
  onApplyFindingPatch: (finding: SecurityFinding) => void;
  onInspectFile: (filePath: string) => void;
  onRerunChecks: () => void;
  onToggleApprovalGate: () => void;
}

export function BottomConsolePane({
  activeTab,
  onChangeTab,
  collapsed,
  onToggleCollapse,
  checks,
  findings,
  auditLog,
  cloud,
  environment,
  approvalGatePassed,
  onApplyFindingPatch,
  onInspectFile,
  onRerunChecks,
  onToggleApprovalGate,
}: BottomConsolePaneProps) {
  const [findingFilter, setFindingFilter] = useState<'all' | 'open' | 'resolved'>('open');
  const [ciView, setCiView] = useState<'workflow' | 'worker'>('workflow');
  const [copiedCi, setCopiedCi] = useState(false);

  const openFindingsCount = useMemo(() => findings.filter((f) => !f.resolved).length, [findings]);
  const filteredFindings = useMemo(() => {
    const severityRank: Record<SecurityFinding['severity'], number> = {
      CRITICAL: 0,
      HIGH: 1,
      MEDIUM: 2,
      LOW: 3,
    };
    const base =
      findingFilter === 'open'
        ? findings.filter((f) => !f.resolved)
        : findingFilter === 'resolved'
          ? findings.filter((f) => f.resolved)
          : findings;
    return [...base].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
  }, [findings, findingFilter]);

  const workflowYaml = useMemo(
    () => generateGithubActionsWorkflow(cloud, environment),
    [cloud, environment]
  );
  const workerTs = useMemo(() => generateWorkerReferenceCode(), []);

  const handleCopyCi = async () => {
    try {
      await navigator.clipboard.writeText(ciView === 'workflow' ? workflowYaml : workerTs);
      setCopiedCi(true);
      setTimeout(() => setCopiedCi(false), 1500);
    } catch {
      setCopiedCi(false);
    }
  };

  return (
    <section
      aria-label="Validation, Security Findings, and Execution Console"
      className={`border-t border-[#232938] bg-[#0D1017] flex flex-col shrink-0 ${
        collapsed ? 'h-10' : 'h-56'
      }`}
    >
      {/* Console Header Bar */}
      <div className="flex items-center justify-between gap-2 px-3 h-10 bg-[#11141C] border-b border-[#232938] shrink-0">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto" role="tablist" aria-label="Console tabs">
          {[
            { id: 'validation' as BottomTab, label: 'Validation', icon: Terminal, count: checks.length },
            { id: 'security' as BottomTab, label: 'Security', icon: ShieldAlert, count: openFindingsCount },
            { id: 'ci-contract' as BottomTab, label: 'CI Contract', icon: CheckCircle2 },
            { id: 'audit' as BottomTab, label: 'Audit Log', icon: History, count: auditLog.length },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  onChangeTab(tab.id);
                  if (collapsed) onToggleCollapse();
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#1D2433] text-white'
                    : 'text-[#8B93A7] hover:text-white'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${tab.id === 'security' && openFindingsCount > 0 ? 'text-[#F87171]' : ''}`} />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span className="font-mono text-[10px] text-[#8B93A7] tabular-nums">({tab.count})</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            title="Simulated / Offline Mode — connect Cloudflare Worker & GitHub Actions for live CLI execution"
            className="text-[11px] font-mono text-[#F59E0B] hidden xl:inline whitespace-nowrap"
          >
            Simulated / Offline
          </span>
          <button
            type="button"
            onClick={onRerunChecks}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded bg-[#171B26] hover:bg-[#232938] text-[#CBD5E1] border border-[#232938] cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3 h-3 text-[#10B981]" />
            Re-run
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand console pane' : 'Collapse console pane'}
            className="p-1 text-[#8B93A7] hover:text-white cursor-pointer"
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Console Body */}
      {!collapsed && (
        <div className="flex-1 overflow-auto min-h-0 p-3 text-xs">
          {activeTab === 'validation' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {checks.map((check) => (
                <div
                  key={check.id}
                  className="rounded-lg bg-[#11141C] border border-[#232938] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-mono text-[11.5px] font-semibold text-white">
                      {check.status === 'pass' && <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />}
                      {check.status === 'fail' && <XCircle className="w-3.5 h-3.5 text-[#F87171]" />}
                      {check.status === 'warn' && <ShieldAlert className="w-3.5 h-3.5 text-[#F59E0B]" />}
                      {check.status === 'queued' && <Clock className="w-3.5 h-3.5 text-[#93C5FD]" />}
                      {check.status === 'simulated' && <FlaskConical className="w-3.5 h-3.5 text-[#A78BFA]" />}
                      {check.tool}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`font-mono text-[9.5px] font-semibold uppercase ${
                          check.status === 'pass'
                            ? 'text-[#10B981]'
                            : check.status === 'fail'
                              ? 'text-[#F87171]'
                              : check.status === 'warn'
                                ? 'text-[#F59E0B]'
                                : check.status === 'simulated'
                                  ? 'text-[#A78BFA]'
                                  : 'text-[#93C5FD]'
                        }`}
                      >
                        {check.status}
                      </span>
                      <span className="text-[#3E475C]">·</span>
                      <span className="font-mono text-[10px] text-[#8B93A7]">
                        {check.scope === 'browser-static' ? 'Browser' : 'CI Runner'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#CBD5E1] leading-snug">{check.summary}</p>
                  <div className="text-[10.5px] font-mono text-[#64748B] truncate">
                    {check.details[0]}
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'security' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-[#11141C] border border-[#232938] rounded-md">
                  {(['open', 'all', 'resolved'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFindingFilter(f)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded capitalize cursor-pointer ${
                        findingFilter === f ? 'bg-[#1D2433] text-white' : 'text-[#8B93A7] hover:text-white'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-[#8B93A7]">
                  Browser static rules mirror Checkov / Trivy / tfsec policies
                </span>
              </div>

              {filteredFindings.length === 0 ? (
                <div className="rounded-lg bg-[#11141C] border border-[#232938] p-4 text-center text-[#8B93A7]">
                  No findings in this filter. Static posture checks are clean for the current HCL files.
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredFindings.map((finding) => (
                    <div
                      key={finding.id}
                      className="rounded-lg bg-[#11141C] border border-[#232938] p-3 flex flex-wrap items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-mono text-[10.5px] font-bold ${
                              finding.severity === 'CRITICAL'
                                ? 'text-[#F87171]'
                                : finding.severity === 'HIGH'
                                  ? 'text-[#FB923C]'
                                  : finding.severity === 'MEDIUM'
                                    ? 'text-[#FBBF24]'
                                    : 'text-[#93C5FD]'
                            }`}
                          >
                            {finding.severity}
                          </span>
                          <span aria-hidden="true" className="text-[#3E475C]">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-[#CBD5E1]">{finding.ruleId}</span>
                          <span aria-hidden="true" className="text-[#3E475C]">
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={() => onInspectFile(finding.filePath)}
                            className="font-mono text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                          >
                            {finding.resource} ({finding.filePath})
                          </button>
                        </div>
                        <div className="text-xs font-medium text-white">{finding.title}</div>
                        <div className="text-[11px] text-[#9BA3B4]">{finding.remediationSummary}</div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {finding.resolved ? (
                          <span className="flex items-center gap-1 text-[11px] font-medium text-[#10B981]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Patched
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onApplyFindingPatch(finding)}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#F97316] hover:bg-[#EA580C] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                          >
                            <Wrench className="w-3 h-3" />
                            Apply Patch
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'ci-contract' && (
            <div className="space-y-2.5 h-full flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-[#11141C] border border-[#232938] rounded-md">
                  <button
                    type="button"
                    onClick={() => setCiView('workflow')}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded cursor-pointer ${
                      ciView === 'workflow' ? 'bg-[#1D2433] text-white' : 'text-[#8B93A7] hover:text-white'
                    }`}
                  >
                    .github/workflows/tf-validate.yml
                  </button>
                  <button
                    type="button"
                    onClick={() => setCiView('worker')}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded cursor-pointer ${
                      ciView === 'worker' ? 'bg-[#1D2433] text-white' : 'text-[#8B93A7] hover:text-white'
                    }`}
                  >
                    src/worker.ts
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCi}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#171B26] hover:bg-[#232938] text-[#CBD5E1] border border-[#232938] text-[11px] cursor-pointer"
                >
                  {copiedCi ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                  {copiedCi ? 'Copied' : 'Copy Template'}
                </button>
              </div>
              <pre className="flex-1 overflow-auto rounded-lg bg-[#11141C] border border-[#232938] p-3 font-mono text-[11px] text-[#CBD5E1] leading-5 m-0">
                {ciView === 'workflow' ? workflowYaml : workerTs}
              </pre>
            </div>
          )}

          {activeTab === 'audit' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#232938]">
                <div className="text-[11.5px] text-[#CBD5E1]">
                  Human-in-the-Loop Gate:{' '}
                  <strong className={approvalGatePassed ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                    {approvalGatePassed ? 'Approved for PR Export' : 'Pending Human Review'}
                  </strong>
                </div>
                <button
                  type="button"
                  onClick={onToggleApprovalGate}
                  className="px-2.5 py-1 rounded bg-[#171B26] hover:bg-[#232938] text-white border border-[#232938] text-[11px] font-medium cursor-pointer"
                >
                  {approvalGatePassed ? 'Revoke Approval' : 'Approve Gate'}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11.5px]">
                  <thead className="text-[#64748B] border-b border-[#1D2230]">
                    <tr>
                      <th className="py-1.5 pr-3 font-medium">Time</th>
                      <th className="py-1.5 pr-3 font-medium">Actor</th>
                      <th className="py-1.5 pr-3 font-medium">Action</th>
                      <th className="py-1.5 pr-3 font-medium">Target</th>
                      <th className="py-1.5 font-medium">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#181D29]">
                    {auditLog.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-1.5 pr-3 font-mono text-[#64748B] whitespace-nowrap tabular-nums">
                          {entry.timestamp}
                        </td>
                        <td className="py-1.5 pr-3 text-[#CBD5E1] whitespace-nowrap">{entry.actor}</td>
                        <td className="py-1.5 pr-3 text-white">{entry.action}</td>
                        <td className="py-1.5 pr-3 font-mono text-[#93C5FD]">{entry.target}</td>
                        <td
                          className={`py-1.5 font-mono uppercase text-[10.5px] ${
                            entry.outcome === 'approved' || entry.outcome === 'patched'
                              ? 'text-[#10B981]'
                              : entry.outcome === 'blocked'
                                ? 'text-[#F87171]'
                                : 'text-[#F59E0B]'
                          }`}
                        >
                          {entry.outcome}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
