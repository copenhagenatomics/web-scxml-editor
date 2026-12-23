import type { SCXMLDocument } from '@/types/scxml';
import { isMarkedInitial } from './initial-group-utils';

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
 * The state hierarchy as the SCXML nests it: `<state>` elements only. This
 * build has no `<parallel>` or `<final>` support, so those (and history
 * states, transitions and executable content) are left out; `kind` is always
 * 'state' and `isRegion` always false. The parallel build (main) walks them too.
 *
 * `isInitial` uses the same rule as the diagram's Initial badge and the State
 * Actions Initial toggle. Within each level, Initial states are listed first
 * and everything else keeps document order.
 */
export function buildStateTree(scxmlDoc: SCXMLDocument): StateTreeNode[] {
  if (!scxmlDoc.scxml || typeof scxmlDoc.scxml !== 'object') return [];

  const build = (container: any): StateTreeNode[] =>
    asArray<any>(container.state)
      .filter((el) => typeof el?.['@_id'] === 'string' && el['@_id'] !== '')
      .map((el) => {
        const id: string = el['@_id'];
        return {
          id,
          kind: 'state' as const,
          isRegion: false,
          isInitial: isMarkedInitial(scxmlDoc, id),
          children: build(el),
        };
      })
      // Initial state(s) first in each folder; sort is stable, so the rest
      // (and several Initial states among themselves) keep document order.
      .sort((a, b) => Number(b.isInitial) - Number(a.isInitial));

  return build(scxmlDoc.scxml);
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
