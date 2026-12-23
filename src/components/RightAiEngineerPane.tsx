import { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Send,
  Settings2,
  Shield,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  AiEngineConfig,
  AssistantMessage,
  ComplianceBaseline,
  HaTier,
  PipelineStage,
  PipelineStageId,
  ProjectMeta,
} from '../types/terraform';

interface RightAiEngineerPaneProps {
  meta: ProjectMeta;
  aiConfig: AiEngineConfig;
  stages: PipelineStage[];
  messages: AssistantMessage[];
  targetModule: string;
  isRunning: boolean;
  availableModules: string[];
  onChangeCompliance: (baseline: ComplianceBaseline) => void;
  onChangeHaTier: (tier: HaTier) => void;
  onChangeTargetModule: (mod: string) => void;
  onSubmitPrompt: (prompt: string) => void;
  onClickStage: (stageId: PipelineStageId) => void;
  onMessageAction: (action: NonNullable<AssistantMessage['actions']>[number]) => void;
  onOpenAiSettings: () => void;
}

const MODE_LABELS: Record<AiEngineConfig['mode'], string> = {
  'server-proxy': 'Gemini Server Proxy',
  'worker-proxy': 'Cloudflare Worker',
  'openai-compatible': 'OpenAI-Compatible',
  simulated: 'Simulated / Offline Mode',
};

export function RightAiEngineerPane({
  meta,
  aiConfig,
  stages,
  messages,
  targetModule,
  isRunning,
  availableModules,
  onChangeCompliance,
  onChangeHaTier,
  onChangeTargetModule,
  onSubmitPrompt,
  onClickStage,
  onMessageAction,
  onOpenAiSettings,
}: RightAiEngineerPaneProps) {
  const [prompt, setPrompt] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || isRunning) return;
    onSubmitPrompt(trimmed);
    setPrompt('');
  };

  const completedCount = stages.filter((s) => s.status === 'completed').length;

  return (
    <aside
      aria-label="AI Terraform Engineer"
      className="flex flex-col h-full min-h-0 bg-[#11141C] border-l border-[#232938]"
    >
      {/* Panel Header */}
      <div className="px-3.5 py-2.5 border-b border-[#232938] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
            <Sparkles className="w-4 h-4 text-[#F97316] shrink-0" />
            <span className="truncate">AI Terraform Engineer</span>
          </div>
          <div className="text-[11px] text-[#8B93A7] truncate mt-0.5">
            {MODE_LABELS[aiConfig.mode]}
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenAiSettings}
          aria-label="Configure AI Engine Settings"
          className="p-1.5 rounded-lg bg-[#171B26] hover:bg-[#232938] border border-[#232938] text-[#CBD5E1] hover:text-white cursor-pointer shrink-0"
        >
          <Settings2 className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto min-h-0 p-3 space-y-3">
        {/* Pipeline Status Stepper Card (Reference Match: Attachment 1 dark status card) */}
        <div className="rounded-xl bg-[#151A26] border border-[#232938] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">Workflow Pipeline</span>
            <span className="font-mono text-[10.5px] text-[#9BA3B4] tabular-nums">
              {completedCount}/{stages.length} steps
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {stages.map((stage, idx) => {
              const isDone = stage.status === 'completed';
              const isActive = stage.status === 'active';
              const isWarn = stage.status === 'warning';
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => onClickStage(stage.id)}
                  title={`${idx + 1}. ${stage.label}: ${stage.detail}`}
                  className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#F97316]/15 border-[#F97316] text-white'
                      : isDone
                        ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#A7F3D0]'
                        : isWarn
                          ? 'bg-[#F59E0B]/10 border-[#F59E0B]/40 text-[#FDE68A]'
                          : 'bg-[#0D1017] border-[#232938] text-[#8B93A7] hover:text-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] tabular-nums">{idx + 1}</span>
                    {isDone && <CheckCircle2 className="w-3 h-3 text-[#10B981] shrink-0" />}
                    {isActive && <Loader2 className="w-3 h-3 text-[#F97316] animate-spin shrink-0" />}
                  </div>
                  <div className="text-[10.5px] font-medium truncate mt-0.5">{stage.shortLabel}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Structured Intake Controls */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="compliance-select" className="block text-[10.5px] text-[#8B93A7] mb-1">
              Compliance Baseline
            </label>
            <select
              id="compliance-select"
              value={meta.compliance}
              onChange={(e) => onChangeCompliance(e.target.value as ComplianceBaseline)}
              className="w-full bg-[#0B0D12] border border-[#232938] text-[#E6E9F0] text-[11.5px] rounded-md px-2 py-1.5 focus:outline-none focus:border-[#F97316]"
            >
              <option value="CIS-Benchmark">CIS Benchmark</option>
              <option value="SOC2-Type-II">SOC2 Type II</option>
              <option value="ISO-27001">ISO 27001</option>
              <option value="PCI-DSS-v4">PCI-DSS v4</option>
            </select>
          </div>
          <div>
            <label htmlFor="ha-tier-select" className="block text-[10.5px] text-[#8B93A7] mb-1">
              HA Tier
            </label>
            <select
              id="ha-tier-select"
              value={meta.haTier}
              onChange={(e) => onChangeHaTier(e.target.value as HaTier)}
              className="w-full bg-[#0B0D12] border border-[#232938] text-[#E6E9F0] text-[11.5px] rounded-md px-2 py-1.5 focus:outline-none focus:border-[#F97316]"
            >
              <option value="standard">Standard (1-AZ)</option>
              <option value="multi-az">Multi-AZ HA</option>
              <option value="active-active">Active-Active</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="target-module-select" className="block text-[10.5px] text-[#8B93A7] mb-1">
            Targeted Patch Scope (preserves other modules)
          </label>
          <select
            id="target-module-select"
            value={targetModule}
            onChange={(e) => onChangeTargetModule(e.target.value)}
            className="w-full bg-[#0B0D12] border border-[#232938] text-[#E6E9F0] font-mono text-[11px] rounded-md px-2 py-1.5 focus:outline-none focus:border-[#F97316]"
          >
            {availableModules.map((mod) => (
              <option key={mod} value={mod}>
                {mod}
              </option>
            ))}
          </select>
        </div>

        {/* Targeted Quick Patch Buttons */}
        <div className="flex flex-wrap gap-1.5">
          {[
            { label: 'Harden DB & SG', prompt: 'Harden RDS encryption and restrict PostgreSQL 5432 security group ingress' },
            { label: 'Add Flow Logs', prompt: 'Add VPC flow logs for 90-day audit compliance' },
            { label: 'Scale Multi-AZ', prompt: 'Scale compute ASG and Multi-AZ high availability settings' },
          ].map((quick) => (
            <button
              key={quick.label}
              type="button"
              disabled={isRunning}
              onClick={() => onSubmitPrompt(quick.prompt)}
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#171B26] hover:bg-[#232938] border border-[#232938] text-[11px] text-[#CBD5E1] hover:text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <Wrench className="w-3 h-3 text-[#F97316]" />
              {quick.label}
            </button>
          ))}
        </div>

        {/* Structured Conversation Feed */}
        <div className="space-y-2.5 pt-1">
          {messages.map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[90%] rounded-xl bg-[#222836] border border-[#323A4E] px-3 py-2 text-xs text-white leading-relaxed">
                  {msg.summary}
                </div>
              </div>
            ) : (
              <div
                key={msg.id}
                className="rounded-xl bg-[#0D1017] border border-[#232938] p-3 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white truncate">
                    {msg.title || 'Architecture Engineer'}
                  </span>
                  {msg.statusTag && (
                    <span className="text-[10.5px] font-mono text-[#8B93A7] shrink-0">
                      {msg.statusTag}
                    </span>
                  )}
                </div>

                <p className="text-[#CBD5E1] leading-relaxed">{msg.summary}</p>

                {msg.bullets && msg.bullets.length > 0 && (
                  <ul className="space-y-1 text-[#9BA3B4] pl-3.5 list-disc">
                    {msg.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                )}

                {msg.actions && msg.actions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {msg.actions.map((act, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => onMessageAction(act)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          idx === 0
                            ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                            : 'bg-[#171B26] hover:bg-[#232938] text-[#CBD5E1] border border-[#232938]'
                        }`}
                      >
                        {act.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </div>

      {/* Requirement Prompt Composer */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-[#232938] bg-[#0D1017] space-y-2">
        <div className="flex items-center gap-1.5 text-[10.5px] text-[#8B93A7]">
          <Shield className="w-3 h-3 text-[#10B981] shrink-0" />
          <span className="truncate">Strict Human-in-the-Loop · Never runs terraform apply</span>
        </div>
        <div className="flex items-end gap-2">
          <textarea
            aria-label="Describe Terraform architecture change or module patch"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            rows={2}
            placeholder="Ask to patch a module, harden SG rules, or add VPC flow logs..."
            className="flex-1 bg-[#11141C] border border-[#232938] rounded-lg px-2.5 py-2 text-xs text-white placeholder-[#64748B] focus:outline-none focus:border-[#F97316] resize-none"
          />
          <button
            type="submit"
            disabled={isRunning || !prompt.trim()}
            aria-label="Run AI Engineer request"
            className="h-9 px-3 rounded-lg bg-[#F97316] hover:bg-[#EA580C] disabled:bg-[#2A3142] disabled:text-[#64748B] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            {isRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      </form>
    </aside>
  );
}
