/**
 * In the read-only viewer no diagram node may be dragged.
 *
 * React Flow's `nodesDraggable={false}` only applies to nodes that leave `draggable`
 * unset: a node's own `draggable: true` wins. The parallel-group wrapper sets exactly
 * that (computeParallelGroupWrapperNodes in layout-positioning.ts), so without this
 * override, dragging inside a parallel group would still move its member states in
 * the viewer. The page refuses the resulting change, so the diagram would then no
 * longer match the document until reload.
 *
 * Returns the node unchanged in the editor, and a copy with `draggable: false` in the
 * viewer; never mutates its argument.
 */
export function lockNodeDragForViewer<T extends { draggable?: boolean }>(node: T, readOnly: boolean): T {
  return readOnly ? { ...node, draggable: false } : node;
}
