import { describe, expect, it } from 'vitest';
import { computeParallelGroupWrapperNodes } from '@/lib/converters/converter-modules/layout-positioning';
import type { ParallelGroupInfo } from '@/lib/utils/parallel-group-normalization';
import type { HierarchicalNode } from '@/types/hierarchical-node';
import { lockNodeDragForViewer } from './viewer-node-lock';

function stateNode(id: string, x: number): HierarchicalNode {
  return {
    id,
    type: 'scxmlState',
    position: { x, y: 0 },
    data: { label: id, stateType: 'simple', width: 100, height: 60 } as any,
    depth: 0,
  } as unknown as HierarchicalNode;
}

function parallelWrapper(): HierarchicalNode {
  const groups: ParallelGroupInfo[] = [
    { containerId: null, parallelId: 'P', regions: [{ memberIds: ['A'] }, { memberIds: ['B'] }] },
  ];
  const [wrapper] = computeParallelGroupWrapperNodes([stateNode('A', 0), stateNode('B', 300)], groups);
  return wrapper;
}

describe('lockNodeDragForViewer', () => {
  it('locks the parallel-group wrapper, whose own draggable: true would override nodesDraggable={false}', () => {
    const wrapper = parallelWrapper();
    // The reason this helper exists: the wrapper is built draggable.
    expect((wrapper as { draggable?: boolean }).draggable).toBe(true);

    expect(lockNodeDragForViewer(wrapper, true).draggable).toBe(false);
  });

  it('sets draggable: false explicitly on nodes that leave it unset', () => {
    const node = stateNode('A', 0);
    expect(lockNodeDragForViewer(node, true).draggable).toBe(false);
  });

  it('does not mutate the node it is given', () => {
    const wrapper = parallelWrapper();
    lockNodeDragForViewer(wrapper, true);
    expect((wrapper as { draggable?: boolean }).draggable).toBe(true);
  });

  it('returns the same node in the editor, so the wrapper stays draggable there', () => {
    const wrapper = parallelWrapper();
    const result = lockNodeDragForViewer(wrapper, false);
    expect(result).toBe(wrapper);
    expect((result as { draggable?: boolean }).draggable).toBe(true);
  });
});
