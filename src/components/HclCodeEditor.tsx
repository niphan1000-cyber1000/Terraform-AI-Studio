import { useState, type ReactNode } from 'react';
import { Check, CheckCircle2, Copy, Download, Edit3, Eye, RotateCcw, ShieldAlert } from 'lucide-react';
import type { SecurityFinding, TfFile } from '../types/terraform';

interface HclCodeEditorProps {
  file: TfFile;
  openFindings: SecurityFinding[];
  onChangeContent: (path: string, content: string) => void;
  onRevertFile: (path: string) => void;
  onOpenSecurityTab: () => void;
}

function highlightHclLine(line: string, idx: number): ReactNode {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return (
      <span key={idx} className="text-[#64748B] italic">
        {line}
      </span>
    );
  }

  // Split simple HCL/YAML/MD tokens safely without raw HTML injection
  const regex =
    /("[^"]*"|\b(?:resource|module|variable|output|provider|terraform|locals|data|ingress|egress|route|settings|sku|version|filter|block_device_mappings|metadata_options|default_action|redirect|health_check|instance_refresh|launch_template|assume_role_policy|true|false)\b|\b\d+(?:\.\d+)?\b)/g;

  const parts = line.split(regex);
  return (
    <span key={idx}>
      {parts.map((part, i) => {
        if (!part) return null;
        if (part.startsWith('"') && part.endsWith('"')) {
          return (
            <span key={i} className="text-[#86EFAC]">
              {part}
            </span>
          );
        }
        if (part === 'true' || part === 'false') {
          return (
            <span key={i} className="text-[#F59E0B] font-medium">
              {part}
            </span>
          );
        }
        if (/^\d+(?:\.\d+)?$/.test(part)) {
          return (
            <span key={i} className="text-[#93C5FD]">
              {part}
            </span>
          );
        }
        if (
          /^(resource|module|variable|output|provider|terraform|locals|data|ingress|egress|route|settings|sku|version|filter|block_device_mappings|metadata_options|default_action|redirect|health_check|instance_refresh|launch_template)$/.test(
            part
          )
        ) {
          return (
            <span key={i} className="text-[#FB923C] font-medium">
              {part}
            </span>
          );
        }
        return (
          <span key={i} className="text-[#D8DEE9]">
            {part}
          </span>
        );
      })}
    </span>
  );
}

export function HclCodeEditor({
  file,
  openFindings,
  onChangeContent,
  onRevertFile,
  onOpenSecurityTab,
}: HclCodeEditorProps) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);

  const isModified = file.content !== file.originalContent;
  const lines = file.content.split('\n');
  const fileFindings = openFindings.filter((f) => f.filePath === file.path);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0D1017]">
      {/* Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#232938] bg-[#11141C]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-xs text-white font-medium truncate">{file.path}</span>
          <span aria-hidden="true" className="text-[#3E475C]">
            ·
          </span>
          <span className="text-xs text-[#8B93A7] truncate hidden sm:inline">{file.description}</span>
          {isModified && (
            <span className="font-mono text-[11px] text-[#F59E0B] font-medium shrink-0">Modified</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              editing
                ? 'bg-[#F97316] text-white'
                : 'bg-[#171B26] text-[#C5CCD9] hover:text-white border border-[#232938]'
            }`}
          >
            {editing ? <Eye className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
            {editing ? 'Highlight View' : 'Edit HCL'}
          </button>

          {isModified && (
            <button
              type="button"
              onClick={() => onRevertFile(file.path)}
              className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#171B26] text-[#F59E0B] hover:bg-[#232938] border border-[#232938] cursor-pointer whitespace-nowrap"
              title="Revert file to baseline"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Revert
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#171B26] text-[#C5CCD9] hover:text-white border border-[#232938] cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            aria-label={`Download ${file.name}`}
            className="p-1.5 rounded-md bg-[#171B26] text-[#C5CCD9] hover:text-white border border-[#232938] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Code Viewport */}
      <div className="flex-1 overflow-auto min-h-0 font-mono text-[12.5px] leading-6">
        {editing ? (
          <textarea
            aria-label={`Edit ${file.path}`}
            value={file.content}
            onChange={(e) => onChangeContent(file.path, e.target.value)}
            spellCheck={false}
            className="w-full h-full min-h-[340px] p-4 bg-[#0D1017] text-[#E6E9F0] font-mono text-[12.5px] leading-6 resize-none focus:outline-none"
          />
        ) : (
          <div className="py-3 min-w-max">
            {lines.map((line, idx) => (
              <div key={idx} className="flex hover:bg-[#141926]/80 px-4">
                <span className="w-10 pr-4 text-right text-[#4B5568] select-none tabular-nums shrink-0">
                  {idx + 1}
                </span>
                <pre className="m-0 font-mono whitespace-pre">{highlightHclLine(line, idx)}</pre>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Static Reviewer Footer Bar (Reference Match: Attachment 1) */}
      <div className="px-4 py-2.5 border-t border-[#232938] bg-[#11141C] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {fileFindings.length === 0 ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
              <span className="text-[#CBD5E1] font-medium">Static Reviewer</span>
              <span aria-hidden="true" className="text-[#3E475C]">
                ·
              </span>
              <span className="text-[#8B93A7] truncate">
                All browser-side checks passed in {file.name} (CLI validation queued for CI).
              </span>
            </>
          ) : (
            <>
              <ShieldAlert className="w-4 h-4 text-[#F87171] shrink-0" />
              <span className="text-white font-medium">Static Reviewer</span>
              <span aria-hidden="true" className="text-[#3E475C]">
                ·
              </span>
              <span className="text-[#FCA5A5] truncate">
                {fileFindings.length} open finding(s) in {file.name}: {fileFindings[0].ruleId}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSecurityTab}
          className="text-xs font-medium text-[#F97316] hover:text-[#FB923C] transition-colors cursor-pointer whitespace-nowrap"
        >
          {fileFindings.length > 0 ? 'Inspect & Patch →' : 'View All Checks →'}
        </button>
      </div>
    </div>
  );
}
