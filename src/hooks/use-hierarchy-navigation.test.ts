import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import type { Node } from 'reactflow';
import { useHierarchyNavigation } from './use-hierarchy-navigation';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { useEditorStore } from '@/stores/editor-store';

const node = (id: string, parentId?: string): Node => ({
  id,
  parentId,
  type: 'scxmlState',
  position: { x: 0, y: 0 },
  data: { label: id },
});

// Root level: Parent (has a child) and Leaf (none).
const allNodes = [node('Parent'), node('Child', 'Parent'), node('Leaf')];

function rootNodes() {
  const { result } = renderHook(() => useHierarchyNavigation({ allNodes, allEdges: [] }));
  return result.current.filteredNodes;
}

const byId = (nodes: Node[], id: string) => nodes.find((n) => n.id === id)!;

describe('useHierarchyNavigation — onNavigateInto', () => {
  beforeEach(() => {
    useEditorStore.getState().reset();
  });

  afterEach(() => {
    // Unmount before resetting the store the hook subscribes to.
    cleanup();
    setRuntimeConfig({ readOnly: false, loadFailed: false });
    useEditorStore.getState().reset();
  });

  it('is offered for every state in the editor, childless ones included ("+ add children")', () => {
    const nodes = rootNodes();
    expect(byId(nodes, 'Parent').data.onNavigateInto).toBeTypeOf('function');
    expect(byId(nodes, 'Leaf').data.onNavigateInto).toBeTypeOf('function');
  });

  it('is offered only for states with children in the read-only viewer', () => {
    setRuntimeConfig({ readOnly: true, loadFailed: false });
    const nodes = rootNodes();
    expect(byId(nodes, 'Parent').data.onNavigateInto).toBeTypeOf('function');
    expect(byId(nodes, 'Leaf').data.onNavigateInto).toBeUndefined();
  });
});
