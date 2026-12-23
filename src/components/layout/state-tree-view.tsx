"use client";

import React, { useCallback, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderOpen,
  Home,
} from "lucide-react";
import { SCXMLParser } from "@/lib/parsers/scxml-parser";
import { buildStateTree, collectFolderIds, countLevels, type StateTreeNode } from "@/lib/utils/state-tree";
import { Badge } from "@/components/ui/primitives";
import type { FocusTarget } from "@/stores/editor-store";

interface StateTreeViewProps {
  scxmlContent: string;
  /** Double-clicking a row asks to show that state in the Visual diagram. */
  onOpenState?: (target: FocusTarget) => void;
}

type TreeResult =
  | { ok: true; machineName: string; nodes: StateTreeNode[]; stateCount: number; levelCount: number }
  | { ok: false };

function countNodes(nodes: StateTreeNode[]): number {
  return nodes.reduce((sum, n) => sum + 1 + countNodes(n.children), 0);
}

/**
 * Read-only, file-explorer-style view of the state hierarchy: compound and
 * parallel states are folders, leaf and final states are entries. Clicking
 * anywhere on a folder's row expands/collapses it; a single click on a leaf
 * does nothing. Double-clicking any row calls onOpenState for that state.
 */
export function StateTreeView({ scxmlContent, onOpenState }: StateTreeViewProps) {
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
      levelCount: countLevels(nodes),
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
            {tree.levelCount > 0 && (
              <>
                {" · "}
                {tree.levelCount} {tree.levelCount === 1 ? "level" : "levels"}
              </>
            )}
          </span>
        )}
        <div className='flex-1' />
        {tree.ok && tree.nodes.length > 0 && (
          <>
            <IconLegend />
            <div className='w-px h-4 bg-[var(--ui-border)] mx-1' aria-hidden='true' />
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

      <div className='flex-1 overflow-auto p-3 scrollbar-thin'>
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
              <TreeLevel
                nodes={tree.nodes}
                parentId={null}
                level={1}
                collapsed={collapsed}
                onToggle={toggle}
                onOpenState={onOpenState}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface TreeLevelProps {
  nodes: StateTreeNode[];
  /** The tree parent of these nodes; null at the top level. */
  parentId: string | null;
  level: number;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onOpenState?: (target: FocusTarget) => void;
}

function TreeLevel({ nodes, ...rest }: TreeLevelProps) {
  return (
    <ul role='group' className='ml-[15px] border-l border-default'>
      {nodes.map((node) => (
        <TreeRow key={node.id} node={node} {...rest} />
      ))}
    </ul>
  );
}

/**
 * What to ask the diagram for when a row is double-clicked. A region has no
 * node of its own in the diagram (it's a column inside its parallel), so it
 * falls back to opening its parallel, or the top level for the regions of a
 * hidden root parallel.
 */
export function focusTargetFor(node: StateTreeNode, parentId: string | null): FocusTarget {
  return node.isRegion
    ? { stateId: node.id, fallbackEnterStateId: parentId }
    : { stateId: node.id };
}

function TreeRow({
  node,
  parentId,
  level,
  collapsed,
  onToggle,
  onOpenState,
}: { node: StateTreeNode } & Omit<TreeLevelProps, "nodes">) {
  const isFolder = node.children.length > 0;
  const isOpen = isFolder && !collapsed.has(node.id);

  return (
    <li
      role='treeitem'
      aria-level={level}
      aria-expanded={isFolder ? isOpen : undefined}
      aria-selected={false}
    >
      {/* A folder's whole row toggles it, like a file explorer; a single click
          on a leaf does nothing. Double-clicking any row opens the state in the
          diagram. On a folder, the double-click's two clicks toggle it twice, so
          it ends as it was. */}
      <div
        className={`flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-md hover:bg-muted ${
          isFolder || onOpenState ? "cursor-pointer" : ""
        }`}
        onClick={isFolder ? () => onToggle(node.id) : undefined}
        onDoubleClick={onOpenState ? () => onOpenState(focusTargetFor(node, parentId)) : undefined}
        onKeyDown={
          isFolder
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onToggle(node.id);
                }
              }
            : undefined
        }
        tabIndex={isFolder ? 0 : undefined}
        aria-label={isFolder ? `${isOpen ? "Collapse" : "Expand"} ${node.id}` : undefined}
      >
        {isFolder ? (
          <span className='p-0.5 text-dimmed shrink-0'>
            {isOpen ? <ChevronDown className='h-3.5 w-3.5' /> : <ChevronRight className='h-3.5 w-3.5' />}
          </span>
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
        <TreeLevel
          nodes={node.children}
          parentId={node.id}
          level={level + 1}
          collapsed={collapsed}
          onToggle={onToggle}
          onOpenState={onOpenState}
        />
      )}
    </li>
  );
}

const TILE_TONE = {
  neutral: "border-default bg-muted text-muted",
  info: "border-[var(--ui-info)]/40 bg-[var(--ui-info)]/15 text-info",
  warning: "border-[var(--ui-warning)]/40 bg-[var(--ui-warning)]/15 text-warning",
  // No theme token for this one: every --ui-* status color is already taken
  // (green = Initial, blue = F, amber = P, red would read as an error).
  violet: "border-violet-500/40 bg-violet-500/15 text-violet-600 dark:text-violet-400",
} as const;

/**
 * A small lettered tile standing in for an icon (S, F, P, R). `decorative`
 * tiles (the header legend) carry no label of their own: the text beside
 * them says what they mean, and it keeps label queries pointing at tree rows.
 */
function LetterTile({
  letter,
  label,
  tone,
  decorative = false,
}: {
  letter: string;
  label: string;
  tone: keyof typeof TILE_TONE;
  decorative?: boolean;
}) {
  return (
    <span
      {...(decorative ? { "aria-hidden": true } : { title: label, "aria-label": label })}
      className={`shrink-0 inline-flex items-center justify-center w-4 h-4 rounded text-[10px] font-semibold leading-none border ${TILE_TONE[tone]}`}
    >
      {letter}
    </span>
  );
}

/** Header key: what each tree icon means. Uses the same tiles as the rows. */
function IconLegend() {
  const items: { icon: React.ReactNode; text: string }[] = [
    { icon: <Folder className='h-4 w-4 shrink-0 text-muted' aria-hidden='true' />, text: "Compound state" },
    { icon: <LetterTile letter='P' label='' tone='warning' decorative />, text: "Parallel state" },
    { icon: <LetterTile letter='R' label='' tone='violet' decorative />, text: "Region of a parallel state" },
    { icon: <LetterTile letter='S' label='' tone='neutral' decorative />, text: "State" },
    { icon: <LetterTile letter='F' label='' tone='info' decorative />, text: "Final state" },
  ];
  return (
    <ul aria-label='Icon legend' className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted'>
      {items.map(({ icon, text }) => (
        <li key={text} className='flex items-center gap-1 whitespace-nowrap'>
          {icon}
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Parallel states get an amber P tile and their regions a violet R tile,
 * both distinct from S/F and the green Initial badge. Other compound
 * states stay folders; leaf states are S (state) or F (final). Not a hollow
 * circle: that reads as a radio button.
 */
function NodeIcon({ node, isOpen }: { node: StateTreeNode; isOpen: boolean }) {
  if (node.kind === "parallel") {
    return <LetterTile letter='P' label='Parallel state' tone='warning' />;
  }
  if (node.isRegion) {
    return (
      <LetterTile
        letter='R'
        label='Parallel region (runs at the same time as its sibling regions)'
        tone='violet'
      />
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
  return node.kind === "final" ? (
    <LetterTile letter='F' label='Final state' tone='info' />
  ) : (
    <LetterTile letter='S' label='State' tone='neutral' />
  );
}
