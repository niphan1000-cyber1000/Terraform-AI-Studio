import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  GitPullRequest,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { CloudProvider, EnvironmentPreset, ProjectMeta, SecurityFinding, TfFile } from '../types/terraform';
import { CLOUD_LABELS } from '../data/templates';

interface LeftExplorerPaneProps {
  meta: ProjectMeta;
  files: TfFile[];
  selectedFilePath: string;
  findings: SecurityFinding[];
  totalResources: number;
  modifiedCount: number;
  onSelectFile: (path: string) => void;
  onChangeCloud: (cloud: CloudProvider) => void;
  onChangeEnvironment: (env: EnvironmentPreset) => void;
  onOpenNewProject: () => void;
  onDownloadZip: () => void;
  onOpenPrModal: () => void;
  onRescan: () => void;
}

export function LeftExplorerPane({
  meta,
  files,
  selectedFilePath,
  findings,
  totalResources,
  modifiedCount,
  onSelectFile,
  onChangeCloud,
  onChangeEnvironment,
  onOpenNewProject,
  onDownloadZip,
  onOpenPrModal,
  onRescan,
}: LeftExplorerPaneProps) {
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    root: true,
    modules: true,
    'modules/vpc': true,
    'modules/networking': false,
    'modules/security': true,
    'modules/alb': false,
    'modules/compute': false,
    'modules/database': true,
    diagrams: true,
  });

  const openFindingsByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of findings) {
      if (!f.resolved) {
        map.set(f.filePath, (map.get(f.filePath) ?? 0) + 1);
      }
    }
    return map;
  }, [findings]);

  const totalOpenFindings = useMemo(() => findings.filter((f) => !f.resolved).length, [findings]);

  const rootFiles = useMemo(() => files.filter((f) => !f.folder), [files]);
  const moduleGroups = useMemo(() => {
    const groups = new Map<string, TfFile[]>();
    for (const f of files) {
      if (f.folder.startsWith('modules/')) {
        const list = groups.get(f.folder) ?? [];
        list.push(f);
        groups.set(f.folder, list);
      }
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [files]);
  const diagramFiles = useMemo(() => files.filter((f) => f.folder === 'diagrams'), [files]);

  const toggleFolder = (key: string) => {
    setExpandedFolders((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderFileRow = (file: TfFile, indentClass: string) => {
    const isActive = file.path === selectedFilePath;
    const isModified = file.content !== file.originalContent;
    const findingCount = openFindingsByPath.get(file.path) ?? 0;

    return (
      <button
        key={file.path}
        type="button"
        onClick={() => onSelectFile(file.path)}
        className={`w-full flex items-center justify-between gap-2 ${indentClass} pr-2.5 py-1.5 text-left text-xs rounded-md transition-colors cursor-pointer ${
          isActive
            ? 'bg-[#1C2230] text-white font-medium'
            : 'text-[#A0A8B8] hover:bg-[#161B26] hover:text-[#E6E9F0]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {file.language === 'markdown' ? (
            <FileText className="w-3.5 h-3.5 shrink-0 text-[#64748B]" />
          ) : (
            <FileCode2
              className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#F97316]' : 'text-[#5C7CFA]'}`}
            />
          )}
          <span className="truncate font-mono text-[11.5px]">{file.name}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
          {isModified && <span className="text-[#F59E0B]" title="Modified">M</span>}
          {findingCount > 0 && (
            <span className="text-[#F87171] font-semibold" title={`${findingCount} open policy finding(s)`}>
              !{findingCount}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <aside
      aria-label="Project Explorer and Cloud Selector"
      className="flex flex-col h-full bg-[#11141C] border-r border-[#232938] min-h-0 select-none"
    >
      {/* Top Primary Action */}
      <div className="p-3 border-b border-[#232938] space-y-3">
        <button
          type="button"
          onClick={onOpenNewProject}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#F97316] hover:bg-[#EA580C] active:bg-[#C2410C] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" />
          New Project
        </button>

        {/* Cloud Provider Switcher */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Cloud Provider</span>
            <span className="font-mono text-[#64748B]">{meta.region}</span>
          </div>
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0D12] rounded-lg border border-[#232938]" role="group" aria-label="Cloud provider">
            {(['aws', 'azure', 'gcp'] as CloudProvider[]).map((provider) => {
              const active = meta.cloud === provider;
              return (
                <button
                  key={provider}
                  type="button"
                  onClick={() => onChangeCloud(provider)}
                  aria-pressed={active}
                  className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#1D2433] text-white border border-[#323C52]'
                      : 'text-[#8B93A7] hover:text-white border border-transparent'
                  }`}
                >
                  {CLOUD_LABELS[provider]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Environment Preset */}
        <div className="space-y-1.5">
          <label htmlFor="env-preset-select" className="block text-[11px] text-[#8B93A7]">
            Environment Preset
          </label>
          <select
            id="env-preset-select"
            value={meta.environment}
            onChange={(e) => onChangeEnvironment(e.target.value as EnvironmentPreset)}
            className="w-full bg-[#0B0D12] border border-[#232938] text-[#E6E9F0] text-xs rounded-lg px-2.5 py-2 focus:outline-none focus:border-[#F97316] transition-colors cursor-pointer"
          >
            <option value="dev">dev — Cost optimized (Single-AZ)</option>
            <option value="staging">staging — Pre-production mirror</option>
            <option value="production">production — Multi-AZ enterprise</option>
          </select>
        </div>
      </div>

      {/* Repository File Tree */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-1 min-h-0">
        <div className="px-2 pb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-medium text-[#8B93A7] truncate">{meta.name}</span>
          <span className="font-mono text-[10px] text-[#64748B] tabular-nums">{files.length} files</span>
        </div>

        {/* Root files */}
        <button
          type="button"
          onClick={() => toggleFolder('root')}
          aria-expanded={expandedFolders.root}
          className="w-full flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-[#C5CCD9] hover:text-white rounded-md hover:bg-[#161B26] cursor-pointer"
        >
          {expandedFolders.root ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
          )}
          {expandedFolders.root ? (
            <FolderOpen className="w-3.5 h-3.5 text-[#F97316]" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-[#F97316]" />
          )}
          <span>Root Configuration</span>
        </button>
        {expandedFolders.root && <div className="space-y-0.5">{rootFiles.map((f) => renderFileRow(f, 'pl-7'))}</div>}

        {/* Modules directory */}
        <button
          type="button"
          onClick={() => toggleFolder('modules')}
          aria-expanded={expandedFolders.modules}
          className="w-full flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-[#C5CCD9] hover:text-white rounded-md hover:bg-[#161B26] cursor-pointer mt-1"
        >
          {expandedFolders.modules ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
          )}
          {expandedFolders.modules ? (
            <FolderOpen className="w-3.5 h-3.5 text-[#60A5FA]" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-[#60A5FA]" />
          )}
          <span>modules</span>
        </button>

        {expandedFolders.modules && (
          <div className="space-y-0.5">
            {moduleGroups.map(([folder, groupFiles]) => {
              const isOpen = expandedFolders[folder] ?? false;
              const shortName = folder.replace('modules/', '');
              const hasFinding = groupFiles.some((gf) => (openFindingsByPath.get(gf.path) ?? 0) > 0);
              return (
                <div key={folder}>
                  <button
                    type="button"
                    onClick={() => toggleFolder(folder)}
                    aria-expanded={isOpen}
                    className="w-full flex items-center justify-between gap-1.5 pl-5 pr-2.5 py-1.5 text-xs text-[#B0B7C6] hover:text-white rounded-md hover:bg-[#161B26] cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-3 h-3 text-[#64748B]" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-[#64748B]" />
                      )}
                      <Folder className="w-3.5 h-3.5 text-[#64748B]" />
                      <span className="font-mono text-[11.5px] truncate">{shortName}</span>
                    </span>
                    {hasFinding && <ShieldAlert className="w-3 h-3 text-[#F87171] shrink-0" />}
                  </button>
                  {isOpen && <div className="space-y-0.5">{groupFiles.map((gf) => renderFileRow(gf, 'pl-11'))}</div>}
                </div>
              );
            })}
          </div>
        )}

        {/* Diagrams directory */}
        {diagramFiles.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => toggleFolder('diagrams')}
              aria-expanded={expandedFolders.diagrams}
              className="w-full flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-[#C5CCD9] hover:text-white rounded-md hover:bg-[#161B26] cursor-pointer"
            >
              {expandedFolders.diagrams ? (
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
              )}
              <Folder className="w-3.5 h-3.5 text-[#10B981]" />
              <span>diagrams</span>
            </button>
            {expandedFolders.diagrams && (
              <div className="space-y-0.5">{diagramFiles.map((df) => renderFileRow(df, 'pl-7'))}</div>
            )}
          </div>
        )}
      </div>

      {/* Export Controls */}
      <div className="px-3 py-2.5 border-t border-[#232938] grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onDownloadZip}
          className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-[#171B26] hover:bg-[#202635] border border-[#232938] text-[#E6E9F0] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          ZIP
        </button>
        <button
          type="button"
          onClick={onOpenPrModal}
          className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-[#171B26] hover:bg-[#202635] border border-[#232938] text-[#E6E9F0] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
        >
          <GitPullRequest className="w-3.5 h-3.5 shrink-0 text-[#F97316]" />
          PR Payload
        </button>
      </div>

      {/* Bottom Total Resources Card (Reference Match: Attachment 1) */}
      <div className="p-3 pt-0">
        <div className="rounded-xl bg-[#161A25] border border-[#232938] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#9BA3B4]">Total Resources</span>
            <button
              type="button"
              onClick={onRescan}
              aria-label="Re-run static resource scan"
              title="Re-run static scan"
              className="text-[#8B93A7] hover:text-white transition-colors cursor-pointer p-1 rounded"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold tracking-tight text-white font-mono tabular-nums">
              {totalResources}
            </span>
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
              <span className="text-[#10B981]">+{files.length}f</span>
              <span className="text-[#F59E0B]">~{modifiedCount}</span>
              <span className={totalOpenFindings > 0 ? 'text-[#F87171]' : 'text-[#10B981]'}>
                !{totalOpenFindings}
              </span>
            </div>
          </div>
          <div className="mt-2 pt-2 border-t border-[#232938] flex items-center justify-between text-[10.5px] text-[#6E778C]">
            <span>{meta.compliance}</span>
            <span>{meta.haTier}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
