import { useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  Cloud,
  Database,
  FileCode2,
  Globe,
  KeyRound,
  Layers,
  Moon,
  Network,
  Search,
  Server,
  Shield,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type { CloudProvider, EnvironmentPreset, HaTier, ResourceTopologyItem } from '../types/terraform';
import { buildArchitectureTopology } from '../utils/terraformEngine';

interface ArchitectureVisualizerProps {
  cloud: CloudProvider;
  environment: EnvironmentPreset;
  haTier: HaTier;
  onInspectFile: (filePath: string) => void;
  onRegenerateModule: (moduleKey: string, label: string) => void;
}

interface CustomNodeData extends Record<string, unknown> {
  item: ResourceTopologyItem;
  theme: 'dark' | 'light';
  dimmed: boolean;
  selected: boolean;
}

function getKindIcon(kind: ResourceTopologyItem['kind']) {
  switch (kind) {
    case 'internet':
      return Globe;
    case 'vpc':
      return Cloud;
    case 'subnet-public':
    case 'subnet-private':
      return Layers;
    case 'security-group':
      return Shield;
    case 'nat':
      return Network;
    case 'alb':
      return Network;
    case 'compute':
      return Server;
    case 'database':
      return Database;
    case 'iam':
      return KeyRound;
  }
}

function BoundaryGroupNode({ data }: NodeProps<Node<CustomNodeData>>) {
  const { item, theme, dimmed, selected } = data;
  const isLight = theme === 'light';
  const isVpc = item.kind === 'vpc';
  const isSg = item.kind === 'security-group';
  const isPublic = item.kind === 'subnet-public';

  const borderColor = selected
    ? '#F97316'
    : isSg
      ? '#F59E0B'
      : isPublic
        ? isLight
          ? '#0284C7'
          : '#38BDF8'
        : isVpc
          ? isLight
            ? '#64748B'
            : '#475569'
          : isLight
            ? '#6366F1'
            : '#818CF8';

  const bgColor = isLight
    ? isVpc
      ? 'rgba(241, 245, 249, 0.72)'
      : isSg
        ? 'rgba(255, 251, 235, 0.75)'
        : 'rgba(255, 255, 255, 0.7)'
    : isVpc
      ? 'rgba(17, 20, 28, 0.55)'
      : isSg
        ? 'rgba(245, 158, 11, 0.05)'
        : 'rgba(23, 27, 38, 0.45)';

  return (
    <div
      style={{
        width: item.width,
        height: item.height,
        borderColor,
        backgroundColor: bgColor,
        opacity: dimmed ? 0.35 : 1,
      }}
      className="rounded-xl border border-dashed transition-opacity px-3 pt-2 pointer-events-auto"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-[11px] font-semibold tracking-tight ${
            isLight ? 'text-slate-700' : 'text-[#CBD5E1]'
          }`}
        >
          {item.label}
        </span>
        <span
          className={`font-mono text-[10px] ${
            isLight ? 'text-slate-500' : 'text-[#8B93A7]'
          }`}
        >
          {item.cidrOrSpec}
        </span>
      </div>
    </div>
  );
}

function ResourceCardNode({ data }: NodeProps<Node<CustomNodeData>>) {
  const { item, theme, dimmed, selected } = data;
  const Icon = getKindIcon(item.kind);
  const isLight = theme === 'light';

  const iconAccent =
    item.kind === 'alb'
      ? 'text-[#F97316]'
      : item.kind === 'database'
        ? 'text-[#38BDF8]'
        : item.kind === 'compute'
          ? 'text-[#10B981]'
          : item.kind === 'iam'
            ? 'text-[#F59E0B]'
            : 'text-[#818CF8]';

  return (
    <div
      style={{ width: item.width, height: item.height, opacity: dimmed ? 0.25 : 1 }}
      className={`rounded-lg border px-3 py-2 flex items-center gap-2.5 transition-all cursor-pointer ${
        isLight
          ? selected
            ? 'bg-white border-[#F97316] shadow-md'
            : 'bg-white border-slate-300 shadow-sm hover:border-slate-500'
          : selected
            ? 'bg-[#1D2433] border-[#F97316]'
            : 'bg-[#171B26] border-[#2C3447] hover:border-[#4B5568]'
      }`}
    >
      <Handle type="target" position={Position.Top} className="!w-2 !h-2 !bg-[#64748B] !border-0" />
      <Handle type="target" position={Position.Left} id="left" className="!w-2 !h-2 !bg-[#64748B] !border-0" />

      <div
        className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
          isLight ? 'bg-slate-100' : 'bg-[#0F131D]'
        }`}
      >
        <Icon className={`w-4 h-4 ${iconAccent}`} />
      </div>

      <div className="min-w-0 flex-1">
        <div
          className={`text-[12px] font-semibold truncate leading-tight ${
            isLight ? 'text-slate-900' : 'text-white'
          }`}
        >
          {item.label}
        </div>
        <div
          className={`text-[10.5px] font-mono truncate mt-0.5 ${
            isLight ? 'text-slate-500' : 'text-[#8B93A7]'
          }`}
        >
          {item.sublabel}
        </div>
      </div>

      <Handle type="source" position={Position.Bottom} className="!w-2 !h-2 !bg-[#F97316] !border-0" />
      <Handle type="source" position={Position.Right} id="right" className="!w-2 !h-2 !bg-[#F97316] !border-0" />
    </div>
  );
}

const nodeTypes = {
  boundary: BoundaryGroupNode,
  resource: ResourceCardNode,
};

export function ArchitectureVisualizer({
  cloud,
  environment,
  haTier,
  onInspectFile,
  onRegenerateModule,
}: ArchitectureVisualizerProps) {
  const [blueprintTheme, setBlueprintTheme] = useState<'dark' | 'light'>('dark');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const topology = useMemo(
    () => buildArchitectureTopology(cloud, environment, haTier),
    [cloud, environment, haTier]
  );

  const selectedItem = useMemo(
    () => topology.items.find((i) => i.id === selectedId) ?? null,
    [topology.items, selectedId]
  );

  const nodes: Node<CustomNodeData>[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    return topology.items.map((item) => {
      const isBoundary =
        item.kind === 'vpc' ||
        item.kind === 'subnet-public' ||
        item.kind === 'subnet-private' ||
        item.kind === 'security-group';
      const matched =
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.tfResource.toLowerCase().includes(q) ||
        item.moduleKey.toLowerCase().includes(q);

      return {
        id: item.id,
        type: isBoundary ? 'boundary' : 'resource',
        position: { x: item.x, y: item.y },
        parentId: item.parentId,
        extent: item.parentId ? 'parent' : undefined,
        style: { width: item.width, height: item.height, zIndex: isBoundary ? 1 : 10 },
        data: {
          item,
          theme: blueprintTheme,
          dimmed: !matched,
          selected: item.id === selectedId,
        },
        draggable: !isBoundary,
      };
    });
  }, [topology.items, blueprintTheme, search, selectedId]);

  const edges: Edge[] = useMemo(() => {
    return topology.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      type: 'smoothstep',
      animated: true,
      style: {
        stroke: blueprintTheme === 'light' ? '#475569' : '#64748B',
        strokeWidth: 1.5,
      },
      labelStyle: {
        fill: blueprintTheme === 'light' ? '#0F172A' : '#E2E8F0',
        fontSize: 10,
        fontFamily: 'JetBrains Mono, monospace',
        fontWeight: 500,
      },
      labelBgStyle: {
        fill: blueprintTheme === 'light' ? '#FFFFFF' : '#11141C',
        fillOpacity: 0.92,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: '#F97316',
        width: 16,
        height: 16,
      },
    }));
  }, [topology.edges, blueprintTheme]);

  return (
    <div className="flex flex-col h-full min-h-0 relative">
      {/* Top Visualizer Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-[#232938] bg-[#11141C]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search resources (ALB, RDS, VPC)..."
              aria-label="Search architecture resources"
              className="pl-8 pr-3 py-1.5 text-xs bg-[#0B0D12] border border-[#232938] rounded-md text-white placeholder-[#64748B] focus:outline-none focus:border-[#F97316] w-56"
            />
          </div>
          <span className="text-xs text-[#8B93A7] hidden md:inline">
            {cloud.toUpperCase()} · {environment} · {topology.items.length} nodes
          </span>
        </div>

        <button
          type="button"
          onClick={() => setBlueprintTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#171B26] hover:bg-[#232938] text-[#CBD5E1] border border-[#232938] cursor-pointer whitespace-nowrap"
        >
          {blueprintTheme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {blueprintTheme === 'dark' ? 'Blueprint Light' : 'Blueprint Dark'}
        </button>
      </div>

      {/* Canvas + Inspector */}
      <div className="flex-1 flex min-h-0 relative">
        <div
          data-testid="architecture-canvas"
          style={{ backgroundColor: blueprintTheme === 'light' ? '#F8FAFC' : '#0B0D12' }}
          className={`flex-1 min-w-0 min-h-0 ${
            blueprintTheme === 'light' ? 'tf-flow-light' : 'tf-flow-dark'
          }`}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.08 }}
            minZoom={0.35}
            maxZoom={1.6}
            style={{ backgroundColor: blueprintTheme === 'light' ? '#F8FAFC' : '#0B0D12' }}
            onNodeClick={(_evt, node) => setSelectedId(node.id)}
          >
            <Background
              variant={BackgroundVariant.Dots}
              bgColor={blueprintTheme === 'light' ? '#F8FAFC' : '#0B0D12'}
              gap={20}
              size={1.2}
              color={blueprintTheme === 'light' ? '#CBD5E1' : '#1E2536'}
            />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        {/* Node Inspector Drawer */}
        {selectedItem && (
          <div className="w-56 shrink-0 border-l border-[#232938] bg-[#11141C] p-3 flex flex-col gap-3 overflow-y-auto hidden sm:flex">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-[#F97316] truncate">{selectedItem.tfResource}</div>
                <h3 className="text-sm font-semibold text-white mt-0.5 leading-snug">{selectedItem.label}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close resource inspector"
                className="text-[#8B93A7] hover:text-white p-1 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2 text-xs border-t border-[#232938] pt-3">
              <div>
                <div className="text-[11px] text-[#64748B]">Specification</div>
                <div className="font-mono text-[#E6E9F0] mt-0.5">{selectedItem.cidrOrSpec}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Module Source</div>
                <div className="font-mono text-[#93C5FD] mt-0.5">{selectedItem.filePath}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Security & Isolation Note</div>
                <p className="text-[#CBD5E1] mt-1 leading-relaxed">{selectedItem.securityNote}</p>
              </div>
            </div>

            <div className="mt-auto space-y-2 pt-3 border-t border-[#232938]">
              <button
                type="button"
                onClick={() => onInspectFile(selectedItem.filePath)}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#171B26] hover:bg-[#232938] border border-[#232938] text-white text-xs font-medium cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[#5C7CFA]" />
                Inspect HCL File
              </button>
              <button
                type="button"
                onClick={() => onRegenerateModule(selectedItem.moduleKey, selectedItem.label)}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#F97316]/15 hover:bg-[#F97316]/25 border border-[#F97316]/40 text-[#FB923C] text-xs font-medium cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Harden This Module
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
