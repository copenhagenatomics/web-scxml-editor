"use client";

import React, { useCallback, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Circle,
  Folder,
  FolderOpen,
  Home,
  Layers,
} from "lucide-react";
import { SCXMLParser } from "@/lib/parsers/scxml-parser";
import { buildStateTree, collectFolderIds, type StateTreeNode } from "@/lib/utils/state-tree";
import { Badge } from "@/components/ui/primitives";

interface StateTreeViewProps {
  scxmlContent: string;
}

type TreeResult =
  | { ok: true; machineName: string; nodes: StateTreeNode[]; stateCount: number }
  | { ok: false };

function countNodes(nodes: StateTreeNode[]): number {
  return nodes.reduce((sum, n) => sum + 1 + countNodes(n.children), 0);
}

/**
 * Read-only, file-explorer-style view of the state hierarchy: compound and
 * parallel states are folders, leaf and final states are entries. Clicking a
 * state does nothing for now; only the chevrons expand and collapse folders.
 */
export function StateTreeView({ scxmlContent }: StateTreeViewProps) {
  const parser = useMemo(() => new SCXMLParser(), []);

  const tree = useMemo<TreeResult>(() => {
    const result = parser.parse(scxmlContent);
    if (!result.success || !result.data || typeof result.data.scxml !== "object") {
      return { ok: false };
    }
    const nodes = buildStateTree(result.data);
    const name = result.data.scxml["@_name"];
    return {
      ok: true,
      machineName: typeof name === "string" && name.trim() ? name : "Root",
      nodes,
      stateCount: countNodes(nodes),
    };
  }, [parser, scxmlContent]);

  // Everything starts expanded; ids survive edits, so a folder the user
  // collapsed stays collapsed while they keep working.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => setCollapsed(new Set()), []);
  const collapseAll = useCallback(() => {
    if (tree.ok) setCollapsed(new Set(collectFolderIds(tree.nodes)));
  }, [tree]);

  return (
    <div className='h-full flex flex-col bg-base'>
      <div className='flex items-center gap-2 px-4 py-2 border-b border-default bg-elevated'>
        <span className='text-sm font-medium text-default'>State hierarchy</span>
        {tree.ok && (
          <span className='text-xs text-dimmed tabular-nums'>
            {tree.stateCount} {tree.stateCount === 1 ? "state" : "states"}
          </span>
        )}
        <div className='flex-1' />
        {tree.ok && tree.nodes.length > 0 && (
          <>
            <button
              onClick={expandAll}
              title='Expand all'
              className='p-1.5 rounded-md text-muted hover:bg-muted hover:text-default transition-colors'
            >
              <ChevronsUpDown className='h-4 w-4' />
            </button>
            <button
              onClick={collapseAll}
              title='Collapse all'
              className='p-1.5 rounded-md text-muted hover:bg-muted hover:text-default transition-colors'
            >
              <ChevronsDownUp className='h-4 w-4' />
            </button>
          </>
        )}
      </div>

      <div className='flex-1 overflow-auto p-3'>
        {!tree.ok ? (
          <p className='px-2 py-1 text-sm text-muted'>
            The SCXML can&apos;t be read, so the tree can&apos;t be shown. Fix the errors in the Code
            Editor first.
          </p>
        ) : (
          <div role='tree' aria-label='State hierarchy' className='text-sm select-none'>
            <div className='flex items-center gap-1.5 px-2 py-1 text-default font-medium'>
              <Home className='h-4 w-4 text-muted shrink-0' />
              <span className='truncate'>{tree.machineName}</span>
            </div>
            {tree.nodes.length === 0 ? (
              <p className='pl-8 py-1 text-muted'>No states yet.</p>
            ) : (
              <TreeLevel nodes={tree.nodes} level={1} collapsed={collapsed} onToggle={toggle} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface TreeLevelProps {
  nodes: StateTreeNode[];
  level: number;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
}

function TreeLevel({ nodes, level, collapsed, onToggle }: TreeLevelProps) {
  return (
    <ul role='group' className='ml-[15px] border-l border-default'>
      {nodes.map((node) => (
        <TreeRow key={node.id} node={node} level={level} collapsed={collapsed} onToggle={onToggle} />
      ))}
    </ul>
  );
}

function TreeRow({
  node,
  level,
  collapsed,
  onToggle,
}: {
  node: StateTreeNode;
  level: number;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
}) {
  const isFolder = node.children.length > 0;
  const isOpen = isFolder && !collapsed.has(node.id);

  return (
    <li
      role='treeitem'
      aria-level={level}
      aria-expanded={isFolder ? isOpen : undefined}
      aria-selected={false}
    >
      <div className='flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-md hover:bg-muted'>
        {isFolder ? (
          <button
            onClick={() => onToggle(node.id)}
            title={isOpen ? `Collapse ${node.id}` : `Expand ${node.id}`}
            className='p-0.5 rounded text-dimmed hover:text-default transition-colors'
          >
            {isOpen ? <ChevronDown className='h-3.5 w-3.5' /> : <ChevronRight className='h-3.5 w-3.5' />}
          </button>
        ) : (
          <span className='w-[18px] shrink-0' />
        )}
        <NodeIcon node={node} isOpen={isOpen} />
        <span className='truncate text-default' title={node.id}>
          {node.id}
        </span>
        {node.isInitial && <Badge status='success'>Initial</Badge>}
      </div>
      {isOpen && (
        <TreeLevel nodes={node.children} level={level + 1} collapsed={collapsed} onToggle={onToggle} />
      )}
    </li>
  );
}

function NodeIcon({ node, isOpen }: { node: StateTreeNode; isOpen: boolean }) {
  if (node.kind === "parallel") {
    return (
      <span title='Parallel state' className='shrink-0 text-muted'>
        <Layers className='h-4 w-4' />
      </span>
    );
  }
  if (node.kind === "final") {
    return (
      <span title='Final state' className='shrink-0 w-4 text-center text-muted leading-none'>
        ◉
      </span>
    );
  }
  if (node.children.length > 0) {
    const Icon = isOpen ? FolderOpen : Folder;
    return (
      <span title='Compound state' className='shrink-0 text-muted'>
        <Icon className='h-4 w-4' />
      </span>
    );
  }
  return (
    <span title='State' className='shrink-0 text-dimmed'>
      <Circle className='h-3 w-3 mx-0.5' />
    </span>
  );
}
