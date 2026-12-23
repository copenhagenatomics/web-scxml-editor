import type { SCXMLDocument } from '@/types/scxml';
import { getChildEntries, type ContainerKind } from './parallel-structure';
import { isMarkedInitial, isParallelRegion } from './initial-group-utils';

/** One row of the read-only state hierarchy tree (the "Tree" view). */
export interface StateTreeNode {
  id: string;
  kind: 'state' | 'parallel' | 'final';
  /** A region of a <parallel>: always active, so never Initial. */
  isRegion: boolean;
  isInitial: boolean;
  children: StateTreeNode[];
}

function asArray<T>(v: T | T[] | undefined): T[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

/**
 * The state hierarchy as the SCXML nests it. Unlike the diagram, which draws
 * a <parallel>'s regions as columns and shows their contents in their place
 * (getDisplayChildEntries), the tree shows each region as its own folder:
 * there are no columns in a tree, so without it you couldn't tell which state
 * is in which region.
 *
 * The one thing hidden is the editor-inserted transparent wrapper
 * (`__root_parallel` / `{id}__parallel`, see isTransparentParallel). Its
 * regions are listed directly under the state that holds it, the same way
 * getChildEntries and the Initial-state logic treat them.
 *
 * `isInitial` uses the same rule as the diagram's Initial badge and the State
 * Actions Initial toggle. Within each level, Initial states are listed first
 * and everything else keeps document order. History states, transitions and
 * executable content are left out.
 */
export function buildStateTree(scxmlDoc: SCXMLDocument): StateTreeNode[] {
  if (!scxmlDoc.scxml || typeof scxmlDoc.scxml !== 'object') return [];

  const build = (container: any, kind: ContainerKind): StateTreeNode[] => {
    const entries: { el: any; tag: StateTreeNode['kind'] }[] = [
      ...getChildEntries(container, kind),
      // A <parallel>'s direct children are its regions; <final> isn't valid there.
      ...(kind === 'parallel' ? [] : asArray<any>(container.final).map((el) => ({ el, tag: 'final' as const }))),
    ];
    return entries
      .filter((entry) => typeof entry.el?.['@_id'] === 'string' && entry.el['@_id'] !== '')
      .map((entry) => {
        const id: string = entry.el['@_id'];
        const isRegion = entry.tag !== 'final' && isParallelRegion(scxmlDoc, id);
        return {
          id,
          kind: entry.tag,
          isRegion,
          isInitial: entry.tag !== 'final' && !isRegion && isMarkedInitial(scxmlDoc, id),
          children: entry.tag === 'final' ? [] : build(entry.el, entry.tag),
        };
      })
      // Initial state(s) first in each folder; sort is stable, so the rest
      // (and several Initial states among themselves) keep document order.
      .sort((a, b) => Number(b.isInitial) - Number(a.isInitial));
  };

  return build(scxmlDoc.scxml, 'root');
}

/**
 * How many levels the Visual diagram has, counted like its breadcrumb badge:
 * the top-level view (Home) is level 1 and each state you navigate into adds
 * one. A parallel region adds no level, because the diagram draws regions as
 * columns inside the parallel's level, not as a level you navigate into.
 * 0 for no states.
 */
export function countLevels(nodes: StateTreeNode[]): number {
  return nodes.reduce(
    (max, n) => Math.max(max, (n.isRegion ? 0 : 1) + countLevels(n.children)),
    0
  );
}

/** Ids of every node in the tree that has children (the expandable "folders"). */
export function collectFolderIds(nodes: StateTreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: StateTreeNode[]) => {
    for (const node of list) {
      if (node.children.length > 0) {
        ids.push(node.id);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return ids;
}
