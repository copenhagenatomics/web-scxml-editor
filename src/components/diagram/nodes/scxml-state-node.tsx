// scxml-state-node
'use client';

import React, { memo, useMemo } from 'react';
import {
  Handle,
  Position,
  type NodeProps,
  useStore,
  NodeResizer,
  useReactFlow,
} from 'reactflow';
import { Trash2, ArrowDownCircle, Plus } from 'lucide-react';
import {
  computeVisualStyles,
  visualStylesToCSS,
  getAdditionalClasses,
} from '@/lib/utils/visual-style-utils';
import { isTimerGeneratedActionString } from '@/lib/utils/time-transition';
import { MAX_ANCHORS_PER_SIDE } from '@/lib/converters/converter-modules/visual-metadata';
import { useHostAPIStore } from '@/stores/host-api-store';
import { parseHandleId } from '@/lib/layout/edge-obstacle-utils';
import { isReadOnly } from '@/lib/runtime-config';
import {
  ANCHOR_IN_USE_MESSAGE,
  LAST_ANCHOR_MESSAGE,
} from '@/lib/commands/remove-anchor-point-command';

export const ANCHOR_LIMIT_MESSAGE = `This side already has the maximum of ${MAX_ANCHORS_PER_SIDE} connection points.`;

/**
 * Shows the anchor-limit warning toast, unless it's already on screen —
 * repeated shift-clicks on a full side shouldn't stack identical toasts.
 * Reads the store imperatively so state nodes don't subscribe to it.
 */
export function warnAnchorLimitReached(): void {
  warnOnce(ANCHOR_LIMIT_MESSAGE);
}

/** Shows a warning toast unless an identical one is already on screen. */
function warnOnce(message: string): void {
  const { feedbackQueue, showFeedback } = useHostAPIStore.getState();
  if (feedbackQueue.some((f) => f.message === message)) return;
  showFeedback(message, 'warning');
}

/** The connection-point handle element (if any) an event landed on. */
function handleIdFromEvent(e: React.MouseEvent): string | null {
  const el = (e.target as Element | null)?.closest?.('.react-flow__handle');
  return el?.getAttribute('data-handleid') ?? null;
}

export interface VisualStyles {
  backgroundColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderRadius?: number;
  opacity?: number;
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'double';
}

export interface SCXMLStateNodeData {
  label: string;
  stateType: 'simple' | 'compound' | 'final' | 'parallel' | 'history';
  isInitial?: boolean;
  isActive?: boolean;
  entryActions?: string[];
  exitActions?: string[];
  internalEventActions?: { event: string; location: string; expr: string; type: 'internal' | 'external' }[];
  // <final> only: compact summary of its <donedata>, e.g. "{status, code}"
  doneDataSummary?: string;
  onEntryActions?: string[];
  onExitActions?: string[];
  visualStyles?: VisualStyles;
  // Dimensions from viz:xywh
  width?: number;
  height?: number;
  // Editing capabilities
  onLabelChange?: (newLabel: string) => void;
  onStateTypeChange?: (
    newStateType: 'simple' | 'compound' | 'final' | 'parallel'
  ) => void;
  onActionsChange?: (entryActions: string[], exitActions: string[]) => void;
  onDelete?: () => void;
  isEditing?: boolean;
  // Hierarchy navigation
  hasChildren?: boolean;
  isCompound?: boolean;
  onNavigateInto?: () => void;
  // Resize capability
  onResize?: (x: number, y: number, width: number, height: number) => void;
  // Drag-to-nest: true while another node is being dragged over this one as
  // a valid reparent target.
  isDropTarget?: boolean;
  // Per-side connection-point counts (viz:anchors). A side not present here
  // has exactly one handle, at its midpoint (the original behavior).
  anchors?: Partial<Record<'top' | 'bottom' | 'left' | 'right', number>>;
  // Shift-click near a side's border adds another anchor point there.
  onAddAnchor?: (side: 'top' | 'bottom' | 'left' | 'right') => void;
  // Alt-click on a connection point removes it (index as in the handle id).
  onRemoveAnchor?: (side: 'top' | 'bottom' | 'left' | 'right', index: number) => void;
}

const HANDLE_SIDES = ['top', 'bottom', 'left', 'right'] as const;
type HandleSideName = (typeof HANDLE_SIDES)[number];

const HANDLE_SIDE_POSITION: Record<HandleSideName, Position> = {
  top: Position.Top,
  bottom: Position.Bottom,
  left: Position.Left,
  right: Position.Right,
};

// In the read-only viewer the handles stay mounted at the same size (edges attach to
// them, and React Flow measures edge endpoints from their box) but are invisible:
// the dots only invite connecting, which the viewer doesn't allow.
const getHandleClass = () => `!bg-slate-500 !border-white !w-4 !h-4 !border-2 ${
  isReadOnly() ? '!opacity-0 !pointer-events-none' : 'hover:!bg-blue-500 transition-colors'
}`;

// Border-proximity margin (px) for the shift-click "add anchor" zone —
// shared by the click handler and the hover-cursor preview so they agree on
// exactly where the gesture is available.
const EDGE_MARGIN = 14;

/** Nearest of a rect's four borders to (x, y), and the distance to it. */
function nearestBorderSide(
  width: number,
  height: number,
  x: number,
  y: number
): { side: HandleSideName; dist: number } {
  const candidates: [HandleSideName, number][] = [
    ['top', y],
    ['bottom', height - y],
    ['left', x],
    ['right', width - x],
  ];
  const [side, dist] = candidates.reduce((a, b) => (b[1] < a[1] ? b : a));
  return { side, dist };
}

// Style for a handle at fraction `frac` along `side` — frac 0.5 (a single
// handle) reproduces the original fixed-midpoint style exactly.
function handleSideStyle(side: HandleSideName, frac: number): React.CSSProperties {
  const pct = `${frac * 100}%`;
  switch (side) {
    case 'top':
      return { left: pct, top: '0', transform: 'translate(-50%, -50%)', zIndex: 10 };
    case 'bottom':
      return { left: pct, bottom: '0', transform: 'translate(-50%, 50%)', zIndex: 10 };
    case 'left':
      return { left: '0', top: pct, transform: 'translate(-50%, -50%)', zIndex: 10 };
    case 'right':
      return { right: '0', top: pct, transform: 'translate(50%, -50%)', zIndex: 10 };
  }
}

export const SCXMLStateNode = memo<NodeProps<SCXMLStateNodeData>>(
  ({ data, selected, id }) => {
    // Get edges from store to check if this node has any connections
    const edges = useStore((state) => state.edges);
    const hasConnections = useMemo(() => {
      return edges.some((edge) => edge.source === id || edge.target === id);
    }, [edges, id]);

    // Access React Flow methods to update node data during resize
    const { setNodes } = useReactFlow();

    const {
      label,
      stateType,
      isInitial = false,
      isActive = false,
      entryActions = [],
      exitActions = [],
      internalEventActions = [],
      doneDataSummary,
      visualStyles: providedVisualStyles,
      onLabelChange,
      onStateTypeChange,
      onActionsChange,
      onDelete,
      isEditing = false,
      hasChildren = false,
      isCompound = false,
      onNavigateInto,
      onResize,
      isDropTarget = false,
      anchors,
      onAddAnchor,
      onRemoveAnchor,
    } = data;

    // Final-ness comes only from the SCXML element (<final>), never the name.
    // Its look is owned by computeVisualStyles, so use it even when the
    // diagram hasn't supplied visualStyles yet.
    const isFinal = stateType === 'final';
    const visualStyles =
      providedVisualStyles ?? (isFinal ? computeVisualStyles(undefined, 'final') : undefined);

    // Shift-click near one of the node's four borders adds another anchor
    // point to that side (see the anchors feature). A margin of EDGE_MARGIN
    // px around the border is the "add" zone; anything else (including a
    // shift-click in the interior) falls through to normal click behavior.
    const handleNodeClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!e.shiftKey || !onAddAnchor) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const { side, dist } = nearestBorderSide(
        rect.width,
        rect.height,
        e.clientX - rect.left,
        e.clientY - rect.top
      );
      if (dist > EDGE_MARGIN) return;
      e.stopPropagation();
      // A side already at the cap gets a warning toast instead of an anchor.
      // Reaching the limit is expected, so it's not routed through the
      // command's failure path (which logs a console.error).
      if (!sideHasRoom(side)) {
        warnAnchorLimitReached();
        return;
      }
      onAddAnchor(side);
    };
    const sideHasRoom = (side: HandleSideName) =>
      (anchors?.[side] ?? 1) < MAX_ANCHORS_PER_SIDE;

    // Alt-click on a connection point removes it. Handled in the capture
    // phase so the handle's own ReactFlow listeners (click-to-connect, drag
    // to connect) and the node drag never see the event. A side's last
    // point, or one a transition is attached to, is refused with a toast —
    // the rendered edges are checked here (that's what the user sees,
    // including auto-assigned handles); the command re-checks saved handles.
    const altHandleTarget = (e: React.MouseEvent) =>
      e.altKey && onRemoveAnchor ? handleIdFromEvent(e) : null;
    const handleNodeMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
      if (altHandleTarget(e)) e.stopPropagation();
    };
    const handleNodeClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
      const handleId = altHandleTarget(e);
      if (!handleId || !onRemoveAnchor) return;
      e.stopPropagation();
      e.preventDefault();
      const { side, index } = parseHandleId(handleId);
      if ((anchors?.[side] ?? 1) <= 1) {
        warnOnce(LAST_ANCHOR_MESSAGE);
        return;
      }
      const inUse = edges.some(
        (edge) =>
          (edge.source === id && edge.sourceHandle === handleId) ||
          (edge.target === id && edge.targetHandle === handleId)
      );
      if (inUse) {
        warnOnce(ANCHOR_IN_USE_MESSAGE);
        return;
      }
      onRemoveAnchor(side, index);
    };

    // While Shift is held and the pointer is within the add-anchor zone,
    // switch the cursor to a crosshair so the gesture is discoverable before
    // the user commits to clicking.
    const [nearAddableBorder, setNearAddableBorder] = React.useState(false);
    const handleNodeMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onAddAnchor || !e.shiftKey) {
        if (nearAddableBorder) setNearAddableBorder(false);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const { side, dist } = nearestBorderSide(
        rect.width,
        rect.height,
        e.clientX - rect.left,
        e.clientY - rect.top
      );
      setNearAddableBorder(dist <= EDGE_MARGIN && sideHasRoom(side));
    };
    const handleNodeMouseLeave = () => {
      if (nearAddableBorder) setNearAddableBorder(false);
    };
    // A mousemove only fires on pointer movement — releasing Shift while the
    // pointer sits still near a border wouldn't otherwise clear the cursor.
    React.useEffect(() => {
      if (!nearAddableBorder) return;
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === 'Shift') setNearAddableBorder(false);
      };
      window.addEventListener('keyup', onKeyUp);
      return () => window.removeEventListener('keyup', onKeyUp);
    }, [nearAddableBorder]);

    const [editingLabel, setEditingLabel] = React.useState(false);
    const [editingActions, setEditingActions] = React.useState(false);
    const [tempLabel, setTempLabel] = React.useState(label);
    const [tempEntryActions, setTempEntryActions] = React.useState(
      entryActions.join('\n')
    );
    const [tempExitActions, setTempExitActions] = React.useState(
      exitActions.join('\n')
    );

    // Timer-generated send/cancel rows (the "after X" delay's implementation)
    // are hidden from every on-node display — they're authored/edited via the
    // Transition panel's "after X" field, not as raw onentry/onexit actions.
    const visibleEntryActions = useMemo(
      () => entryActions.filter((a) => !isTimerGeneratedActionString(a)),
      [entryActions]
    );
    const visibleExitActions = useMemo(
      () => exitActions.filter((a) => !isTimerGeneratedActionString(a)),
      [exitActions]
    );

    const hasEntryActions = visibleEntryActions.length > 0;
    const hasExitActions = visibleExitActions.length > 0;
    const hasActions = hasEntryActions || hasExitActions;

    // Respond to isEditing flag from parent (triggered by double-click on node)
    React.useEffect(() => {
      if (isEditing && onLabelChange) {
        setEditingLabel(true);
        setTempLabel(label);
      }
    }, [isEditing, onLabelChange, label]);

    const handleLabelSubmit = () => {
      if (onLabelChange && tempLabel.trim() !== label) {
        onLabelChange(tempLabel.trim());
      }
      setEditingLabel(false);
      // Reset isEditing flag in parent
      if (isEditing) {
        setNodes((nds) =>
          nds.map((node) => {
            if (node.id === id) {
              return {
                ...node,
                data: {
                  ...node.data,
                  isEditing: false,
                },
              };
            }
            return node;
          })
        );
      }
    };

    const handleLabelCancel = () => {
      setTempLabel(label);
      setEditingLabel(false);
      // Reset isEditing flag in parent
      if (isEditing) {
        setNodes((nds) =>
          nds.map((node) => {
            if (node.id === id) {
              return {
                ...node,
                data: {
                  ...node.data,
                  isEditing: false,
                },
              };
            }
            return node;
          })
        );
      }
    };

    const handleLabelKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        handleLabelSubmit();
      } else if (e.key === 'Escape') {
        handleLabelCancel();
      }
    };

    // Actions editing is now handled through the actions editor panel in visual-diagram

    const handleActionsSubmit = () => {
      if (onActionsChange) {
        const newEntryActions = tempEntryActions
          .split('\n')
          .filter((action) => action.trim());
        const newExitActions = tempExitActions
          .split('\n')
          .filter((action) => action.trim());
        onActionsChange(newEntryActions, newExitActions);
      }
      setEditingActions(false);
    };

    const handleActionsCancel = () => {
      setTempEntryActions(entryActions.join('\n'));
      setTempExitActions(exitActions.join('\n'));
      setEditingActions(false);
    };

    // Update temp values when data changes from external sources
    React.useEffect(() => {
      setTempLabel(label);
    }, [label]);

    React.useEffect(() => {
      setTempEntryActions(entryActions.join('\n'));
      setTempExitActions(exitActions.join('\n'));
    }, [entryActions, exitActions]);

    // Generate base CSS classes
    const getBaseClasses = () => {
      let baseClasses = 'overflow-hidden isolate rounded-xl';

      // Only add minimum sizes if no explicit dimensions are provided via data
      if (!data.width && !data.height) {
        // Adjust size based on state type
        switch (stateType) {
          case 'compound':
            baseClasses += ' min-w-[180px] min-h-[100px]'; // Larger for compound states
            break;
          case 'parallel':
            baseClasses += ' min-w-[160px] min-h-[90px]'; // Larger for parallel states
            break;
          case 'final':
            baseClasses += ' min-w-[120px] min-h-[60px]'; // Smaller for final states
            break;
          default:
            baseClasses += ' min-w-[140px] min-h-[80px]';
        }
      }

      return baseClasses;
    };

    // Determine state characteristics for styling
    const getStateCharacteristics = () => {
      const labelLower = label.toLowerCase();
      const actionCount = visibleEntryActions.length + visibleExitActions.length;

      // Check for state types
      if (
        isInitial ||
        labelLower.includes('idle') ||
        labelLower.includes('initial')
      ) {
        return { type: 'initial', color: '#10b981', bg: '#ecfdf5' }; // Green
      }
      if (
        labelLower.includes('error') ||
        labelLower.includes('fail') ||
        labelLower.includes('exception')
      ) {
        return { type: 'error', color: '#dc2626', bg: '#fef2f2' }; // Red
      }
      if (actionCount >= 3) {
        return { type: 'complex', color: '#f59e0b', bg: '#fffbeb' }; // Orange
      }
      if (actionCount >= 1) {
        return { type: 'operational', color: '#3b82f6', bg: '#eff6ff' }; // Blue
      }
      return { type: 'simple', color: '#3b82f6', bg: '#eff6ff' }; // Blue default
    };

    const stateChar = getStateCharacteristics();

    // Convert visual styles to CSS properties and apply dimensions from data
    const inlineStyles = {
      ...(visualStyles
        ? visualStylesToCSS(visualStyles)
        : {
            background: `linear-gradient(135deg, ${stateChar.bg} 0%, ${stateChar.bg}99 50%, ${stateChar.bg}66 100%)`,
            borderColor: stateChar.color,
            borderWidth: '2px',
          }),
      // Apply width and height from node data (set by viz:xywh). Also cap
      // with maxWidth/maxHeight: this div's overflow is forced to 'visible'
      // below (so the connection-handle dots aren't clipped in half at the
      // border), which restores flexbox's default min-width:auto growth —
      // without a hard cap, a label the width estimate underestimated can
      // grow the box past its assigned layout slot and overlap the sibling
      // next to it, instead of just truncating its own content.
      ...(data.width && { width: data.width, maxWidth: data.width }),
      ...(data.height && { height: data.height, maxHeight: data.height }),
    };

    // Get additional classes for shadows, transitions, etc.
    const additionalClasses = visualStyles
      ? getAdditionalClasses(visualStyles, isActive, selected)
      : 'shadow-lg hover:shadow-xl transition-[box-shadow,transform] duration-200 hover:scale-[1.02] hover:z-10 ring-2 ring-opacity-0 hover:ring-opacity-30 ring-blue-400';

    // Only apply the drop-target ring when the node isn't already selected:
    // the selection-driven ring classes above (either from getAdditionalClasses
    // or the default branch's ring-2/ring-blue-400) share the same Tailwind
    // ring-* custom properties, so stacking a second, differently-sized/colored
    // ring on top wouldn't cleanly "win" by JSX order — which one actually
    // renders would be decided by generated stylesheet order, not intent.
    // Gating on !selected keeps the two indicators from ever competing.
    const nodeClasses = `${getBaseClasses()} ${additionalClasses} backdrop-blur-sm border-2${
      isDropTarget && !selected ? ' ring-4 ring-blue-500 ring-opacity-70' : ''
    }`;

    // Apply border style - dashed for compound states
    if (visualStyles?.borderStyle) {
      inlineStyles.borderStyle = visualStyles.borderStyle;
    } else if (hasChildren || isCompound || stateType === 'compound') {
      // Compound states get dashed borders
      inlineStyles.borderStyle = 'dashed';
    } else {
      inlineStyles.borderStyle = 'solid';
    }

    const actionCountIndicator = (() => {
      const entryCount = visibleEntryActions.length;
      const exitCount = visibleExitActions.length;
      const reactionCount = internalEventActions.length;
      const parts: React.ReactNode[] = [];

      if (entryCount > 0) {
        parts.push(
          <span key='entry' className='text-blue-500 font-semibold text-[8px]'>
            entry:{entryCount}
          </span>
        );
      }
      if (exitCount > 0) {
        parts.push(
          <span key='exit' className='text-amber-500 font-semibold text-[8px]'>
            exit:{exitCount}
          </span>
        );
      }
      if (reactionCount > 0) {
        parts.push(
          <span key='reaction' className='text-violet-600 font-semibold text-[8px]'>
            reaction:{reactionCount}
          </span>
        );
      }

      if (parts.length === 0) return null;

      return (
        <div className='flex items-center gap-[3px] pl-[22px] mb-1'>
          {parts.map((part, i) => (
            <React.Fragment key={i}>
              {i > 0 && (
                <span className='text-slate-300 text-[8px]'>·</span>
              )}
              {part}
            </React.Fragment>
          ))}
        </div>
      );
    })();

    return (
      <>
        {/* Node Resizer - only shows when node is selected */}
        {selected && onResize && (
          <NodeResizer
            onResize={(event, params) => {
              // Update node dimensions AND position in real-time during resize
              // This ensures handles update their positions immediately
              setNodes((nds) =>
                nds.map((node) => {
                  if (node.id === id) {
                    return {
                      ...node,
                      position: {
                        x: params.x,
                        y: params.y,
                      },
                      width: params.width,
                      height: params.height,
                      style: {
                        ...node.style,
                        width: params.width,
                        height: params.height,
                      },
                      data: {
                        ...node.data,
                        width: params.width,
                        height: params.height,
                      },
                    };
                  }
                  return node;
                })
              );
            }}
            onResizeEnd={(event, params) => {
              onResize(params.x, params.y, params.width, params.height);
            }}
            minWidth={100}
            minHeight={50}
            handleClassName='!w-3 !h-3 !bg-blue-500 !border-blue-400 !z-[99999999]'
            lineClassName='!border-blue-400 !z-[99999998]'
            handleStyle={{ zIndex: 99999999 }}
            lineStyle={{ zIndex: 99999998 }}
            color='#3b82f6'
            isVisible={selected}
            shouldResize={() => selected}
          />
        )}

        <div
          className={`${nodeClasses} group`}
          style={{
            ...inlineStyles,
            position: 'relative',
            zIndex: 9999999, // Higher z-index to render above edges
            overflow: 'visible',
            cursor: nearAddableBorder ? 'crosshair' : undefined,
          }}
          onClick={handleNodeClick}
          onClickCapture={handleNodeClickCapture}
          onMouseDownCapture={handleNodeMouseDownCapture}
          onMouseMove={handleNodeMouseMove}
          onMouseLeave={handleNodeMouseLeave}
          title={
            onAddAnchor
              ? onRemoveAnchor
                ? 'Shift-click near an edge to add a connection point; Alt-click a connection point to remove it'
                : 'Shift-click near an edge to add a connection point'
              : undefined
          }
        >
          {/* Connection handles - all 4 sides support both incoming and outgoing.
              Each side renders `anchors[side] ?? 1` evenly-spaced handle pairs;
              index 0 keeps the bare side id for backward compatibility, see
              .claude/features/state-connections-handles.md. A <final> state
              gets target handles only — it can't have outgoing transitions. */}
          {HANDLE_SIDES.flatMap((side) => {
            const count = anchors?.[side] ?? 1;
            return Array.from({ length: count }, (_, i) => {
              const id = i === 0 ? side : `${side}-${i}`;
              const style = handleSideStyle(side, (i + 1) / (count + 1));
              return (
                <React.Fragment key={id}>
                  <Handle
                    type='target'
                    position={HANDLE_SIDE_POSITION[side]}
                    id={id}
                    style={style}
                    className={getHandleClass()}
                  />
                  {!isFinal && (
                    <Handle
                      type='source'
                      position={HANDLE_SIDE_POSITION[side]}
                      id={id}
                      style={style}
                      className={getHandleClass()}
                    />
                  )}
                </React.Fragment>
              );
            });
          })}

          {/* Delete button - only show if onDelete is provided and not initial state */}
          {onDelete && !isInitial && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              className='absolute top-2 right-2 p-1.5 bg-white/90 hover:bg-red-50 border border-gray-200 hover:border-red-300 rounded-lg shadow-sm transition-all duration-200 opacity-0 hover:opacity-100 group-hover:opacity-70 hover:!opacity-100 z-20 cursor-pointer'
              title='Delete state'
            >
              <Trash2 className='h-4 w-4 text-gray-600 hover:text-red-600 transition-colors' />
            </button>
          )}

          {/* Navigate into button - show for all states except <final>,
              which can't contain child states */}
          {onNavigateInto && !isFinal && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onNavigateInto();
              }}
              className='absolute bottom-2 right-2 p-2 bg-blue-500/90 hover:bg-blue-600 border border-blue-600 rounded-lg shadow-sm transition-all duration-200 opacity-0 hover:opacity-100 group-hover:opacity-70 hover:!opacity-100 z-20 cursor-pointer'
              title={
                hasChildren
                  ? 'Navigate into this state'
                  : 'Navigate into this state to add children'
              }
            >
              {hasChildren ? (
                <ArrowDownCircle className='h-5 w-5 text-white' />
              ) : (
                <Plus className='h-5 w-5 text-white' />
              )}
            </button>
          )}

          <div className={`p-4 ${data.height ? 'h-full overflow-hidden' : ''}`}>
            {/* State header with icon and name */}
            <div className='flex items-center justify-between mb-2'>
              <div className='flex items-center space-x-2 flex-1'>
                {editingLabel ? (
                  <input
                    type='text'
                    value={tempLabel}
                    onChange={(e) => setTempLabel(e.target.value)}
                    onBlur={handleLabelSubmit}
                    onKeyDown={handleLabelKeyDown}
                    className='font-bold text-gray-900 text-base bg-white border-2 border-blue-400 rounded-lg px-2 py-1 min-w-0 flex-1 shadow-sm'
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span
                    data-label-editable='true'
                    className='font-bold text-gray-800 text-lg px-2 py-1 rounded-lg'
                    title={onLabelChange ? 'Double-click node to edit state name' : undefined}
                  >
                    {label}
                  </span>
                )}
                {isFinal && (
                  <span
                    data-testid='final-state-icon'
                    className='text-slate-500 text-sm leading-none'
                    title='Final state'
                    aria-label='Final state'
                  >
                    ◉
                  </span>
                )}
              </div>
              {isInitial && (
                <div className='bg-gradient-to-r from-green-100 to-emerald-100 text-green-800 text-xs px-2.5 py-1 rounded-full font-bold shadow-sm border border-green-300'>
                  Initial
                </div>
              )}
            </div>

            {isFinal && doneDataSummary && (
              <div
                className='pl-[10px] mb-1 text-[10px] text-slate-500 truncate'
                title={`donedata: ${doneDataSummary}`}
              >
                done: {doneDataSummary}
              </div>
            )}

            {/* Action count indicators */}
            {actionCountIndicator}

            {/* Actions indicator */}
            {(hasActions || editingActions) && (
              <div className='mt-3 pt-3 border-t border-gray-200/50'>
                {editingActions ? (
                  <div className='space-y-3'>
                    <div>
                      <label className='block text-xs font-medium text-gray-700 mb-1'>
                        Entry Actions (one per line):
                      </label>
                      <textarea
                        value={tempEntryActions}
                        onChange={(e) => setTempEntryActions(e.target.value)}
                        className='w-full text-xs border border-gray-300 rounded px-2 py-1 min-h-[3rem]'
                        placeholder='log("Entering state")'
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                    <div>
                      <label className='block text-xs font-medium text-gray-700 mb-1'>
                        Exit Actions (one per line):
                      </label>
                      <textarea
                        value={tempExitActions}
                        onChange={(e) => setTempExitActions(e.target.value)}
                        className='w-full text-xs border border-gray-300 rounded px-2 py-1 min-h-[3rem]'
                        placeholder='log("Exiting state")'
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                    <div className='flex space-x-2'>
                      <button
                        onClick={handleActionsSubmit}
                        className='text-xs bg-blue-500 text-white px-2 py-1 rounded hover:bg-blue-600'
                      >
                        Save
                      </button>
                      <button
                        onClick={handleActionsCancel}
                        className='text-xs bg-gray-500 text-white px-2 py-1 rounded hover:bg-gray-600'
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className='flex flex-wrap gap-1'>
                    {/* {hasEntryActions && (
                    <span
                      className='bg-blue-100 text-blue-800 text-xs px-2 py-1 rounded-md font-medium cursor-pointer hover:bg-blue-200'
                      onDoubleClick={handleActionsDoubleClick}
                      title='Double-click to edit actions'
                    >
                      Entry ({entryActions.length})
                    </span>
                  )}
                  {hasExitActions && (
                    <span
                      className='bg-orange-100 text-orange-800 text-xs px-2 py-1 rounded-md font-medium cursor-pointer hover:bg-orange-200'
                      onDoubleClick={handleActionsDoubleClick}
                      title='Double-click to edit actions'
                    >
                      Exit ({exitActions.length})
                    </span>
                  )} */}
                    {onActionsChange && !hasActions && (
                      <span
                        className='bg-gray-100 text-gray-600 text-xs px-2 py-1 rounded-md font-medium'
                        title='Click node to add actions'
                      >
                        + Add Actions
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Special indicator for history states */}
            {label.toLowerCase().includes('history') && (
              <div className='mt-3 pt-3 border-t border-gray-200/50'>
                <span className='text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded-full font-medium'>
                  📜 History
                </span>
              </div>
            )}
          </div>
        </div>
      </>
    );
  }
);

SCXMLStateNode.displayName = 'SCXMLStateNode';
