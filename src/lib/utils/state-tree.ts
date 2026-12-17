import type { SCXMLDocument } from '@/types/scxml';
import { getDisplayChildEntries, type ContainerKind } from './parallel-structure';
import { isMarkedInitial } from './initial-group-utils';

/** One row of the read-only state hierarchy tree (the "Tree" view). */
export interface StateTreeNode {
  id: string;
  kind: 'state' | 'parallel' | 'final';
  isInitial: boolean;
  children: StateTreeNode[];
}

/**
 * The state hierarchy as the diagram shows it: at each level, exactly the
 * children the diagram draws when you navigate into that state
 * (getDisplayChildEntries). That keeps the tree's folders matching the
 * diagram's levels and breadcrumb, and hides the same editor-inserted
 * wrappers the diagram hides (`__root_parallel`, `{id}__parallel`, and the
 * `{id}_region` regions drawn as columns). `isInitial` uses the same rule as
 * the diagram's Initial badge and the State Actions Initial toggle.
 *
 * Within each level, Initial states are listed first; everything else keeps
 * document order.
 *
 * History states, transitions and executable content are left out.
 */
export function buildStateTree(scxmlDoc: SCXMLDocument): StateTreeNode[] {
  if (!scxmlDoc.scxml || typeof scxmlDoc.scxml !== 'object') return [];

  const build = (container: unknown, kind: ContainerKind): StateTreeNode[] =>
    getDisplayChildEntries(container, kind)
      .filter((entry) => typeof entry.el?.['@_id'] === 'string' && entry.el['@_id'] !== '')
      .map((entry) => {
        const id: string = entry.el['@_id'];
        return {
          id,
          kind: entry.tag,
          isInitial: entry.tag !== 'final' && isMarkedInitial(scxmlDoc, id),
          children: entry.tag === 'final' ? [] : build(entry.el, entry.tag),
        };
      })
      // Initial state(s) first in each folder; sort is stable, so the rest
      // (and several Initial states among themselves) keep document order.
      .sort((a, b) => Number(b.isInitial) - Number(a.isInitial));

  return build(scxmlDoc.scxml, 'root');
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
