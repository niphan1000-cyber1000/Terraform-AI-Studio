import { useState } from 'react';
import { Check, Copy, Download, GitPullRequest, ShieldCheck, X } from 'lucide-react';
import type {
  AiEngineConfig,
  AiEngineMode,
  CloudProvider,
  ComplianceBaseline,
  EnvironmentPreset,
  HaTier,
  PrExportPayload,
} from '../types/terraform';

interface PrModalProps {
  payload: PrExportPayload;
  openCriticalCount: number;
  onClose: () => void;
  onDownloadZip: () => void;
  onToggleApproval: () => void;
}

export function PrExportModal({ payload, openCriticalCount, onClose, onDownloadZip, onToggleApproval }: PrModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyPayload = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pr-modal-title"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl bg-[#11141C] border border-[#232938] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232938] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitPullRequest className="w-4 h-4 text-[#F97316]" />
            <h2 id="pr-modal-title" className="text-sm font-semibold text-white">
              GitHub Pull Request Export Payload
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PR Export modal"
            className="text-[#8B93A7] hover:text-white p-1 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg bg-[#0D1017] border border-[#232938] p-3">
              <div className="text-[#64748B]">Repository & Branches</div>
              <div className="font-mono text-white mt-1">{payload.repository}</div>
              <div className="font-mono text-[#93C5FD] mt-0.5">
                {payload.headBranch} → {payload.baseBranch}
              </div>
            </div>
            <div className="rounded-lg bg-[#0D1017] border border-[#232938] p-3">
              <div className="text-[#64748B]">Safety & Approval Gate</div>
              <div className="flex items-center justify-between mt-1">
                <span
                  className={`font-semibold ${
                    payload.approvalGatePassed
                      ? 'text-[#10B981]'
                      : openCriticalCount > 0
                        ? 'text-[#F87171]'
                        : 'text-[#F59E0B]'
                  }`}
                >
                  {payload.approvalGatePassed
                    ? 'APPROVED'
                    : openCriticalCount > 0
                      ? `BLOCKED (${openCriticalCount} CRIT)`
                      : 'PENDING REVIEW'}
                </span>
                <button
                  type="button"
                  onClick={onToggleApproval}
                  className={`text-[11px] hover:underline cursor-pointer ${
                    !payload.approvalGatePassed && openCriticalCount > 0
                      ? 'text-[#F87171]'
                      : 'text-[#F97316]'
                  }`}
                >
                  {payload.approvalGatePassed
                    ? 'Revoke'
                    : openCriticalCount > 0
                      ? 'Check policy gate'
                      : 'Approve now'}
                </button>
              </div>
              <div className="font-mono text-[10.5px] text-[#8B93A7] mt-0.5">{payload.safetyPolicy}</div>
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[#8B93A7] font-medium">Commit Message</div>
            <div className="font-mono text-white bg-[#0D1017] border border-[#232938] rounded-lg px-3 py-2">
              {payload.commitMessage}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[#8B93A7] font-medium">
              Staged Files ({payload.changedFiles.length})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 bg-[#0D1017] border border-[#232938] rounded-lg p-3">
              {payload.changedFiles.map((path) => (
                <div key={path} className="font-mono text-[11px] text-[#CBD5E1] truncate">
                  {path}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[#8B93A7] font-medium">PR Description Markdown</div>
            <pre className="font-mono text-[11px] text-[#CBD5E1] bg-[#0D1017] border border-[#232938] rounded-lg p-3 whitespace-pre-wrap m-0">
              {payload.bodyMarkdown}
            </pre>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#232938] bg-[#0D1017] flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] text-[#10B981]">
            <ShieldCheck className="w-3.5 h-3.5" />
            Includes .github/workflows/tf-validate.yml &amp; src/worker.ts
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyPayload}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171B26] hover:bg-[#232938] border border-[#232938] text-white text-xs font-medium cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied JSON' : 'Copy PR JSON'}
            </button>
            <button
              type="button"
              onClick={onDownloadZip}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Repo ZIP
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface AiSettingsModalProps {
  config: AiEngineConfig;
  onSave: (next: AiEngineConfig) => void;
  onClose: () => void;
}

export function AiSettingsModal({ config, onSave, onClose }: AiSettingsModalProps) {
  const [draft, setDraft] = useState<AiEngineConfig>(config);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-settings-title"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-xl bg-[#11141C] border border-[#232938] overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[#232938] flex items-center justify-between">
          <h2 id="ai-settings-title" className="text-sm font-semibold text-white">
            Hybrid AI Engine Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI settings modal"
            className="text-[#8B93A7] hover:text-white p-1 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div>
            <label htmlFor="ai-mode-select" className="block text-[#CBD5E1] font-medium mb-1.5">
              Engine Mode
            </label>
            <select
              id="ai-mode-select"
              value={draft.mode}
              onChange={(e) => setDraft({ ...draft, mode: e.target.value as AiEngineMode })}
              className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-3 py-2 text-white focus:outline-none focus:border-[#F97316]"
            >
              <option value="simulated">Simulated / Offline Mode (Deterministic local patches)</option>
              <option value="server-proxy">Server Proxy (Built-in Gemini backend route)</option>
              <option value="worker-proxy">Cloudflare Workers Proxy URL</option>
              <option value="openai-compatible">OpenAI-Compatible / Local Endpoint (Ollama, LM Studio)</option>
            </select>
          </div>

          {(draft.mode === 'worker-proxy' || draft.mode === 'openai-compatible') && (
            <>
              <div>
                <label htmlFor="ai-endpoint-input" className="block text-[#CBD5E1] font-medium mb-1.5">
                  Endpoint URL
                </label>
                <input
                  id="ai-endpoint-input"
                  type="url"
                  value={draft.endpointUrl}
                  onChange={(e) => setDraft({ ...draft, endpointUrl: e.target.value })}
                  placeholder={
                    draft.mode === 'worker-proxy'
                      ? 'https://tf-studio-api.example.workers.dev'
                      : 'http://localhost:11434/v1/chat/completions'
                  }
                  className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-[#F97316]"
                />
              </div>

              <div>
                <label htmlFor="ai-model-input" className="block text-[#CBD5E1] font-medium mb-1.5">
                  Model Identifier
                </label>
                <input
                  id="ai-model-input"
                  type="text"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="llama3.1 / gpt-4o-mini"
                  className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-[#F97316]"
                />
              </div>

              <div>
                <label htmlFor="ai-token-input" className="block text-[#CBD5E1] font-medium mb-1.5">
                  Session Bearer Token (Optional · Memory Only)
                </label>
                <input
                  id="ai-token-input"
                  type="password"
                  autoComplete="off"
                  value={draft.sessionApiKey}
                  onChange={(e) => setDraft({ ...draft, sessionApiKey: e.target.value })}
                  placeholder="Kept in React memory only — cleared on reload"
                  className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-[#F97316]"
                />
              </div>
            </>
          )}

          <p className="text-[11px] text-[#8B93A7] leading-relaxed">
            Built-in Gemini proxy reads its credentials strictly from server environment configuration. Custom tokens are never saved to localStorage or included in exported repositories.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-[#232938] bg-[#0D1017] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 rounded-lg bg-[#171B26] text-[#CBD5E1] border border-[#232938] text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold cursor-pointer"
          >
            Apply Settings
          </button>
        </div>
      </form>
    </div>
  );
}

interface NewProjectModalProps {
  onCreate: (opts: {
    name: string;
    cloud: CloudProvider;
    environment: EnvironmentPreset;
    compliance: ComplianceBaseline;
    haTier: HaTier;
  }) => void;
  onClose: () => void;
}

export function NewProjectModal({ onCreate, onClose }: NewProjectModalProps) {
  const [name, setName] = useState('enterprise-core-platform');
  const [cloud, setCloud] = useState<CloudProvider>('aws');
  const [environment, setEnvironment] = useState<EnvironmentPreset>('production');
  const [compliance, setCompliance] = useState<ComplianceBaseline>('CIS-Benchmark');
  const [haTier, setHaTier] = useState<HaTier>('multi-az');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = name.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'terraform-platform';
    onCreate({ name: cleaned, cloud, environment, compliance, haTier });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-project-title"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl bg-[#11141C] border border-[#232938] overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[#232938] flex items-center justify-between">
          <h2 id="new-project-title" className="text-sm font-semibold text-white">
            Create Terraform Workspace
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new project modal"
            className="text-[#8B93A7] hover:text-white p-1 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          <div>
            <label htmlFor="new-project-name" className="block text-[#CBD5E1] font-medium mb-1">
              Project Slug
            </label>
            <input
              id="new-project-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-3 py-2 text-white font-mono text-xs focus:outline-none focus:border-[#F97316]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="np-cloud" className="block text-[#CBD5E1] font-medium mb-1">
                Cloud Provider
              </label>
              <select
                id="np-cloud"
                value={cloud}
                onChange={(e) => setCloud(e.target.value as CloudProvider)}
                className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-2.5 py-2 text-white"
              >
                <option value="aws">AWS</option>
                <option value="azure">Microsoft Azure</option>
                <option value="gcp">Google Cloud</option>
              </select>
            </div>
            <div>
              <label htmlFor="np-env" className="block text-[#CBD5E1] font-medium mb-1">
                Environment
              </label>
              <select
                id="np-env"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as EnvironmentPreset)}
                className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-2.5 py-2 text-white"
              >
                <option value="dev">dev</option>
                <option value="staging">staging</option>
                <option value="production">production</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="np-compliance" className="block text-[#CBD5E1] font-medium mb-1">
                Compliance
              </label>
              <select
                id="np-compliance"
                value={compliance}
                onChange={(e) => setCompliance(e.target.value as ComplianceBaseline)}
                className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-2.5 py-2 text-white"
              >
                <option value="CIS-Benchmark">CIS Benchmark</option>
                <option value="SOC2-Type-II">SOC2 Type II</option>
                <option value="ISO-27001">ISO 27001</option>
                <option value="PCI-DSS-v4">PCI-DSS v4</option>
              </select>
            </div>
            <div>
              <label htmlFor="np-ha" className="block text-[#CBD5E1] font-medium mb-1">
                HA Tier
              </label>
              <select
                id="np-ha"
                value={haTier}
                onChange={(e) => setHaTier(e.target.value as HaTier)}
                className="w-full bg-[#0D1017] border border-[#232938] rounded-lg px-2.5 py-2 text-white"
              >
                <option value="standard">Standard</option>
                <option value="multi-az">Multi-AZ</option>
                <option value="active-active">Active-Active</option>
              </select>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#232938] bg-[#0D1017] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 rounded-lg bg-[#171B26] text-[#CBD5E1] border border-[#232938] text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold cursor-pointer"
          >
            Generate Workspace
          </button>
        </div>
      </form>
    </div>
  );
}
