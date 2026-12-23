//visual-diagram.tsx
'use client';

// ==================== IMPORTS ====================
import { useHierarchyNavigation } from '@/hooks/use-hierarchy-navigation';
import { SCXMLToXStateConverter } from '@/lib/converters/scxml-to-xstate';
import { nodeDimensionCalculator } from '@/lib/layout/node-dimension-calculator';
import { parseHandleId, type HandleSide } from '@/lib/layout/edge-obstacle-utils';
import { VisualMetadataManager } from '@/lib/metadata';
import { SCXMLParser } from '@/lib/parsers/scxml-parser';
import {
  addStateToDocument,
  addLooseStateToParallel,
  createStateElement,
  findStateById,
  removeTransitionByEdgeId,
  cloneStateSubtreeWithFreshIds,
  rewriteOrDropTransitions,
  resolveCarriedOverInitialIds,
  detachElementFromParent,
  findElementById,
  collectExistingIds,
  isDescendantOf,
  isFinalState,
  resolveFinalStateRegion,
  findParallelContext,
  getDefaultNewTransitionEvent,
  checkCanMarkFinal,
} from '@/lib/utils/scxml-manipulation-utils';
import {
  checkNewConnectionSlotConflict,
  checkTransitionEditSlotConflict,
  checkReactionsDoneStateConflict,
} from '@/lib/utils/transition-slot-rules';
import {
  buildStateParentMap,
  describeRemovedTransitions,
  fixTransitionsAfterReparent,
} from '@/lib/utils/reparent-transition-fix';
import { groupStatesIntoComposite } from '@/lib/utils/group-into-composite';
import { resolveFocusTarget, toSafeNodeId } from '@/lib/utils/resolve-focus-target';
import { computeVisualStyles } from '@/lib/utils/visual-style-utils';
import {
  ALWAYS_TRANSITION_COLOR,
  EVENT_TRANSITION_COLOR,
  getTransitionColor,
} from '@/lib/consts/transition-colors';
import { ActionType } from '@/types/history';
import type { SCXMLDocument, StateElement, TransitionElement } from '@/types/scxml';
import { useStateClipboardStore } from '@/stores/state-clipboard-store';
import { useHostAPIStore } from '@/stores/host-api-store';
import { MultiSelectToolbar } from './multi-select-toolbar';
import {
  SmartBezierEdge,
  SmartStepEdge,
  SmartStraightEdge,
} from '@tisoap/react-flow-smart-edge';
import React, { useCallback } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  ControlButton,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStore,
  useUpdateNodeInternals,
  type Connection,
  type Edge,
  type Node,
  type NodeTypes,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { v4 as uuidv4 } from 'uuid';
import { isNoteId, VISUAL_METADATA_CONSTANTS } from '@/types/visual-metadata';
import { SCXMLTransitionEdge } from './edges/scxml-transition-edge';
import { HistoryWrapperNode } from './nodes/history-wrapper-node';
import { SCXMLStateNode } from './nodes/scxml-state-node';
import { StickyNoteNode } from './nodes/sticky-note-node';
import { ParallelGroupWrapperNode } from './nodes/parallel-group-wrapper-node';
import { ParallelRegionDividerOverlay } from './parallel/parallel-region-divider-overlay';
import { computeLiveParallelDividerXs } from '@/lib/layout/parallel-group-bbox';
import { StateActionsPanel } from '@/components/ui/state-actions-panel';
import { TransitionPanel, type TransitionApplyArgs, type TransitionApplyResult } from './transition-panel';
import { TransitionViewPanel } from './transition-view-panel';
import { InitialGroupConflictBanner } from './initial-group-conflict-banner';
import { useIsDark } from '@/lib/theme/use-is-dark';
import { usePanelStore } from '@/stores/panel-store';
import { useEditorStore } from '@/stores/editor-store';
import { useDiagramExportStore } from '@/stores/diagram-export-store';
import { buildInitialChildByParent } from '@/lib/utils/hierarchy-initial-info';
import { findTimeEventToken, resolveTimeEventDisplay, isTimerGeneratedActionString, mergeHiddenActions } from '@/lib/utils/time-transition';
import {
  wouldMergeDistinctGroups,
  isMarkedInitial,
  isParallelRegion,
  wouldConflictIfMarkedInitial,
  getInitialIds,
} from '@/lib/utils/initial-group-utils';
import { wouldCrossParallelRegions } from '@/lib/utils/parallel-region-connection-validation';
import {
  introducesNestedParallel,
  wouldNestParallelIfConnected,
} from '@/lib/utils/parallel-nesting-rules';
import { hasAnyChildren } from '@/lib/utils/parallel-group-normalization';
import { expandWrapperPositionChanges } from '@/lib/layout/parallel-group-drag';
import { resolveEnhancedNodePosition } from '@/lib/utils/resolve-enhanced-node-position';
import { changedItems, syncThisChannels, thisChannelRefsIn } from '@/lib/utils/sync-this-channels';
import { parseAssignActionString } from '@/lib/utils/action-string';
import { isReadOnly } from '@/lib/runtime-config';
import { lockNodeDragForViewer } from '@/lib/utils/viewer-node-lock';

// ==================== TYPES & INTERFACES ====================
/**
 * 'layout-init' marks the diagram's automatic first layout write-back (adding
 * viz:xywh to a document that had none) — not a user edit, so the page can keep
 * it out of unsaved-changes tracking. History treats it like 'position'.
 */
export type DiagramChangeType = 'position' | 'structure' | 'property' | 'resize' | 'layout-init';

interface VisualDiagramProps {
  scxmlContent: string;
  onNodeChange?: (nodes: Node[]) => void;
  onEdgeChange?: (edges: Edge[]) => void;
  onSCXMLChange?: (scxmlContent: string, changeType?: DiagramChangeType) => void;
  isUpdatingFromHistory?: boolean;
  historyActionType?: ActionType;
}

// ==================== CONSTANTS ====================
const FINAL_STATE_SOURCE_MESSAGE = 'A final state cannot have outgoing transitions.';

// Custom node types for SCXML elements
const nodeTypes: NodeTypes = {
  scxmlState: SCXMLStateNode,
  scxmlHistory: HistoryWrapperNode,
  scxmlNote: StickyNoteNode,
  scxmlParallelGroupWrapper: ParallelGroupWrapperNode,
};

// Custom edge types for SCXML transitions
const edgeTypes = {
  scxmlTransition: SCXMLTransitionEdge,
  smart: SmartBezierEdge,
  smartStep: SmartStepEdge,
  smartStraight: SmartStraightEdge,
};

// Default demo data
const initialNodes: Node[] = [
  {
    id: 'idle',
    type: 'scxmlState',
    position: { x: 100, y: 100 },
    data: {
      label: 'idle',
      stateType: 'simple',
      isInitial: true,
      entryActions: [],
      exitActions: [],
    },
  },
  {
    id: 'active',
    type: 'scxmlState',
    position: { x: 300, y: 100 },
    data: {
      label: 'active',
      stateType: 'simple',
      isInitial: false,
      entryActions: ['log("Entering active state")'],
      exitActions: ['log("Exiting active state")'],
    },
  },
];

const initialEdges: Edge[] = [
  {
    id: 'idle-to-active',
    type: 'aligned',
    source: 'idle',
    target: 'active',
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: '#6b7280',
    },
    data: {
      event: 'start',
      condition: null,
      actions: [],
    },
  },
  {
    id: 'active-to-idle',
    type: 'aligned',
    source: 'active',
    target: 'idle',
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: '#6b7280',
    },
    data: {
      event: 'stop',
      condition: null,
      actions: [],
    },
  },
];

// ==================== MAIN COMPONENT ====================
// Read-only viewer (isReadOnly(), src/lib/runtime-config.ts): pan, zoom and drill-down
// only. Nodes and edges get no edit callbacks (the node/edge components hide each control
// whose callback is missing), clicks open view-only panels, and editing shortcuts aren't bound.
const VisualDiagramInner: React.FC<VisualDiagramProps> = ({
  scxmlContent,
  onNodeChange,
  onEdgeChange,
  onSCXMLChange,
  isUpdatingFromHistory = false,
  historyActionType,
}) => {
  // ==================== STATE MANAGEMENT ====================
  const { fitView, screenToFlowPosition, getEdges } = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  // Set right before setNodes(enhancedNodes) on a full re-parse; consumed by
  // the effect below once that `nodes` update actually commits. Deliberately
  // NOT set by ordinary drag/onNodesChange updates, which also change
  // `nodes` continuously — calling updateNodeInternals on every node on
  // every drag frame would be wasteful and janky.
  const pendingNodeInternalsUpdateRef = React.useRef(false);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  // UI State
  const [activeStates, setActiveStates] = React.useState<Set<string>>(
    new Set()
  );
  const showFeedback = useHostAPIStore((s) => s.showFeedback);
  const [selectedTransitions, setSelectedTransitions] = React.useState<
    Set<string>
  >(new Set());

  // Drag-to-nest state: the node currently being hovered over as a valid
  // reparent target, and the set of node ids being dragged together.
  const [dropTargetId, setDropTargetId] = React.useState<string | null>(null);
  const draggingNodeIdsRef = React.useRef<string[]>([]);

  // Ref to always access latest selection state in callbacks
  const selectedTransitionsRef = React.useRef(selectedTransitions);
  React.useEffect(() => {
    selectedTransitionsRef.current = selectedTransitions;
  }, [selectedTransitions]);

  // Ref to always access latest edges in callbacks
  const edgesRef = React.useRef(edges);
  React.useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  // Track edge identity during waypoint operations to re-select after reparse
  const edgeIdentityForReselection = React.useRef<{
    source: string;
    target: string;
    event?: string;
    condition?: string;
  } | null>(null);

  const [hoveredEdge, setHoveredEdge] = React.useState<{
    id: string;
    fullLabel: string;
    x: number;
    y: number;
  } | null>(null);
  const { activePanel, setActivePanel } = usePanelStore();

  const [connectionBlockedMessage, setConnectionBlockedMessage] = React.useState<string | null>(null);

  // React-flow's default wheelDelta only boosts pinch-zoom (ctrlKey wheel
  // events) on macOS, leaving pinch zoom on Windows using the tiny raw
  // deltaY the trackpad reports. We only target Windows, so drop that
  // check and boost pinch zoom the same way scroll zoom is boosted.
  const d3ZoomInstance = useStore((s) => s.d3Zoom);
  React.useEffect(() => {
    if (!d3ZoomInstance) return;
    d3ZoomInstance.wheelDelta((event: WheelEvent) => {
      const factor = event.ctrlKey ? 10 : 1;
      return (
        -event.deltaY *
        (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002) *
        factor
      );
    });
  }, [d3ZoomInstance]);

  React.useEffect(() => {
    if (!connectionBlockedMessage) return;
    const timer = setTimeout(() => setConnectionBlockedMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [connectionBlockedMessage]);

  const [selectedEdgeForEdit, setSelectedEdgeForEdit] = React.useState<{
    id: string;
    source: string;
    target: string;
    event?: string;
    cond?: string;
  } | null>(null);

  // State for editing onentry/onexit actions
  type ParsedAssignRow = { type: 'assign'; location: string; expr: string };
  type ParsedSendRow   = { type: 'send'; event: string; delayType: 'delay' | 'delayexpr'; delayValue: string };
  type ParsedCancelRow = { type: 'cancel'; sendid: string };
  type ParsedActionRow = ParsedAssignRow | ParsedSendRow | ParsedCancelRow;

  const [selectedStateForActions, setSelectedStateForActions] = React.useState<{
    id: string;
    entryActions: ParsedActionRow[];
    exitActions: ParsedActionRow[];
    // Raw send/cancel action strings backing an "after X" time transition,
    // filtered out of entryActions/exitActions above so they don't show up
    // as editable rows, paired with their original index in that array. Merged
    // back into whatever the panel applies (at their original position, via
    // mergeHiddenActions) so they're never dropped from the underlying SCXML
    // and don't jump past unrelated actions — see isTimerGeneratedActionString.
    hiddenEntryActions: Array<{ index: number; action: string }>;
    hiddenExitActions: Array<{ index: number; action: string }>;
    internalEventActions: Array<{ event: string; location: string; expr: string; type: 'internal' | 'external' }>;
    stateType: 'simple' | 'compound' | 'parallel' | 'final';
    isInitial: boolean;
    canMarkInitial: boolean;
    /** A region of a <parallel> is always active — no Initial toggle. */
    isParallelRegion: boolean;
  } | null>(null);

  // Dark mode tracking for canvas theming
  const canvasDark = useIsDark();

  // ==================== REFS ====================
  // Position update management
  const isUpdatingPositionRef = React.useRef(false);
  const previousScxmlRef = React.useRef<string>('');
  const positionUpdateTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const lastPositionUpdateRef = React.useRef<
    Map<string, { x: number; y: number }>
  >(new Map());
  const isDraggingRef = React.useRef<Set<string>>(new Set()); // Track nodes being dragged
  // Tracks currentParentId across renders so the hierarchy-navigation
  // position-preserving effect (below) can tell "the user just drilled
  // in/out of a state" apart from "content re-parsed for an unrelated
  // reason" — see that effect's comment.
  const previousParentIdForResyncRef = React.useRef<string | null | undefined>(undefined);

  // Handler refs for callbacks
  const handleNodeDeleteRef = React.useRef<((nodeId: string) => void) | null>(
    null
  );

  // Set below, once applyLatestEnhancedNodes is defined (it closes over
  // enhancedNodes/hierarchyFilteredEdges, which aren't computed until later
  // in this component). Callbacks defined earlier in the file (onConnect,
  // the drag-stop position commit) call this indirectly through the ref so
  // they always reach the CURRENT version rather than one captured at
  // mount. See its definition for why this exists: those callbacks hold
  // isUpdatingPositionRef true for a short window around their own
  // onSCXMLChange call to stop the main resync effect below from re-parsing
  // out from under an in-flight gesture — but if the async SCXML re-parse
  // this triggers happens to land inside that same window, the resync
  // effect's dependency-driven re-run finds the gate still shut, skips
  // applying the fresh result, and (being edge-triggered, not polled)
  // never gets another chance to — the canvas is left showing stale
  // positions/parallel-divider lines until an unrelated event happens to
  // change nodes/edges again (e.g. clicking empty canvas to deselect).
  // Calling this once the gate reopens closes that race.
  const applyLatestEnhancedNodesRef = React.useRef<() => void>(() => {});

  // Hover delay ref
  const hoverTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);

  // SCXML parsing and metadata
  const parserRef = React.useRef<SCXMLParser | null>(null);
  const metadataManagerRef = React.useRef<VisualMetadataManager | null>(null);
  const scxmlDocRef = React.useRef<SCXMLDocument | null>(null);
  const scxmlContentRef = React.useRef<string>('');
  // Bumped every time the parse/layout effect below (re-)starts, so a run
  // whose async ELK layout resolves after a newer run has already started
  // can recognize it's stale and drop its results instead of applying them
  // out of order (see the parseAndConvert effect's generation check).
  const parseGenerationRef = React.useRef(0);

  // Keep scxmlContent ref up to date
  React.useEffect(() => {
    scxmlContentRef.current = scxmlContent;
  }, [scxmlContent]);

  // ReactFlow state refs for isolated handler
  const nodesRef = React.useRef(nodes);
  const allNodesRef = React.useRef<Node[]>([]); // Store original nodes with parentId
  const onNodesChangeRef = React.useRef(onNodesChange);
  const handleNodePositionChangeRef = React.useRef<any>(null);

  // Keep refs up to date
  nodesRef.current = nodes;
  onNodesChangeRef.current = onNodesChange;

  // ==================== NODE CONTENT HANDLERS ====================
  const handleNodeLabelChange = React.useCallback(
    (nodeId: string, newLabel: string) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Use command pattern for unified SCXML updates
        const { RenameStateCommand } = require('@/lib/commands');
        const command = new RenameStateCommand(nodeId, newLabel);

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'property');
        } else {
          console.error('Failed to rename state:', result.error);
        }
      } catch (error) {
        console.error('Failed to sync label change:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  const handleNodeActionsChange = React.useCallback(
    (nodeId: string, entryActions: string[], exitActions: string[]) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Use command pattern for unified SCXML updates
        const { UpdateActionsCommand } = require('@/lib/commands');
        const command = new UpdateActionsCommand(
          nodeId,
          entryActions,
          exitActions
        );

        const result = command.execute(scxmlContent);

        if (result.success) {
          // Declare/re-type only the this_ channels in the rows this edit added or changed — the
          // panel sends the whole list, so untouched rows' channels must not be swept along.
          // Read through nodesRef, not `nodes`: the parse/layout effect depends on this callback,
          // so a `nodes` dependency would re-parse on every drag frame (project rule 9.10).
          const previous = nodesRef.current.find((n) => n.id === nodeId)?.data;
          const changed = [
            ...changedItems<string>(previous?.entryActions ?? [], entryActions),
            ...changedItems<string>(previous?.exitActions ?? [], exitActions),
          ];
          onSCXMLChange(syncThisChannels(result.newContent, thisChannelRefsIn(changed)), 'property');
        } else {
          console.error('Failed to update actions:', result.error);
        }
      } catch (error) {
        console.error('Failed to sync actions change:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  const handleTransitionApply = React.useCallback(
    ({ newValue, editingField, delay, cancelSendId, originalEventName, originalCancelSendId }: TransitionApplyArgs): TransitionApplyResult => {
      if (!onSCXMLChange || !scxmlContent || !selectedEdgeForEdit) return;
      try {
        // Pre-check: block if this edit would create a duplicate slot or an invalid
        // event+cond-both transition, instead of applying it. UpdateTransitionCommand
        // always clears the field NOT being edited, so the candidate is unambiguous.
        if (parserRef.current) {
          const preCheck = parserRef.current.parse(scxmlContent);
          if (preCheck.success && preCheck.data) {
            const { parseTransitionIndexFromEdgeId } = require('@/lib/converters/converter-modules');
            const transitionIndex = parseTransitionIndexFromEdgeId(selectedEdgeForEdit.id);
            const candidate: TransitionElement =
              editingField === 'cond'
                ? { '@_cond': newValue, '@_target': selectedEdgeForEdit.target }
                : editingField === 'event'
                  ? { '@_event': newValue, '@_target': selectedEdgeForEdit.target }
                  : { '@_target': selectedEdgeForEdit.target };
            const slotCheck = checkTransitionEditSlotConflict(
              preCheck.data,
              selectedEdgeForEdit.source,
              transitionIndex,
              candidate
            );
            if (slotCheck.blocked) {
              return { blocked: true, reason: slotCheck.reason };
            }
          }
        }

        let content = scxmlContent;

        // Step 1: apply transition event/cond update
        const { UpdateTransitionCommand } = require('@/lib/commands');
        const { parseTransitionIndexFromEdgeId } = require('@/lib/converters/converter-modules');
        const transitionIndex = parseTransitionIndexFromEdgeId(selectedEdgeForEdit.id);
        const transResult = new UpdateTransitionCommand(
          selectedEdgeForEdit.source,
          selectedEdgeForEdit.target,
          selectedEdgeForEdit.event,
          selectedEdgeForEdit.cond,
          newValue,
          editingField,
          transitionIndex
        ).execute(content);
        if (transResult.success) content = transResult.newContent;
        else console.error('Failed to update transition:', transResult.error);

        // Step 2: apply delay/cancel actions on the already-updated content
        // Runs in event mode (add/remove), when switching to cond (cleanup old send/cancel),
        // and when clearing to eventless (cleanup old send/cancel; a no-op when there was no delay)
        if (editingField === 'event' || editingField === 'none' || (editingField === 'cond' && originalEventName)) {
          const sourceNodeId = selectedEdgeForEdit.source;
          const sourceNode = nodes.find((n) => n.id === sourceNodeId);
          if (sourceNode) {
            const existingEntry: string[] = sourceNode.data.entryActions ?? [];
            const existingExit: string[] = sourceNode.data.exitActions ?? [];

            // Remove send for the original OR new time-event sendId, then add back if delay is
            // set. Keyed by cancelSendId/originalCancelSendId (the actual _t_ event name) rather
            // than newValue/originalEventName, since those may be a comma-merged @_event list
            // when the time event is merged with a plain event sharing target/cond/actions —
            // delay and cancelSendId are always both-set or both-null together (TransitionApplyArgs).
            const newEntry = [
              ...existingEntry.filter((a) => {
                if (cancelSendId && a.startsWith(`send|${cancelSendId}|`)) return false;
                if (originalCancelSendId && a.startsWith(`send|${originalCancelSendId}|`)) return false;
                return true;
              }),
              ...(delay && cancelSendId ? [`send|${cancelSendId}|${delay.type}|${delay.value}`] : []),
            ];

            // Remove old cancel by original sendId and by new sendId, then add back if set
            const newExit = [
              ...existingExit.filter((a) => {
                if (originalCancelSendId && a === `cancel|${originalCancelSendId}`) return false;
                if (cancelSendId && a === `cancel|${cancelSendId}`) return false;
                return true;
              }),
              ...(cancelSendId ? [`cancel|${cancelSendId}`] : []),
            ];

            const entryChanged = JSON.stringify(newEntry) !== JSON.stringify(existingEntry);
            const exitChanged = JSON.stringify(newExit) !== JSON.stringify(existingExit);
            if (entryChanged || exitChanged) {
              const { UpdateActionsCommand } = require('@/lib/commands');
              const actResult = new UpdateActionsCommand(sourceNodeId, newEntry, newExit).execute(content);
              if (actResult.success) content = actResult.newContent;
              else console.error('Failed to update actions:', actResult.error);
            }
          }
        }

        // Declare/re-type only the this_ channels the applied condition or "after X" delay
        // expression references
        const channels = thisChannelRefsIn([
          editingField === 'cond' ? newValue : undefined,
          delay?.type === 'delayexpr' ? delay.value : undefined,
        ]);
        onSCXMLChange(syncThisChannels(content, channels), 'property');
      } catch (error) {
        console.error('Failed to apply transition:', error);
      }
    },
    [scxmlContent, onSCXMLChange, selectedEdgeForEdit, nodes]
  );

  const handleNodeInternalEventsChange = React.useCallback(
    (nodeId: string, actions: Array<{ event: string; location: string; expr: string; type: 'internal' | 'external' }>) => {
      if (!onSCXMLChange || !scxmlContent) return;
      try {
        const { UpdateInternalEventsCommand } = require('@/lib/commands');
        const command = new UpdateInternalEventsCommand(nodeId, actions);
        const result = command.execute(scxmlContent);
        if (result.success) {
          // Declare/re-type only the this_ channels in the reactions this edit added or changed
          // nodesRef, not `nodes`, keeps this callback stable across drags (project rule 9.10)
          const previous = nodesRef.current.find((n) => n.id === nodeId)?.data.internalEventActions ?? [];
          const changed = changedItems(previous, actions, (a) => `${a.event}|${a.location}|${a.expr}|${a.type}`);
          const channels = thisChannelRefsIn(changed.flatMap((a) => [a.location, a.expr]));
          onSCXMLChange(syncThisChannels(result.newContent, channels), 'property');
        } else {
          console.error('Failed to update internal event reactions:', result.error);
        }
      } catch (error) {
        console.error('Failed to update internal event reactions:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  // Pre-check for the State Actions panel: a done.state.<id> reaction would be inserted
  // before the state's targeted transitions and silently shadow an existing done.state edge.
  const validateNodeInternalEvents = React.useCallback(
    (nodeId: string, actions: Array<{ event: string; type: 'internal' | 'external' }>) => {
      if (!scxmlContent || !parserRef.current) return { blocked: false };
      const parsed = parserRef.current.parse(scxmlContent);
      if (!parsed.success || !parsed.data) return { blocked: false };
      return checkReactionsDoneStateConflict(parsed.data, nodeId, actions);
    },
    [scxmlContent]
  );

  const handleToggleInitialState = React.useCallback(
    (stateId: string) => {
      if (!onSCXMLChange || !scxmlContent) return;
      try {
        const { ToggleInitialStateCommand } = require('@/lib/commands');
        const command = new ToggleInitialStateCommand(stateId);
        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'structure');
          setSelectedStateForActions((prev) => {
            if (!prev || prev.id !== stateId || !parserRef.current) return prev;
            const parseResult = parserRef.current.parse(result.newContent);
            if (!parseResult.success || !parseResult.data) return prev;
            return {
              ...prev,
              isInitial: isMarkedInitial(parseResult.data, stateId),
              canMarkInitial: !wouldConflictIfMarkedInitial(parseResult.data, stateId).blocked,
            };
          });
        } else {
          console.error('Failed to toggle initial state:', result.error);
          setConnectionBlockedMessage(result.error || 'Failed to toggle Initial State.');
        }
      } catch (error) {
        console.error('Failed to toggle initial state:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  // State Actions panel "Final State" checkbox: <state> ⇄ <final>. Marking is
  // gated by checkCanMarkFinal (also used for the checkbox's disabled state);
  // unmarking is always allowed, like the Initial State checkbox.
  const handleToggleFinalState = React.useCallback(
    (stateId: string) => {
      if (!onSCXMLChange || !scxmlContent || !parserRef.current) return;
      try {
        const parseResult = parserRef.current.parse(scxmlContent);
        if (!parseResult.success || !parseResult.data) return;
        const makeFinal = !isFinalState(parseResult.data, stateId);
        if (makeFinal) {
          const check = checkCanMarkFinal(parseResult.data, stateId);
          if (!check.allowed) {
            setConnectionBlockedMessage(check.reason);
            return;
          }
        }

        const { ChangeStateTypeCommand } = require('@/lib/commands');
        const result = new ChangeStateTypeCommand(stateId, makeFinal ? 'final' : 'simple').execute(
          scxmlContent
        );
        if (result.success) {
          onSCXMLChange(result.newContent, 'structure');
          setSelectedStateForActions((prev) =>
            prev && prev.id === stateId
              ? { ...prev, stateType: makeFinal ? 'final' : 'simple', isInitial: false }
              : prev
          );
        } else {
          console.error('Failed to toggle final state:', result.error);
          setConnectionBlockedMessage(result.error || 'Failed to toggle Final State.');
        }
      } catch (error) {
        console.error('Failed to toggle final state:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  const handleNodeStateTypeChange = React.useCallback(
    (nodeId: string, newStateType: string) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Use command pattern for unified SCXML updates
        const { ChangeStateTypeCommand } = require('@/lib/commands');
        const command = new ChangeStateTypeCommand(nodeId, newStateType);

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'property');
        } else {
          console.error('Failed to change state type:', result.error);
        }
      } catch (error) {
        console.error('Failed to sync state type change:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  // ==================== NODE DELETION HANDLERS ====================
  const handleNodeDelete = React.useCallback(
    (nodeIds: string | string[]) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Use command pattern for unified SCXML updates
        const { DeleteNodeCommand, DeleteNoteCommand } = require('@/lib/commands');

        // Notes and states live in different elements; route each to its command
        const allIds = Array.isArray(nodeIds) ? nodeIds : [nodeIds];
        const noteIds = allIds.filter((id) => isNoteId(id));
        const stateIds = allIds.filter((id) => !isNoteId(id));

        let content = scxmlContent;

        if (stateIds.length > 0) {
          const result = new DeleteNodeCommand(stateIds).execute(content);
          if (!result.success) {
            console.error('Failed to delete node:', result.error);
            return;
          }
          content = result.newContent;
        }

        if (noteIds.length > 0) {
          const result = new DeleteNoteCommand(noteIds).execute(content);
          if (!result.success) {
            console.error('Failed to delete note:', result.error);
            return;
          }
          content = result.newContent;
        }

        if (content !== scxmlContent) {
          onSCXMLChange(content, 'structure');
          setActiveStates(new Set());

          if (stateIds.length > 0 && noteIds.length > 0) {
            const total = stateIds.length + noteIds.length;
            showFeedback(`${total} items deleted.`, 'info');
          } else if (noteIds.length > 0) {
            showFeedback(noteIds.length === 1 ? 'Note deleted.' : `${noteIds.length} notes deleted.`, 'info');
          } else {
            showFeedback(stateIds.length === 1 ? 'State deleted.' : `${stateIds.length} states deleted.`, 'info');
          }
        }
      } catch (error) {
        console.error('Failed to delete node:', error);
      }
    },
    [scxmlContent, onSCXMLChange, showFeedback]
  );

  // ==================== NOTE HANDLERS ====================
  const handleNoteTextChange = React.useCallback(
    (noteId: string, newText: string) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        const { UpdateNoteTextCommand } = require('@/lib/commands');
        const command = new UpdateNoteTextCommand(noteId, newText);

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'property');
        } else {
          console.error('Failed to update note text:', result.error);
        }
      } catch (error) {
        console.error('Failed to update note text:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  // ==================== POSITION UPDATE HANDLERS ====================
  const handleNodePositionChange = React.useCallback(
    (nodeId: string, x: number, y: number) => {
      const currentScxmlContent = scxmlContentRef.current;
      if (!onSCXMLChange || !currentScxmlContent) {
        console.warn('Cannot update position: SCXML content not available');
        return;
      }

      try {
        // Use command pattern for unified SCXML updates
        const {
          UpdatePositionCommand,
        } = require('@/lib/commands/update-position-command');
        const command = new UpdatePositionCommand(nodeId, x, y);

        const result = command.execute(currentScxmlContent);

        if (result.success) {
          previousScxmlRef.current = result.newContent;
          onSCXMLChange(result.newContent, 'position');
        } else {
          console.error('Failed to update position:', result.error);
          isUpdatingPositionRef.current = false;
        }
      } catch (error) {
        isUpdatingPositionRef.current = false;
        console.error('Failed to sync position change:', error);
      }
    },
    [onSCXMLChange, setEdges]
  );

  handleNodePositionChangeRef.current = handleNodePositionChange;

  // ==================== RESIZE HANDLER ====================
  const handleNodeResize = React.useCallback(
    (nodeId: string, x: number, y: number, width: number, height: number) => {
      const currentScxmlContent = scxmlContentRef.current;
      if (!onSCXMLChange || !currentScxmlContent) {
        console.warn('Cannot update dimensions: SCXML content not available');
        return;
      }
      isUpdatingPositionRef.current = true;
      // Force edge recalculation immediately
      setEdges((edges) => [...edges]);

      // Use command pattern for unified SCXML updates
      const {
        UpdatePositionAndDimensionsCommand,
      } = require('@/lib/commands/update-position-and-dimensions-command');
      const command = new UpdatePositionAndDimensionsCommand(
        nodeId,
        x,
        y,
        width,
        height
      );

      const result = command.execute(currentScxmlContent);

      if (result.success) {
        previousScxmlRef.current = result.newContent;
        onSCXMLChange(result.newContent, 'resize');

        // Ensure final edge recalculation after resize completes
        // setTimeout(() => {
        //   setNodes((node) => [...enhancedNodes]);
        //   setEdges((edges) => [...edges]);
        //   isUpdatingPositionRef.current = false;
        // }, 50);

        requestAnimationFrame(() => {
          // Force edge recalculation by triggering a re-render
          // Use functional update to ensure we're working with current state
          setNodes((node) => [...enhancedNodes]);
          setEdges((currentEdges) => [...currentEdges]);
          isUpdatingPositionRef.current = false;
        });
      } else {
        console.error('Failed to resize node:', result.error);
        isUpdatingPositionRef.current = false;
      }
    },
    [onSCXMLChange, setNodes, setEdges]
  );

  // ==================== ANCHOR POINT HANDLER ====================
  const handleAddAnchor = React.useCallback(
    (nodeId: string, side: HandleSide) => {
      const currentScxmlContent = scxmlContentRef.current;
      if (!onSCXMLChange || !currentScxmlContent) return;

      try {
        const { AddAnchorPointCommand } = require('@/lib/commands');
        const result = new AddAnchorPointCommand(nodeId, side).execute(
          currentScxmlContent
        );

        if (result.success) {
          previousScxmlRef.current = result.newContent;
          onSCXMLChange(result.newContent, 'property');
        } else {
          console.error('Failed to add anchor point:', result.error);
        }
      } catch (error) {
        console.error('Failed to add anchor point:', error);
      }
    },
    [onSCXMLChange]
  );

  const handleRemoveAnchor = React.useCallback(
    (nodeId: string, side: HandleSide, index: number) => {
      const currentScxmlContent = scxmlContentRef.current;
      if (!onSCXMLChange || !currentScxmlContent) return;

      try {
        const { RemoveAnchorPointCommand } = require('@/lib/commands');
        const result = new RemoveAnchorPointCommand(nodeId, side, index).execute(
          currentScxmlContent
        );

        if (result.success) {
          previousScxmlRef.current = result.newContent;
          onSCXMLChange(result.newContent, 'property');
        } else {
          // Expected refusals (point still in use by a transition that isn't
          // drawn at this level, last point on the side) — tell the user
          // rather than console.error, which the dev overlay shows as a crash.
          showFeedback(result.error || 'Could not remove the connection point.', 'warning');
        }
      } catch (error) {
        console.error('Failed to remove anchor point:', error);
      }
    },
    [onSCXMLChange, showFeedback]
  );

  // ==================== EDGE HANDLERS ====================
  const handleTransitionLabelChange = React.useCallback(
    (
      source: string,
      target: string,
      originalEvent: string | undefined,
      originalCond: string | undefined,
      newLabel: string,
      editingField: 'event' | 'cond' = 'event',
      edgeId?: string
    ) => {
      if (!onSCXMLChange || !scxmlContent) {
        return;
      }

      try {
        // Extract transition index from edge ID for deterministic lookup
        let transitionIndex: number | undefined;
        if (edgeId) {
          const {
            parseTransitionIndexFromEdgeId,
          } = require('@/lib/converters/converter-modules');
          transitionIndex = parseTransitionIndexFromEdgeId(edgeId);
        }

        // Use command pattern for unified SCXML updates
        const { UpdateTransitionCommand } = require('@/lib/commands');
        const command = new UpdateTransitionCommand(
          source,
          target,
          originalEvent,
          originalCond,
          newLabel,
          editingField,
          transitionIndex
        );

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'property');
        } else {
          console.error('Failed to update transition:', result.error);
        }
      } catch (error) {
        console.error('Failed to update transition label:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  const handleEdgeMouseEnter = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      if (edge.data?.fullLabel) {
        // Clear any existing timeout
        if (hoverTimeoutRef.current) {
          clearTimeout(hoverTimeoutRef.current);
        }

        // Set a delay of 500ms before showing the hover tooltip
        hoverTimeoutRef.current = setTimeout(() => {
          setHoveredEdge({
            id: edge.id,
            fullLabel: edge.data.fullLabel,
            x: event.clientX,
            y: event.clientY,
          });
        }, 500);
      }
    },
    []
  );

  const handleEdgeMouseLeave = useCallback(() => {
    // Clear the timeout if mouse leaves before the delay expires
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    setHoveredEdge(null);
  }, []);

  const handleEdgesChange = useCallback(
    (changes: any[]) => {
      // Filter out selection changes - they don't affect SCXML structure
      const structuralChanges = changes.filter(
        (change) => change.type !== 'select'
      );

      // Only pass structural changes to ReactFlow
      if (structuralChanges.length > 0) {
        onEdgesChange(structuralChanges);
      }

      const deleteChanges = structuralChanges.filter(
        (change) => change.type === 'remove'
      );

      if (deleteChanges.length > 0 && parserRef.current && onSCXMLChange) {
        try {
          const parseResult = parserRef.current.parse(scxmlContent);
          if (parseResult.success && parseResult.data) {
            const scxmlDoc = parseResult.data;
            let anyRemoved = false;

            for (const change of deleteChanges) {
              const removed = removeTransitionByEdgeId(scxmlDoc, change.id);
              if (removed) anyRemoved = true;
            }

            if (anyRemoved) {
              // Re-extract visual metadata after deletion to ensure metadata store is in sync
              // This prevents stale index-based transition metadata from being incorrectly applied
              parserRef.current
                .getVisualMetadataManager()
                .extractAllVisualMetadata(scxmlDoc);

              let updatedSCXML = parserRef.current.serialize(scxmlDoc, true);

              // Clean up send/cancel actions on the source state for deleted _t_ time-transition edges.
              // The edge's event may be a comma-merged list (a time event merged with a plain event
              // sharing the same target/cond/actions), so the actual send/cancel key is extracted
              // from within it rather than assumed to be the whole event string.
              for (const change of deleteChanges) {
                const deletedEdge = edges.find((e) => e.id === change.id);
                if (!deletedEdge) continue;
                const eventName = findTimeEventToken(deletedEdge.data?.event);
                if (!eventName) continue;

                const sourceNode = nodes.find((n) => n.id === deletedEdge.source);
                if (!sourceNode) continue;

                const entryActions: string[] = sourceNode.data.entryActions ?? [];
                const exitActions: string[] = sourceNode.data.exitActions ?? [];
                const newEntry = entryActions.filter((a) => !a.startsWith(`send|${eventName}|`));
                const newExit = exitActions.filter((a) => a !== `cancel|${eventName}`);

                if (newEntry.length !== entryActions.length || newExit.length !== exitActions.length) {
                  const { UpdateActionsCommand } = require('@/lib/commands');
                  const result = new UpdateActionsCommand(deletedEdge.source, newEntry, newExit).execute(updatedSCXML);
                  if (result.success) updatedSCXML = result.newContent;
                }
              }

              onSCXMLChange(updatedSCXML, 'structure');
              setSelectedTransitions(new Set());
              setSelectedEdgeForEdit(null);
            }
          }
        } catch (error) {
          console.error('Failed to sync edge deletion to SCXML:', error);
        }
      }

      if (onEdgeChange) {
        onEdgeChange(edges);
      }
    },
    [onEdgesChange, onEdgeChange, edges, scxmlContent, onSCXMLChange]
  );

  const onConnect = useCallback(
    (params: Connection) => {
      // Usually eventless; `done.state.<source>` out of a compound state with
      // a <final> inside a parallel region (getDefaultNewTransitionEvent).
      let defaultEvent: string | undefined;
      if (params.source && params.target && parserRef.current && scxmlContent) {
        const preCheck = parserRef.current.parse(scxmlContent);
        if (preCheck.success && preCheck.data) {
          defaultEvent = getDefaultNewTransitionEvent(preCheck.data, params.source);
          if (isFinalState(preCheck.data, params.source)) {
            setConnectionBlockedMessage(FINAL_STATE_SOURCE_MESSAGE);
            return;
          }

          const { blocked, reason } = wouldMergeDistinctGroups(
            preCheck.data,
            params.source,
            params.target
          );
          if (blocked) {
            setConnectionBlockedMessage(
              reason || 'Cannot connect states that belong to different Initial State groups.'
            );
            return;
          }

          const regionCheck = wouldCrossParallelRegions(preCheck.data, params.source, params.target);
          if (regionCheck.blocked) {
            setConnectionBlockedMessage(
              regionCheck.reason || 'Cannot connect states that belong to different regions of the same parallel state.'
            );
            return;
          }

          const nestingCheck = wouldNestParallelIfConnected(preCheck.data, params.source, params.target);
          if (nestingCheck.blocked) {
            setConnectionBlockedMessage(nestingCheck.reason || 'Parallel states cannot be nested.');
            return;
          }

          const slotCheck = checkNewConnectionSlotConflict(preCheck.data, params.source, params.target);
          if (slotCheck.blocked) {
            setConnectionBlockedMessage(slotCheck.reason || 'Cannot add this transition.');
            return;
          }
        }
      }

      // Set intelligent defaults: outgoing from bottom, incoming to top
      const sourceHandle = params.sourceHandle || 'bottom';
      const targetHandle = params.targetHandle || 'top';

      const newEdge: Edge = {
        id: `${params.source}-${params.target}-${Date.now()}`,
        type: 'smoothstep',
        source: params.source!,
        target: params.target!,
        sourceHandle: sourceHandle,
        targetHandle: targetHandle,
        // markerEnd: {
        //   type: MarkerType.ArrowClosed,
        //   width: 20,
        //   height: 20,
        //   color: '#6b7280',
        // },
        data: {
          event: defaultEvent,
          condition: undefined,
          actions: [],
          sourceHandle: sourceHandle,
          targetHandle: targetHandle,
        },
        style: {
          strokeWidth: 2,
          zIndex: 1,
          stroke: defaultEvent ? EVENT_TRANSITION_COLOR : ALWAYS_TRANSITION_COLOR,
        },
        zIndex: 1,
        animated: false,
      };

      setEdges((eds) => addEdge(newEdge, eds));

      setActiveStates(new Set());
      setSelectedStateForActions(null);
      setSelectedTransitions(new Set([newEdge.id]));
      setActivePanel('transition');
      setSelectedEdgeForEdit({
        id: newEdge.id,
        source: newEdge.source,
        target: newEdge.target,
        event: defaultEvent,
        cond: undefined,
      });

      if (parserRef.current && scxmlContent) {
        try {
          const parseResult = parserRef.current.parse(scxmlContent);
          if (parseResult.success && parseResult.data) {
            const scxmlDoc = parseResult.data;
            const sourceState = findStateById(scxmlDoc, params.source!);

            if (sourceState) {
              const newTransition: TransitionElement = {
                '@_target': params.target!,
              };
              if (defaultEvent) newTransition['@_event'] = defaultEvent;

              if (!sourceState.transition) {
                sourceState.transition = newTransition;
              } else if (Array.isArray(sourceState.transition)) {
                sourceState.transition.push(newTransition);
              } else {
                sourceState.transition = [
                  sourceState.transition,
                  newTransition,
                ];
              }

              let finalSCXML = parserRef.current.serialize(scxmlDoc, true);

              // Persist handle information (with intelligent defaults)
              const {
                UpdateTransitionHandlesCommand,
              } = require('@/lib/commands');
              const handleCommand = new UpdateTransitionHandlesCommand(
                params.source!,
                params.target!,
                defaultEvent, // Eventless unless a done.state.<id> default applies
                undefined, // No condition
                sourceHandle,
                targetHandle
              );

              const handleResult = handleCommand.execute(finalSCXML);
              if (handleResult.success) {
                finalSCXML = handleResult.newContent;
              }

              previousScxmlRef.current = finalSCXML;

              if (onSCXMLChange) {
                isUpdatingPositionRef.current = true;
                onSCXMLChange(finalSCXML, 'structure');
                setTimeout(() => {
                  isUpdatingPositionRef.current = false;
                  // Retry in case the async re-parse this onSCXMLChange
                  // triggered already landed while the gate above was shut
                  // — otherwise its fresher node positions (and any
                  // parallel-divider change) sit unapplied until an
                  // unrelated event resyncs nodes/edges.
                  applyLatestEnhancedNodesRef.current();
                }, 100);
              }
            }
          }
        } catch (error) {
          console.error('Failed to update SCXML in background:', error);
        }
      }
    },
    [setEdges, scxmlContent, onSCXMLChange, setActivePanel]
  );

  // Set for the duration of a drag on an existing edge's endpoint (onReconnectStart ->
  // onReconnectEnd), so isValidConnection can tell "moving this edge's own handle" apart
  // from "drawing a brand new connection" — otherwise the transition being dragged shows
  // up as its own conflicting duplicate in the same-target slot check below, since it's
  // still present, untouched, in the parsed scxmlContent at validation time.
  const reconnectingEdgeRef = React.useRef<Edge | null>(null);

  const onReconnectStart = useCallback((_event: unknown, edge: Edge) => {
    reconnectingEdgeRef.current = edge;
  }, []);

  const onReconnectEnd = useCallback(() => {
    reconnectingEdgeRef.current = null;
  }, []);

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      if (!connection.source || !connection.target) return true;
      if (!parserRef.current || !scxmlContent) return true;
      const parseResult = parserRef.current.parse(scxmlContent);
      if (!parseResult.success || !parseResult.data) return true;

      // A <final> state has no source handles, but reconnecting an existing
      // edge's source end could still land on one — reject that here too.
      if (isFinalState(parseResult.data, connection.source)) {
        setConnectionBlockedMessage(FINAL_STATE_SOURCE_MESSAGE);
        return false;
      }

      const { blocked, reason } = wouldMergeDistinctGroups(
        parseResult.data,
        connection.source,
        connection.target
      );
      if (blocked) {
        // ReactFlow never calls onConnect for a connection isValidConnection
        // rejects, so this is the only place a warning can be surfaced —
        // fires live while dragging (on hover) and again on drop.
        setConnectionBlockedMessage(
          reason || 'Cannot connect states that belong to different Initial State groups.'
        );
        return false;
      }

      const regionCheck = wouldCrossParallelRegions(
        parseResult.data,
        connection.source,
        connection.target
      );
      if (regionCheck.blocked) {
        setConnectionBlockedMessage(
          regionCheck.reason || 'Cannot connect states that belong to different regions of the same parallel state.'
        );
        return false;
      }

      const nestingCheck = wouldNestParallelIfConnected(
        parseResult.data,
        connection.source,
        connection.target
      );
      if (nestingCheck.blocked) {
        setConnectionBlockedMessage(nestingCheck.reason || 'Parallel states cannot be nested.');
        return false;
      }

      const reconnecting = reconnectingEdgeRef.current;
      const { parseTransitionIndexFromEdgeId } = require('@/lib/converters/converter-modules');
      // A reconnected transition keeps its event/cond (ReconnectTransitionCommand), so
      // check that rather than a fresh connection's default. Moved onto a different
      // source, none of that source's transitions is itself — nothing to exclude.
      const slotCheck = reconnecting
        ? checkTransitionEditSlotConflict(
            parseResult.data,
            connection.source,
            reconnecting.source === connection.source
              ? parseTransitionIndexFromEdgeId(reconnecting.id)
              : undefined,
            {
              '@_event': reconnecting.data?.event,
              '@_cond': reconnecting.data?.condition,
              '@_target': connection.target,
            }
          )
        : checkNewConnectionSlotConflict(parseResult.data, connection.source, connection.target);
      if (slotCheck.blocked) {
        setConnectionBlockedMessage(slotCheck.reason || 'Cannot add this transition.');
        return false;
      }
      return true;
    },
    [scxmlContent]
  );

  const onReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (!onSCXMLChange || !scxmlContent) {
        console.warn('Cannot reconnect edge: SCXML content not available');
        return;
      }

      try {
        // Use command pattern for unified SCXML updates
        const { ReconnectTransitionCommand } = require('@/lib/commands');
        const command = new ReconnectTransitionCommand(
          oldEdge.source,
          oldEdge.target,
          newConnection.source,
          newConnection.target,
          oldEdge.data?.event,
          oldEdge.data?.condition,
          oldEdge.sourceHandle || undefined,
          oldEdge.targetHandle || undefined,
          newConnection.sourceHandle || undefined,
          newConnection.targetHandle || undefined
        );

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'structure');
        } else {
          console.error('Failed to reconnect transition:', result.error);
        }
      } catch (error) {
        console.error('Failed to reconnect edge:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  // ==================== STATE CLICK HANDLERS ====================
  const clickTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  const clickCountRef = React.useRef<number>(0);

  const handleStateClick = useCallback(
    (stateId: string, event?: React.MouseEvent, nodeType?: string) => {
      // Read-only still opens the State Actions panel (rendered view-only below),
      // but never multi-selects: that only feeds the multi-select toolbar's edits.
      // Increment click count
      clickCountRef.current++;

      // Clear any existing timeout
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
      }

      // Set a timeout to handle single click after a delay
      clickTimeoutRef.current = setTimeout(() => {
        // Only process single click if click count is 1
        if (clickCountRef.current === 1) {
          setSelectedTransitions(new Set());
          setSelectedEdgeForEdit(null);

          setActiveStates((prev) => {
            const newStates = new Set(prev);

            // If Ctrl (or Cmd on Mac) is pressed, allow multi-select
            const isMultiSelect = !isReadOnly() && (event?.ctrlKey || event?.metaKey);

            if (isMultiSelect) {
              // Toggle selection when Ctrl is held
              if (newStates.has(stateId)) {
                newStates.delete(stateId);
                setSelectedStateForActions(null);
              } else {
                newStates.add(stateId);
              }
            } else {
              // Single selection mode - clear all and select only this state
              if (newStates.has(stateId)) {
                newStates.clear();
                setSelectedStateForActions(null);
              } else {
                newStates.clear();
                newStates.add(stateId);

                // Show actions editor for single selected state
                // (notes are annotations - they select but have no actions panel.
                // Final states get it too: onentry/onexit plus the Final State
                // checkbox to turn them back into ordinary states.)
                const node = nodes.find((n) => n.id === stateId);
                if (node && node.data && nodeType !== 'scxmlNote') {
                  const parseActions = (actions: string[]): ParsedActionRow[] => {
                    // Timer-generated send/cancel rows (the "after X" delay's
                    // implementation) are hidden here — the user authors/edits
                    // them via the Transition panel's "after X" field, not as
                    // raw onentry/onexit rows. They remain in the underlying
                    // SCXML and are visible in the code editor.
                    return actions.filter((a) => !isTimerGeneratedActionString(a)).flatMap((a): ParsedActionRow[] => {
                      const assign = parseAssignActionString(a);
                      if (assign) {
                        return [{ type: 'assign', ...assign }];
                      }
                      if (a.startsWith('send|')) {
                        const parts = a.split('|');
                        const event = parts[1] || '';
                        const delayType = (parts[2] === 'delayexpr' ? 'delayexpr' : 'delay') as 'delay' | 'delayexpr';
                        const delayValue = parts.slice(3).join('|');
                        return [{ type: 'send', event, delayType, delayValue }];
                      }
                      if (a.startsWith('cancel|')) {
                        const parts = a.split('|');
                        return [{ type: 'cancel', sendid: parts[1] || '' }];
                      }
                      return [];
                    });
                  };

                  let isInitialFlag = false;
                  let canMarkFlag = true;
                  let isRegionFlag = false;
                  if (parserRef.current && scxmlContent) {
                    const parseResult = parserRef.current.parse(scxmlContent);
                    if (parseResult.success && parseResult.data) {
                      isInitialFlag = isMarkedInitial(parseResult.data, stateId);
                      canMarkFlag = !wouldConflictIfMarkedInitial(parseResult.data, stateId).blocked;
                      isRegionFlag = isParallelRegion(parseResult.data, stateId);
                    }
                  }

                  setSelectedEdgeForEdit(null);
                  setSelectedTransitions(new Set());
                  setActivePanel('stateActions');
                  setSelectedStateForActions({
                    id: stateId,
                    entryActions: parseActions(node.data.entryActions || []),
                    exitActions: parseActions(node.data.exitActions || []),
                    hiddenEntryActions: (node.data.entryActions || [])
                      .map((action: string, index: number) => ({ index, action }))
                      .filter(({ action }: { action: string }) => isTimerGeneratedActionString(action)),
                    hiddenExitActions: (node.data.exitActions || [])
                      .map((action: string, index: number) => ({ index, action }))
                      .filter(({ action }: { action: string }) => isTimerGeneratedActionString(action)),
                    internalEventActions: node.data.internalEventActions || [],
                    stateType: node.data.stateType,
                    isInitial: isInitialFlag,
                    canMarkInitial: canMarkFlag,
                    isParallelRegion: isRegionFlag,
                  });
                }
              }
            }

            return newStates;
          });
        }

        // Reset click count
        clickCountRef.current = 0;
      }, 250); // 250ms delay to distinguish single vs double click
    },
    [nodes, scxmlContent]
  );

  // Keep the open panel's state type in step with the document — e.g. a
  // <state> retagged to <final> in the XML editor (or back) while its panel
  // is open, so the Final State checkbox and reactions tab follow.
  React.useEffect(() => {
    if (!selectedStateForActions) return;
    const node = nodes.find((n) => n.id === selectedStateForActions.id);
    const stateType = node?.data?.stateType;
    if (stateType && stateType !== selectedStateForActions.stateType) {
      setSelectedStateForActions((prev) => (prev ? { ...prev, stateType } : prev));
    }
  }, [nodes, selectedStateForActions]);

  // Whether the open panel's "Final State" checkbox may be ticked — derived
  // from the live document, since adding/removing a transition, child state
  // or the Initial marker changes the answer while the panel stays open.
  const finalCheck = React.useMemo(() => {
    if (!selectedStateForActions || !parserRef.current || !scxmlContent) return null;
    const parseResult = parserRef.current.parse(scxmlContent);
    if (!parseResult.success || !parseResult.data) return null;
    return checkCanMarkFinal(parseResult.data, selectedStateForActions.id);
  }, [selectedStateForActions?.id, scxmlContent]);

  // ==================== MARQUEE (CTRL/CMD+DRAG) SELECTION HANDLER ====================
  // Triggered via selectionKeyCode={['Control', 'Meta']} on <ReactFlow> below.
  // React Flow only fires onSelectionStart for a mousedown that targets the
  // Pane background itself (not a node) — so this ref is a reliable "a real
  // marquee drag began" flag. onSelectionEnd, by contrast, fires on ANY
  // mouseup while the selection key is held, even if the mousedown was on a
  // node — so handleSelectionEnd must check this ref before acting, or a
  // Ctrl/Cmd+click on a node self-cancels handleStateClick's deferred click
  // logic.
  const marqueeStartedRef = React.useRef(false);

  // Root DOM element React Flow renders (`.react-flow`, the direct child of
  // this wrapper div) is `overflow: hidden` but still a valid scroll
  // container. Clicking a control button inside it (e.g. "Add State") keeps
  // browser focus on that button; the resulting re-render/relayout then
  // trips the browser's native "scroll focused element into view" behavior,
  // permanently setting a nonzero scrollTop on `.react-flow` even though it
  // has no visible scrollbar. That scroll offset silently shifts every
  // descendant absolutely-positioned relative to it — including
  // `.react-flow__pane`, which React Flow's own pane-background mousedown
  // hit-testing (used by the Ctrl/Cmd+drag marquee) depends on being aligned
  // with the visible canvas. Left uncorrected, the marquee's drop-in
  // computations run against the wrong coordinates and silently select
  // nothing. Force it back to 0 whenever it drifts.
  const reactFlowWrapperRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const wrapper = reactFlowWrapperRef.current;
    if (!wrapper) return;
    const flowRoot = wrapper.querySelector<HTMLDivElement>('.react-flow');
    if (!flowRoot) return;

    const resetScroll = () => {
      if (flowRoot.scrollTop !== 0 || flowRoot.scrollLeft !== 0) {
        flowRoot.scrollTop = 0;
        flowRoot.scrollLeft = 0;
        window.dispatchEvent(new Event('resize'));
      }
    };

    flowRoot.addEventListener('scroll', resetScroll);
    return () => flowRoot.removeEventListener('scroll', resetScroll);
  }, []);

  const handleSelectionStart = useCallback(() => {
    marqueeStartedRef.current = true;
  }, []);

  // Cleanup once the marquee gesture ends. The actual selection itself is
  // now applied incrementally in handleNodesChange below, as React Flow
  // reports 'select'-type changes during the drag — see the comment there
  // for why reading getNodes().selected here doesn't work.
  const handleSelectionEnd = useCallback(() => {
    if (!marqueeStartedRef.current) return;
    marqueeStartedRef.current = false;
    setSelectedStateForActions(null);
  }, []);

  // ==================== REACTFLOW NODE CHANGE HANDLER ====================
  const handleNodesChange = useCallback(
    (changes: any[]) => {
      // React Flow's own box-select implementation (Pane's onMouseMove, in
      // @reactflow/core) does NOT mutate node.selected internally for a
      // controlled `nodes` prop — it computes the newly (de)selected ids and
      // calls onNodesChange with 'select'-type changes, exactly like this
      // handler receives here, EXPECTING the consumer to apply them (this is
      // the only pathway that ever sets .selected in this app's controlled
      // setup). The unconditional filter below intentionally discards
      // 'select' changes everywhere else (Ctrl/Cmd+click multi-select is
      // driven entirely by activeStates, not React Flow's native selection),
      // but that means marquee-select can never mark anything selected
      // unless we specifically consume its 'select' changes here — gated on
      // marqueeStartedRef so an ordinary node click's own 'select' change
      // (already handled by handleStateClick) isn't double-applied.
      if (marqueeStartedRef.current) {
        const selectChanges = changes.filter((c) => c.type === 'select');
        if (selectChanges.length > 0) {
          setActiveStates((prev) => {
            const next = new Set(prev);
            selectChanges.forEach((c) => {
              if (isNoteId(c.id)) return;
              if (c.selected) {
                next.add(c.id);
              } else {
                next.delete(c.id);
              }
            });
            return next;
          });
        }
      }

      // Filter out selection changes - they don't affect SCXML structure
      const nonSelectChanges = changes.filter(
        (change) => change.type !== 'select'
      );

      // A position change on a Parallel State wrapper node has no real
      // React Flow parent-child relationship to its members (this app never
      // uses native nesting), so dragging the box wouldn't otherwise move
      // its member states — expand it into an equivalent translated
      // position change for each member, so the rest of this pipeline
      // (visual update + drag-stop persistence) handles them exactly like
      // an ordinary drag.
      const structuralChanges = [
        ...nonSelectChanges.filter((c) => c.type !== 'position'),
        ...expandWrapperPositionChanges(
          nonSelectChanges.filter((c) => c.type === 'position') as any,
          nodes
        ),
      ];

      const removeChanges = structuralChanges.filter(
        (change) => change.type === 'remove'
      );

      if (removeChanges.length > 0) {
        // Delete all selected nodes directly without confirmation
        const nodeIdsToDelete = removeChanges.map((change) => change.id);
        handleNodeDelete(nodeIdsToDelete);

        const nonRemoveChanges = structuralChanges.filter(
          (change) => change.type !== 'remove'
        );
        if (nonRemoveChanges.length > 0) {
          onNodesChangeRef.current(nonRemoveChanges);
        }
        return;
      }

      // Track dragging state across change events
      structuralChanges.forEach((change) => {
        if (change.type === 'position') {
          if (change.dragging === true) {
            // User is actively dragging this node
            isDraggingRef.current.add(change.id);
          }
        }
      });

      // Pass structural changes to ReactFlow for visual updates
      onNodesChangeRef.current(structuralChanges);

      // Check for position changes where dragging ended
      const dragEndChanges = structuralChanges.filter(
        (change) =>
          change.type === 'position' &&
          change.dragging === false &&
          !justReparentedIdsRef.current.has(change.id)
      );
      justReparentedIdsRef.current = new Set();

      if (dragEndChanges.length === 0) {
        return;
      }

      // Only process nodes that were actually dragged (mouse) or moved via
      // keyboard (ReactFlow's built-in arrow-key nudging never sets
      // dragging: true, so it would otherwise be dropped here as "just a
      // click" and the moved node would snap back to its stale SCXML
      // position the next time something re-syncs from the source of truth,
      // e.g. selecting another node).
      const positionChanges = dragEndChanges.filter((change) => {
        if (isDraggingRef.current.has(change.id)) {
          return true;
        }
        const currentNode = nodes.find((n) => n.id === change.id);
        if (!currentNode?.position || !change.position) {
          return false;
        }
        return (
          Math.abs(currentNode.position.x - change.position.x) >= 1 ||
          Math.abs(currentNode.position.y - change.position.y) >= 1
        );
      });

      if (positionChanges.length === 0) {
        // This was a click, not a drag or keyboard move - don't update SCXML
        return;
      }

      // Remove nodes from dragging set since drag has ended
      positionChanges.forEach((change) => {
        isDraggingRef.current.delete(change.id);
      });

      if (isUpdatingPositionRef.current) {
        return;
      }

      if (positionUpdateTimeoutRef.current) {
        clearTimeout(positionUpdateTimeoutRef.current);
        positionUpdateTimeoutRef.current = null;
      }

      positionUpdateTimeoutRef.current = setTimeout(() => {
        if (isUpdatingPositionRef.current) {
          return;
        }

        isUpdatingPositionRef.current = true;

        try {
          const positionMap = new Map<string, { x: number; y: number }>();
          const currentNodes = [...nodesRef.current];

          structuralChanges.forEach((change) => {
            if (change.type === 'position' && change.position) {
              const nodeIndex = currentNodes.findIndex(
                (n) => n.id === change.id
              );
              if (nodeIndex >= 0) {
                currentNodes[nodeIndex] = {
                  ...currentNodes[nodeIndex],
                  position: change.position,
                };
              }
              positionMap.set(change.id, change.position);
            }
          });

          // Get all nodes that ended dragging - including all selected nodes
          const nodesToUpdate = new Set<string>();

          // Add all nodes from positionChanges (nodes that were explicitly dragged)
          positionChanges.forEach((change) => {
            nodesToUpdate.add(change.id);
          });

          // Also check for other selected nodes that may have moved along with the drag
          // but didn't trigger individual drag events
          if (nodesToUpdate.size > 0) {
            currentNodes.forEach((node) => {
              if (node.selected && positionMap.has(node.id)) {
                nodesToUpdate.add(node.id);
              }
            });
          }

          // Collect all position updates to batch them
          const batchUpdates: Array<{ nodeId: string; x: number; y: number }> =
            [];

          for (const nodeId of nodesToUpdate) {
            const node = currentNodes.find((n) => n.id === nodeId);
            if (!node?.position) continue;

            // In hierarchy navigation mode, positions are always absolute
            // because parentId is removed from filtered nodes (see use-hierarchy-navigation.ts:45)
            // The position we get from ReactFlow is already the correct absolute position
            let absoluteX = positionMap.get(nodeId)?.x ?? node.position.x;
            let absoluteY = positionMap.get(nodeId)?.y ?? node.position.y;

            const lastPos = lastPositionUpdateRef.current.get(nodeId);
            if (
              lastPos &&
              Math.abs(lastPos.x - absoluteX) < 2 &&
              Math.abs(lastPos.y - absoluteY) < 2
            ) {
              continue;
            }

            lastPositionUpdateRef.current.set(nodeId, {
              x: absoluteX,
              y: absoluteY,
            });

            batchUpdates.push({ nodeId, x: absoluteX, y: absoluteY });
          }

          // Execute batch update if there are any updates
          if (batchUpdates.length > 0) {
            const currentScxmlContent = scxmlContentRef.current;
            if (!onSCXMLChange || !currentScxmlContent) {
              console.warn(
                'Cannot update positions: SCXML content not available'
              );
              return;
            }

            try {
              const {
                BatchUpdatePositionCommand,
              } = require('@/lib/commands/batch-update-position-command');
              const command = new BatchUpdatePositionCommand(batchUpdates);

              const result = command.execute(currentScxmlContent);

              if (result.success) {
                previousScxmlRef.current = result.newContent;
                onSCXMLChange(result.newContent, 'position');
              } else {
                console.error('Failed to update positions:', result.error);
                isUpdatingPositionRef.current = false;
              }
            } catch (error) {
              isUpdatingPositionRef.current = false;
              console.error('Failed to sync position changes:', error);
            }
          }
        } finally {
          setTimeout(() => {
            isUpdatingPositionRef.current = false;
            // Retry in case the async re-parse triggered above already
            // landed while the gate was shut — see applyLatestEnhancedNodesRef.
            applyLatestEnhancedNodesRef.current();
          }, 200);
        }
      }, 150);
    },
    [nodes, handleNodeDelete]
  );

  // ==================== SCXML PARSING ====================
  const [parsedData, setParsedData] = React.useState<{
    nodes: Node[];
    edges: Edge[];
    parser: SCXMLParser | null;
    metadataManager: VisualMetadataManager | null;
  }>({
    nodes: [],
    edges: [],
    parser: null,
    metadataManager: null,
  });

  // Ref to always access latest parsedData in callbacks
  const parsedDataRef = React.useRef(parsedData);
  React.useEffect(() => {
    parsedDataRef.current = parsedData;
  }, [parsedData]);

  // Set once the first parse attempt (success or failure) has completed.
  // The resync effect below needs to tell "haven't parsed yet" (skip, so we
  // don't briefly flash an empty canvas before the first parse lands) apart
  // from "parsed, and this hierarchy level now legitimately has zero nodes"
  // (e.g. every state at this level was just deleted) — enhancedNodes.length
  // alone can't distinguish those two cases.
  const hasParsedOnceRef = React.useRef(false);

  // PDF export readiness: true only once the LATEST parse generation has
  // committed to parsedData (allNodesRef is only refreshed on the render
  // after setParsedData, hence the effect). Cleared whenever a new async
  // parse starts, so an export begun mid-ELK-layout waits for it instead of
  // capturing the previous document's nodes. A freshly mounted diagram — e.g.
  // export started from the Code tab — is likewise not ready until its first
  // parse lands.
  const committedParseGenerationRef = React.useRef(0);
  const exportReadyRef = React.useRef(false);
  React.useEffect(() => {
    exportReadyRef.current =
      hasParsedOnceRef.current &&
      committedParseGenerationRef.current === parseGenerationRef.current;
  }, [parsedData]);

  // ==================== WAYPOINT HANDLERS ====================
  const handleWaypointDrag = React.useCallback(
    (edgeId: string, index: number, x: number, y: number) => {
      // Update parsedData edges to ensure visual updates
      setParsedData((current) => {
        const updatedEdges = current.edges.map((edge) => {
          if (edge.id !== edgeId) return edge;

          const waypoints = [...(edge.data?.waypoints || [])];
          if (index >= 0 && index < waypoints.length) {
            waypoints[index] = { x, y };
          }

          return {
            ...edge,
            data: {
              ...edge.data,
              waypoints,
            },
          };
        });

        return {
          ...current,
          edges: updatedEdges,
        };
      });
    },
    []
  );

  const handleWaypointDragEnd = React.useCallback(
    (edgeId: string, index: number) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Get the edge with updated waypoints from parsedData ref (to access current state)
        const edge = parsedDataRef.current.edges.find((e) => e.id === edgeId);
        if (!edge || !edge.data?.waypoints) return;

        // Store edge identity for re-selection after reparse (edge ID will change due to random suffix)
        edgeIdentityForReselection.current = {
          source: edge.source,
          target: edge.target,
          event: edge.data?.event,
          condition: edge.data?.condition,
        };

        // Use command pattern for unified SCXML updates
        const { UpdateWaypointsCommand } = require('@/lib/commands');
        const command = new UpdateWaypointsCommand(
          edge.source,
          edge.target,
          edge.data?.event,
          edge.data?.condition,
          edge.data.waypoints
        );

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'position');
        } else {
          console.error('Failed to update waypoints:', result.error);
        }
      } catch (error) {
        console.error('Failed to update waypoint:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  const handleWaypointAdd = React.useCallback(
    (edgeId: string, x: number, y: number, insertIndex: number) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Get the edge from parsedData ref (to access current state)
        const edge = parsedDataRef.current.edges.find((e) => e.id === edgeId);
        if (!edge) return;

        // Store edge identity for re-selection after reparse (edge ID will change due to random suffix)
        edgeIdentityForReselection.current = {
          source: edge.source,
          target: edge.target,
          event: edge.data?.event,
          condition: edge.data?.condition,
        };

        // Insert new waypoint at the specified index
        const waypoints = [...(edge.data?.waypoints || [])];
        waypoints.splice(insertIndex, 0, { x, y });

        // Use command pattern for unified SCXML updates
        const { UpdateWaypointsCommand } = require('@/lib/commands');
        const command = new UpdateWaypointsCommand(
          edge.source,
          edge.target,
          edge.data?.event,
          edge.data?.condition,
          waypoints
        );

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'position');
        } else {
          console.error('Failed to add waypoint:', result.error);
        }
      } catch (error) {
        console.error('Failed to add waypoint:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  const handleWaypointDelete = React.useCallback(
    (edgeId: string, index: number) => {
      if (!onSCXMLChange || !scxmlContent) return;

      try {
        // Get the edge from parsedData ref (to access current state)
        const edge = parsedDataRef.current.edges.find((e) => e.id === edgeId);
        if (!edge || !edge.data?.waypoints) return;

        // Store edge identity for re-selection after reparse (edge ID will change due to random suffix)
        edgeIdentityForReselection.current = {
          source: edge.source,
          target: edge.target,
          event: edge.data?.event,
          condition: edge.data?.condition,
        };

        // Remove waypoint from array
        const newWaypoints = edge.data.waypoints.filter(
          (_: any, i: number) => i !== index
        );

        // Update parsedData edges to ensure visual updates
        setParsedData((current) => {
          const updatedEdges = current.edges.map((e) => {
            if (e.id !== edgeId) return e;
            return {
              ...e,
              data: {
                ...e.data,
                waypoints: newWaypoints,
              },
            };
          });

          return {
            ...current,
            edges: updatedEdges,
          };
        });

        // Use command pattern for unified SCXML updates
        const { UpdateWaypointsCommand } = require('@/lib/commands');
        const command = new UpdateWaypointsCommand(
          edge.source,
          edge.target,
          edge.data?.event,
          edge.data?.condition,
          newWaypoints
        );

        const result = command.execute(scxmlContent);

        if (result.success) {
          onSCXMLChange(result.newContent, 'position');
        } else {
          console.error('Failed to delete waypoint:', result.error);
        }
      } catch (error) {
        console.error('Failed to delete waypoint:', error);
      }
    },
    [scxmlContent, onSCXMLChange]
  );

  // Re-select edge after reparse if edge identity is tracked
  React.useEffect(() => {
    if (edgeIdentityForReselection.current && parsedData.edges.length > 0) {
      const identity = edgeIdentityForReselection.current;

      // Find the new edge with matching identity
      const matchingEdge = parsedData.edges.find(
        (e) =>
          e.source === identity.source &&
          e.target === identity.target &&
          e.data?.event === identity.event &&
          e.data?.condition === identity.condition
      );

      if (matchingEdge) {
        setSelectedTransitions(new Set([matchingEdge.id]));
        edgeIdentityForReselection.current = null; // Clear after reselection
      }
    }
  }, [parsedData.edges]);

  const handleEdgeClick = useCallback(
    (event: React.MouseEvent, edge: Edge) => {
      event.stopPropagation();

      // Check if Shift key is pressed and edge is already selected - add waypoint.
      // The read-only viewer never edits waypoints: a click only opens the view-only panel.
      if (!isReadOnly() && event.shiftKey && selectedTransitions.has(edge.id)) {
        // Get click position in flow coordinates
        const flowPosition = screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });

        // Find the closest segment to insert the waypoint
        // Get source and target positions from the edge
        const sourceNode = nodes.find((n) => n.id === edge.source);
        const targetNode = nodes.find((n) => n.id === edge.target);

        if (!sourceNode || !targetNode) return;

        const waypoints = edge.data?.waypoints || [];
        const points = [
          {
            x: sourceNode.position.x + (sourceNode.width || 150) / 2,
            y: sourceNode.position.y + (sourceNode.height || 80) / 2,
          },
          ...waypoints,
          {
            x: targetNode.position.x + (targetNode.width || 150) / 2,
            y: targetNode.position.y + (targetNode.height || 80) / 2,
          },
        ];

        let closestSegmentIndex = 0;
        let minDistance = Infinity;

        // Find which segment is closest to the click
        for (let i = 0; i < points.length - 1; i++) {
          const p1 = points[i];
          const p2 = points[i + 1];

          // Calculate distance from click to line segment
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const lengthSquared = dx * dx + dy * dy;

          if (lengthSquared === 0) continue;

          let t =
            ((flowPosition.x - p1.x) * dx + (flowPosition.y - p1.y) * dy) /
            lengthSquared;
          t = Math.max(0, Math.min(1, t));

          const closestX = p1.x + t * dx;
          const closestY = p1.y + t * dy;
          const distance = Math.sqrt(
            (flowPosition.x - closestX) ** 2 + (flowPosition.y - closestY) ** 2
          );

          if (distance < minDistance) {
            minDistance = distance;
            closestSegmentIndex = i;
          }
        }
        handleWaypointAdd(
          edge.id,
          flowPosition.x,
          flowPosition.y,
          closestSegmentIndex
        );
        return;
      }

      setActiveStates(new Set());
      setSelectedTransitions((prev) => {
        const newTransitions = new Set(prev);
        if (newTransitions.has(edge.id)) {
          newTransitions.clear();
          setSelectedEdgeForEdit(null);
        } else {
          newTransitions.clear();
          newTransitions.add(edge.id);
          setSelectedStateForActions(null);
          setActiveStates(new Set());
          setActivePanel('transition');
          setSelectedEdgeForEdit({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            event: edge.data?.event,
            cond: edge.data?.condition,
          });
        }
        return newTransitions;
      });
    },
    [selectedTransitions, screenToFlowPosition, nodes, handleWaypointAdd]
  );

  // Parse SCXML and convert to ReactFlow format (async due to ELK layout)
  React.useEffect(() => {
    if (!scxmlContent.trim()) {
      setParsedData({
        nodes: [],
        edges: [],
        parser: null,
        metadataManager: null,
      });
      hasParsedOnceRef.current = true;
      committedParseGenerationRef.current = parseGenerationRef.current;
      return;
    }

    let isMounted = true; // Cleanup flag to prevent state updates after unmount
    const myGeneration = ++parseGenerationRef.current;
    exportReadyRef.current = false;

    async function parseAndConvert() {
      try {
        const parser = new SCXMLParser();
        const converter = new SCXMLToXStateConverter();
        const metadataManager = parser.getVisualMetadataManager();

        parserRef.current = parser;
        metadataManagerRef.current = metadataManager;

        const parseResult = parser.parse(scxmlContent);

        if (parseResult.success && parseResult.data) {
          scxmlDocRef.current = parseResult.data;

          // Async conversion with ELK layout
          // Pass original SCXML content for potential write-back
          const { nodes, edges, initializedSCXML } =
            await converter.convertToReactFlow(parseResult.data, scxmlContent);

          // A newer run has since started (content changed again while this
          // one was awaiting ELK layout) — applying this run's results now,
          // in particular the write-back below, would silently overwrite
          // whatever that newer content already is. Drop it.
          if (parseGenerationRef.current !== myGeneration) {
            return;
          }

          // If SCXML was initialized (viz:xywh added), update with history
          if (initializedSCXML && onSCXMLChange) {
            onSCXMLChange(initializedSCXML, 'layout-init');
          }

          const enhancedNodes = nodes.map((node) => {
            // Notes keep the converter's position and stored size; they only
            // need delete, text-edit and resize callbacks (no visual styles
            // or label wiring)
            if (node.type === 'scxmlNote') {
              if (isReadOnly()) return node;
              return {
                ...node,
                data: {
                  ...node.data,
                  onDelete: () => handleNodeDelete(node.id),
                  onTextChange: (newText: string) =>
                    handleNoteTextChange(node.id, newText),
                  onResize: (x: number, y: number, width: number, height: number) =>
                    handleNodeResize(node.id, x, y, width, height),
                },
              };
            }

            const visualMetadata = metadataManager.getVisualMetadata(node.id);
            const nodeUpdate: any = { ...node };

            nodeUpdate.position = resolveEnhancedNodePosition(node, visualMetadata?.layout);

            // Always set node dimensions with priority: viz:xywh > existing dimensions
            // React Flow needs width/height at the top level of node object for NodeResizer
            const vizWidth = visualMetadata?.layout?.width;
            const vizHeight = visualMetadata?.layout?.height;

            // The stored width can go stale for reasons other than resizing
            // (renaming to a longer id, adding the "Initial" badge), leaving
            // it too narrow for what's now rendered inside — never let it
            // shrink content below its calculated minimum; only ever widen
            // up from the stored value, so an intentional manual widening
            // (NodeResizer) isn't clobbered back down to the minimum.
            const effectiveVizWidth = vizWidth
              ? Math.max(
                  vizWidth,
                  nodeDimensionCalculator.calculateWidth(
                    node.id,
                    nodeUpdate.data?.stateType || 'simple',
                    Boolean(nodeUpdate.data?.isInitial)
                  )
                )
              : vizWidth;

            // Set dimensions at multiple levels for React Flow compatibility
            nodeUpdate.width =
              effectiveVizWidth ?? nodeUpdate.width ?? nodeUpdate.style?.width;
            nodeUpdate.height =
              vizHeight ?? nodeUpdate.height ?? nodeUpdate.style?.height;

            nodeUpdate.style = {
              ...nodeUpdate.style,
              width: effectiveVizWidth ?? nodeUpdate.style?.width,
              height: vizHeight ?? nodeUpdate.style?.height,
            };

            if (
              nodeUpdate.type === 'scxmlHistory' &&
              node.data?.isHistoryWrapper
            ) {
              const calculatedWidth =
                (node.data as any).width || node.style?.width;
              const calculatedHeight =
                (node.data as any).height || node.style?.height;

              if (calculatedWidth && calculatedHeight) {
                nodeUpdate.style = {
                  ...nodeUpdate.style,
                  width: calculatedWidth,
                  height: calculatedHeight,
                };
              }
            }

            const visualStyles = computeVisualStyles(
              visualMetadata,
              node.data?.stateType || 'simple'
            );

            nodeUpdate.data = {
              ...nodeUpdate.data,
              visualStyles,
              // Priority: viz:xywh dimensions > existing node.style dimensions
              width:
                nodeUpdate.type === 'scxmlHistory' &&
                node.data?.isHistoryWrapper
                  ? nodeUpdate.style?.width || (node.data as any).width
                  : effectiveVizWidth ?? nodeUpdate.style?.width,
              height:
                nodeUpdate.type === 'scxmlHistory' &&
                node.data?.isHistoryWrapper
                  ? nodeUpdate.style?.height || (node.data as any).height
                  : visualMetadata?.layout?.height ?? nodeUpdate.style?.height,
              ...(isReadOnly()
                ? {}
                : {
                    onLabelChange: (newLabel: string) =>
                      handleNodeLabelChange(node.id, newLabel),
                    onStateTypeChange: (newStateType: string) =>
                      handleNodeStateTypeChange(node.id, newStateType),
                    onActionsChange: (
                      entryActions: string[],
                      exitActions: string[]
                    ) => handleNodeActionsChange(node.id, entryActions, exitActions),
                    onDelete: () => handleNodeDelete(node.id),
                    onResize: (x: number, y: number, width: number, height: number) =>
                      handleNodeResize(node.id, x, y, width, height),
                    onAddAnchor: (side: HandleSide) => handleAddAnchor(node.id, side),
                    onRemoveAnchor: (side: HandleSide, index: number) =>
                      handleRemoveAnchor(node.id, side, index),
                  }),
            };

            // The parallel-group wrapper is built with draggable: true, which overrides
            // nodesDraggable={false} below; the viewer must lock it explicitly.
            return lockNodeDragForViewer(nodeUpdate, isReadOnly());
          });

          // Group by the physical pair of connection points (node+handle), not by
          // direction, so the curvature/offset fan-out below applies whenever two edges
          // share the same two anchor points — including an A→B / B→A pair that landed
          // on the same mirrored handle slot — not just literal duplicate (source,
          // target, sourceHandle, targetHandle) tuples. Edges distributed onto genuinely
          // different sides during handle assignment won't share a key and are left alone.
          const edgeSlotKey = (edge: Edge) =>
            [`${edge.source}:${edge.sourceHandle}`, `${edge.target}:${edge.targetHandle}`]
              .sort()
              .join('|');

          const edgeGroups = new Map<string, any[]>();
          edges.forEach((edge) => {
            const key = edgeSlotKey(edge);
            if (!edgeGroups.has(key)) {
              edgeGroups.set(key, []);
            }
            edgeGroups.get(key)!.push(edge);
          });


          const edgesWithMarkers = edges.map((edge) => {
            const edgeMetadata = metadataManager.getVisualMetadata(edge.id);
            const edgeKey = edgeSlotKey(edge);
            const parallelEdges = edgeGroups.get(edgeKey) || [];
            const edgeIndex = parallelEdges.findIndex((e) => e.id === edge.id);
            const hasParallelEdges = parallelEdges.length > 1;
            const hasWaypoints =
              edge.data?.waypoints && edge.data.waypoints.length > 0;

            const edgeType = 'scxmlTransition';

            let pathOptions: any = {};
            if (hasParallelEdges) {
              // Apply symmetrical offset for parallel edges
              // For 2 edges: first curves down (-offset), second curves up (+offset)
              // For 3+ edges: distribute symmetrically around center
              let offset: number;

              if (parallelEdges.length === 2) {
                // Simple case: one up, one down with same magnitude
                offset = edgeIndex === 0 ? -50 : 50;
              } else {
                // For 3+ edges: center the distribution
                offset = (edgeIndex - (parallelEdges.length - 1) / 2) * 60;
              }

              // The path bows perpendicular to its connection axis (left/right for a
              // vertical top/bottom connection, up/down for a horizontal left/right
              // connection). Horizontal connections separate their labels along that
              // same bow axis (Y). Vertical connections bow left/right too, but two
              // stacked nodes leave little horizontal room — an X spread isn't wide
              // enough to clear a label pill, so those labels stack vertically (Y)
              // instead, regardless of the path's own bow direction.
              const sourceHandleSide = edge.sourceHandle
                ? parseHandleId(edge.sourceHandle).side
                : undefined;
              const isVerticalConnection =
                sourceHandleSide === 'top' || sourceHandleSide === 'bottom';
              const labelSpread =
                (edgeIndex - (parallelEdges.length - 1) / 2) *
                (isVerticalConnection ? 24 : 25);

              pathOptions = {
                offset,
                borderRadius: 20 + edgeIndex * 10,
                curvature: 0.25 + edgeIndex * 0.1,
                labelOffsetX: 0,
                labelOffsetY: labelSpread,
              };
            }

            // For time-transition edges, reconstruct the "after X" display string
            // from the source node's send action so the label shows "after 2s" not the raw event name.
            // edgeEventName may be a comma-merged list (event-merge combines a time event with a
            // plain event sharing the same target/cond/actions), so each token is resolved on its
            // own rather than matching the whole string against a single send action.
            const edgeEventName = edge.data?.event;
            const displayEvent = (() => {
              if (!edgeEventName) return undefined;
              const sourceNode = nodes.find((n) => n.id === edge.source);
              const entryActions: string[] = sourceNode?.data.entryActions ?? [];
              const resolved = resolveTimeEventDisplay(edgeEventName, (token) =>
                entryActions.find((a) => a.startsWith(`send|${token}|`))
              );
              return resolved === edgeEventName ? undefined : resolved;
            })();

            const fullLabel = [
              displayEvent ?? edge.data?.event,
              edge.data?.condition,
              edge.data?.actions?.length > 0
                ? `/ ${edge.data.actions.length} action${edge.data.actions.length > 1 ? 's' : ''}`
                : null,
            ]
              .filter(Boolean)
              .join(' ');

            const edgeUpdate: any = {
              ...edge,
              type: edgeType,
              label: undefined,
              data: {
                ...edge.data,
                fullLabel,
                displayEvent,
                offset: pathOptions.offset,
                labelOffsetX: pathOptions.labelOffsetX,
                labelOffsetY: pathOptions.labelOffsetY,
                ...(isReadOnly()
                  ? {}
                  : {
                      onWaypointDrag: handleWaypointDrag,
                      onWaypointDragEnd: handleWaypointDragEnd,
                      onWaypointDelete: handleWaypointDelete,
                      onWaypointAdd: handleWaypointAdd,
                    }),
              },
              pathOptions,
              style: {
                ...edge.style,
                strokeWidth: 2,
                zIndex: 1,
              },
              zIndex: 1,
              interactionWidth: 30,
            };

            if (edgeMetadata) {
              if (edgeMetadata.style?.stroke) {
                edgeUpdate.style = {
                  ...edgeUpdate.style,
                  stroke: edgeMetadata.style.stroke,
                  zIndex: 9999,
                };
                edgeUpdate.markerEnd.color = edgeMetadata.style.stroke;
              }

              if (edgeMetadata.style?.strokeWidth !== undefined) {
                edgeUpdate.style = {
                  ...edgeUpdate.style,
                  strokeWidth: edgeMetadata.style.strokeWidth,
                  zIndex: 9999,
                };
              }

              if (edgeMetadata.diagram) {
                // Only apply curve type if no waypoints exist
                // Waypoints always use scxmlTransition edge type for interactive handles
                if (edgeMetadata.diagram.curveType && !hasWaypoints) {
                  const curveTypeMap: Record<string, string> = {
                    smooth: 'smart',
                    step: 'smartStep',
                    straight: 'smartStraight',
                    bezier: 'smart',
                  };
                  edgeUpdate.type =
                    curveTypeMap[edgeMetadata.diagram.curveType] || 'smart';
                }

                if (
                  edgeMetadata.diagram.waypoints &&
                  edgeMetadata.diagram.waypoints.length > 0
                ) {
                  edgeUpdate.data = {
                    ...edgeUpdate.data,
                    waypoints: edgeMetadata.diagram.waypoints,
                  };
                  // Ensure edge type is scxmlTransition when waypoints are added from metadata
                  edgeUpdate.type = 'scxmlTransition';
                }
              }
            }
            return edgeUpdate;
          });

          // Only update state if component is still mounted
          if (isMounted) {
            setParsedData({
              nodes: enhancedNodes,
              edges: edgesWithMarkers,
              parser,
              metadataManager,
            });
            hasParsedOnceRef.current = true;
            committedParseGenerationRef.current = myGeneration;
          }
        } else {
          console.warn('SCXML parsing failed:', parseResult.errors);
          if (isMounted) {
            setParsedData({
              nodes: initialNodes,
              edges: initialEdges,
              parser: null,
              metadataManager: null,
            });
            hasParsedOnceRef.current = true;
            committedParseGenerationRef.current = myGeneration;
          }
        }
      } catch (error) {
        console.error('Error parsing SCXML for visual diagram:', error);
        if (isMounted) {
          setParsedData({
            nodes: initialNodes,
            edges: initialEdges,
            parser: null,
            metadataManager: null,
          });
          hasParsedOnceRef.current = true;
          committedParseGenerationRef.current = myGeneration;
        }
      }
    }

    parseAndConvert();

    // Cleanup function to prevent state updates after unmount
    return () => {
      isMounted = false;
    };
    // Every callback below must keep a stable identity across drags/selection: none may depend on
    // nodes/edges/parsedData/activeStates (read those via refs). One that does re-runs this effect
    // on every `nodes` change, re-parsing the last committed SCXML, and the resync effect then snaps
    // dragged nodes back to their old positions (project rule 9.10, decisions/visual-diagram.md #16).
  }, [
    scxmlContent,
    handleNodeLabelChange,
    handleNodeActionsChange,
    handleNodeStateTypeChange,
    handleNodeDelete,
    handleNodeResize,
    handleNoteTextChange,
  ]);

  // ==================== HIERARCHY NAVIGATION ====================
  const {
    filteredNodes,
    filteredEdges: hierarchyFilteredEdges,
    canNavigateUp,
    navigateUp: originalNavigateUp,
    navigateToRoot: originalNavigateToRoot,
    navigateIntoState: originalNavigateIntoState,
    currentParentId,
  } = useHierarchyNavigation({
    allNodes: parsedData.nodes,
    allEdges: parsedData.edges,
  });

  // Update allNodesRef with original nodes (with parentId intact)
  allNodesRef.current = parsedData.nodes;

  // Keep the hierarchy index panel's tooltip data (editor-store) in sync
  // with the current node set, so it works from the toolbar without that
  // component needing direct access to the diagram's node graph.
  const setInitialChildByParent = useEditorStore((state) => state.setInitialChildByParent);
  React.useEffect(() => {
    setInitialChildByParent(buildInitialChildByParent(parsedData.nodes));
  }, [parsedData.nodes, setInitialChildByParent]);

  const focusTarget = useEditorStore((state) => state.focusTarget);
  const setFocusTarget = useEditorStore((state) => state.setFocusTarget);

  const navigateWithFitView = useCallback(
    (navigationFn: () => void) => {
      navigationFn();
      setTimeout(() => {
        fitView({
          padding: 0.3,
          includeHiddenNodes: false,
          minZoom: 0.5,
          maxZoom: 2,
          duration: 800,
        });
      }, 50);
    },
    [fitView]
  );

  const navigateUp = useCallback(
    () => navigateWithFitView(originalNavigateUp),
    [navigateWithFitView, originalNavigateUp]
  );

  const navigateToRoot = useCallback(
    () => navigateWithFitView(originalNavigateToRoot),
    [navigateWithFitView, originalNavigateToRoot]
  );

  const navigateIntoState = useCallback(
    (stateId: string) =>
      navigateWithFitView(() => originalNavigateIntoState(stateId)),
    [navigateWithFitView, originalNavigateIntoState]
  );

  // Handle a request (from the validation panel or the State Tree, via
  // editor-store) to navigate to and highlight a specific state/transition in
  // the diagram. A request made from another tab arrives while this component
  // is only just mounting and its async parse hasn't landed: keep the request
  // until it has (parsedData.nodes in the deps re-runs this), instead of
  // resolving against an empty node list and dropping it.
  React.useEffect(() => {
    if (!focusTarget) return;
    if (!hasParsedOnceRef.current) return;

    const resolution = resolveFocusTarget(
      allNodesRef.current,
      focusTarget.stateId,
      focusTarget.targetStateId
    );

    if (!resolution) {
      // No node for it, e.g. a parallel region (drawn as a column): open the
      // state the requester named instead (its parallel), or the top level.
      const fallback = focusTarget.fallbackEnterStateId;
      if (fallback !== undefined) {
        const enter = fallback ? resolveFocusTarget(allNodesRef.current, fallback) : null;
        navigateWithFitView(() => {
          originalNavigateToRoot();
          if (enter) {
            enter.ancestorIds.forEach((ancestorId) => originalNavigateIntoState(ancestorId));
            originalNavigateIntoState(toSafeNodeId(fallback as string));
          }
        });
        setSelectedTransitions(new Set());
        setActiveStates(new Set());
      }
      setFocusTarget(null);
      return;
    }

    navigateWithFitView(() => {
      originalNavigateToRoot();
      resolution.ancestorIds.forEach((ancestorId) => originalNavigateIntoState(ancestorId));
    });
    setSelectedTransitions(new Set());
    setActiveStates(resolution.highlightIds);
    setFocusTarget(null);
  }, [
    focusTarget,
    parsedData.nodes,
    navigateWithFitView,
    originalNavigateToRoot,
    originalNavigateIntoState,
    setFocusTarget,
  ]);

  // ==================== ADD ROOT STATE HANDLER ====================
  // Adds a <state> at the current hierarchy level. (A <final> is made by
  // ticking "Final State" in the State Actions panel — see checkCanMarkFinal.)
  const handleAddRootState = React.useCallback(() => {
    if (!onSCXMLChange || !scxmlContent) {
      console.error('Cannot add state: SCXML not available');
      return;
    }

    try {
      const parseResult = parserRef.current?.parse(scxmlContent);
      if (parseResult?.success && parseResult.data) {
        const scxmlDoc = parseResult.data;

        // Every direct child of a <parallel> is a region, so a state added
        // directly to it would become a new region column of its own — it's
        // added as a loose state instead (addLooseStateToParallel).
        const addLoose =
          !!currentParentId &&
          findElementById(scxmlDoc, currentParentId)?.tag === 'parallel';

        let newStateId = 'state_1';
        let counter = 1;
        const existingIds = collectExistingIds(scxmlDoc, parsedData.nodes);
        while (existingIds.has(newStateId)) {
          counter++;
          newStateId = `state_${counter}`;
        }
        let parentId: string | undefined = undefined;

        // Only set parentId if we're inside a specific parent (hierarchy navigation)
        // Otherwise leave it undefined to add at true root level
        if (currentParentId) {
          parentId = currentParentId;
        }

        let x = 100;
        let y = 100;

        if (parentId) {
          const childNodes = nodes.length;

          if (childNodes) {
            const cols = 4;
            const rowHeight = 120;
            const colWidth = 200;

            const existingPositions = nodes.map((n) => ({
              col: Math.floor((n.position?.x || 0) / colWidth),
              row: Math.floor(((n.position?.y || 0) - 100) / rowHeight),
            }));

            let found = false;
            for (let row = 0; row < 10 && !found; row++) {
              for (let col = 0; col < cols && !found; col++) {
                const occupied = existingPositions.some(
                  (p) => p.col === col && p.row === row
                );
                if (!occupied) {
                  x = 50 + col * colWidth;
                  y = 100 + row * rowHeight;
                  found = true;
                }
              }
            }
          } else {
            x = 50;
            y = 100;
          }
        } else {
          const rootNodes = nodes.filter((n) => !n.parentId);
          if (rootNodes.length > 0) {
            const maxX = Math.max(...rootNodes.map((n) => n.position.x));
            x = maxX + 200;
          }
        }

        // Check if this will be the initial state (parent has no children).
        // hasAnyChildren also counts <parallel> children — a plain
        // `!parentState.state` check alone would treat the root as empty
        // once its children have moved into __root_parallel, and would
        // spuriously mark this new sibling Initial too.
        let isInitial = false;
        if (parentId) {
          const parentState = findStateById(scxmlDoc, parentId);
          if (parentState && !hasAnyChildren(parentState)) {
            isInitial = true;
          }
        }

        // Calculate dimensions using the NodeDimensionCalculator
        // This accounts for the "Initial" tag width when isInitial is true
        const dimensions = nodeDimensionCalculator.calculateDimensions(
          newStateId,
          'simple',
          0,
          0,
          isInitial
        );

        const newState = createStateElement(newStateId);
        (newState as any)[
          '@_viz:xywh'
        ] = `${x},${y},${dimensions.width},${dimensions.height}`;

        // Set the state as initial if it's the first child
        if (isInitial && parentId) {
          const parentState = findStateById(scxmlDoc, parentId);
          if (parentState) {
            parentState['@_initial'] = newStateId;
          }
        }

        if (addLoose && parentId) {
          addLooseStateToParallel(scxmlDoc, parentId, newState);
        } else {
          addStateToDocument(scxmlDoc, newState, parentId);
        }

        const updatedSCXML = parserRef.current!.serialize(scxmlDoc, true);
        onSCXMLChange(updatedSCXML, 'structure');

        setTimeout(() => {
          fitView({
            padding: 0.3,
            includeHiddenNodes: false,
            minZoom: 0.5,
            maxZoom: 2,
            duration: 600,
          });
        }, 200);
      }
    } catch (error) {
      console.error('Failed to add new state:', error);
    }
  }, [
    scxmlContent,
    onSCXMLChange,
    parsedData?.nodes,
    currentParentId,
    nodes,
    fitView,
  ]);

  // ==================== COPY / PASTE SELECTION HANDLERS ====================
  const lastPastedClipboardRef = React.useRef<StateElement[] | null>(null);
  const pasteOffsetMultiplierRef = React.useRef(1);

  // Shared by Copy and Cut — copies the current selection into the state
  // clipboard without itself toasting, so Cut (which copies internally, then
  // deletes) can show a single "cut" toast instead of stacking a "copied"
  // toast on top of it. Returns how many states were copied.
  const copyActiveStatesToClipboard = useCallback(() => {
    if (!scxmlContent || activeStates.size === 0) return 0;
    const parseResult = parserRef.current?.parse(scxmlContent);
    if (!parseResult?.success || !parseResult.data) return 0;

    const clones: StateElement[] = [];
    // "Initial" is recorded on the *parent*, not on the state element being
    // cloned (see isMarkedInitial), so it has to be captured here — before
    // the source document is left behind — for paste to have any chance of
    // carrying it over onto the pasted copy.
    const initialIds = new Set<string>();
    const parallelIds = new Set<string>();
    const finalIds = new Set<string>();
    activeStates.forEach((id) => {
      const found = findElementById(parseResult.data as SCXMLDocument, id);
      if (found) {
        clones.push(JSON.parse(JSON.stringify(found.element)));
        if (found.tag === 'parallel') parallelIds.add(id);
        if (found.tag === 'final') finalIds.add(id);
        // A region of a parallel is always active — carry it over as
        // Initial too, so pasting 2+ regions makes the target a parallel.
        if (
          isMarkedInitial(parseResult.data as SCXMLDocument, id) ||
          isParallelRegion(parseResult.data as SCXMLDocument, id)
        ) {
          initialIds.add(id);
        }
      }
    });
    if (clones.length > 0) {
      useStateClipboardStore.getState().copy(clones, initialIds, parallelIds, finalIds);
      // Clear the selection so the Multi-Select Toolbar closes, matching
      // Cut/Delete's behavior of dismissing it once their action completes.
      setActiveStates(new Set());
    }
    return clones.length;
  }, [scxmlContent, activeStates]);

  const handleCopySelection = useCallback(() => {
    const count = copyActiveStatesToClipboard();
    if (count > 0) {
      showFeedback(count === 1 ? 'State copied.' : `${count} states copied.`, 'info');
    }
  }, [copyActiveStatesToClipboard, showFeedback]);

  const handlePasteClipboard = useCallback(() => {
    const { copied, copiedInitialIds, copiedParallelIds, copiedFinalIds } =
      useStateClipboardStore.getState();
    if (!copied || copied.length === 0 || !onSCXMLChange || !scxmlContent) return;

    const parseResult = parserRef.current?.parse(scxmlContent);
    if (!parseResult?.success || !parseResult.data) return;
    const scxmlDoc = parseResult.data as SCXMLDocument;
    const docBeforePaste = JSON.parse(JSON.stringify(scxmlDoc)) as SCXMLDocument;

    // A <parallel> can't hold a <final> directly (its children are regions),
    // so pasted finals go into the selected state's region — the same rule as
    // the "Add Final State" button. That includes a view whose regions live in
    // a transparent `__root_parallel` / `{id}__parallel`. Checked before
    // anything is mutated.
    let finalRegionId: string | undefined;
    const pastedFinalCount = copied.filter((s) => copiedFinalIds.has(s['@_id'])).length;
    if (pastedFinalCount > 0 && findParallelContext(scxmlDoc, currentParentId)) {
      const resolved = resolveFinalStateRegion(
        scxmlDoc,
        currentParentId,
        activeStates,
        pastedFinalCount
      );
      if ('error' in resolved) {
        showFeedback(resolved.error, 'warning');
        return;
      }
      finalRegionId = resolved.regionId;
    }

    if (copied !== lastPastedClipboardRef.current) {
      lastPastedClipboardRef.current = copied;
      pasteOffsetMultiplierRef.current = 1;
    } else {
      pasteOffsetMultiplierRef.current += 1;
    }
    const offset = 40 * pasteOffsetMultiplierRef.current;

    // "Initial" lives on the parent, not on the state itself (see
    // isMarkedInitial), so carrying it over from a copied/cut state that was
    // its old parent's Initial child means re-deriving the *new* parent's own
    // initial marking here — but only when that new parent has none of its
    // own yet, mirroring the same "container was empty, gets its first
    // dropped member for free" convention drag-to-reparent already uses
    // (see handleReparent below). Read before any clones are added, since
    // adding them is what would otherwise make this container look non-empty.
    const targetEntry = currentParentId ? findElementById(scxmlDoc, currentParentId) : null;
    const targetContainer = currentParentId ? targetEntry?.element ?? null : scxmlDoc.scxml;
    // A <parallel> takes no `initial` — every child is an always-active region.
    const targetIsParallel = targetEntry?.tag === 'parallel';
    const targetHadNoInitial =
      targetContainer && !targetIsParallel
        ? getInitialIds(targetContainer, currentParentId ? 'state' : 'root').size === 0
        : false;

    const existingIds = collectExistingIds(scxmlDoc, parsedData.nodes);
    const combinedIdMap = new Map<string, string>();
    const clones: StateElement[] = [];

    copied.forEach((state) => {
      const { clone, idMap } = cloneStateSubtreeWithFreshIds(state, existingIds, offset, offset);
      idMap.forEach((newId, oldId) => combinedIdMap.set(oldId, newId));
      clones.push(clone);
    });

    clones.forEach((clone, i) => {
      rewriteOrDropTransitions(clone, combinedIdMap);
      const copiedId = copied[i]['@_id'];
      const tag = copiedParallelIds.has(copiedId)
        ? 'parallel'
        : copiedFinalIds.has(copiedId)
          ? 'final'
          : 'state';
      const parentId = tag === 'final' && finalRegionId ? finalRegionId : currentParentId ?? undefined;
      addStateToDocument(scxmlDoc, clone, parentId, tag);
    });

    const carriedInitialIds = targetContainer
      ? resolveCarriedOverInitialIds(copied, copiedInitialIds, combinedIdMap, targetHadNoInitial)
      : [];
    if (targetContainer && !targetIsParallel && carriedInitialIds.length > 0) {
      // A multi-value @_initial here is deliberate, not just the single-id
      // case handleReparent covers — it's what lets the same "2+ distinct
      // Initial work trees" normalization pass that originally created a
      // Parallel State re-wrap it here too (see resolveCarriedOverInitialIds).
      (targetContainer as { '@_initial'?: string })['@_initial'] = carriedInitialIds.join(' ');
    }

    const nestingCheck = introducesNestedParallel(docBeforePaste, scxmlDoc);
    if (nestingCheck.blocked) {
      showFeedback(nestingCheck.reason || 'Parallel states cannot be nested.', 'warning');
      return;
    }

    const updatedSCXML = parserRef.current!.serialize(scxmlDoc, true);
    onSCXMLChange(updatedSCXML, 'structure');
    setActiveStates(new Set(clones.map((c) => c['@_id'])));
  }, [scxmlContent, onSCXMLChange, parsedData?.nodes, currentParentId, activeStates, showFeedback]);

  const handleCutSelection = useCallback(() => {
    if (activeStates.size === 0) return;
    const ids = Array.from(activeStates);
    const count = copyActiveStatesToClipboard();
    handleNodesChange(ids.map((id) => ({ id, type: 'remove' })));
    if (count > 0) {
      showFeedback(count === 1 ? 'State cut.' : `${count} states cut.`, 'info');
    }
  }, [activeStates, copyActiveStatesToClipboard, handleNodesChange, showFeedback]);

  // ==================== GROUP INTO COMPOSITE STATE ====================
  // One-click equivalent of adding a state and dragging the selection into it
  // (same transition rules as drag-to-nest — see groupStatesIntoComposite).
  const handleGroupSelection = useCallback(() => {
    if (!onSCXMLChange || !scxmlContent) return;
    const ids = Array.from(activeStates).filter((id) => !isNoteId(id));
    if (ids.length === 0) return;
    const parseResult = parserRef.current?.parse(scxmlContent);
    if (!parseResult?.success || !parseResult.data) return;
    const scxmlDoc = parseResult.data as SCXMLDocument;
    const docBefore = JSON.parse(JSON.stringify(scxmlDoc)) as SCXMLDocument;

    // The new state sits at the selection's top-left corner.
    const selectedNodes = nodesRef.current.filter((n) => ids.includes(n.id));
    const x = selectedNodes.length ? Math.min(...selectedNodes.map((n) => n.position.x)) : 100;
    const y = selectedNodes.length ? Math.min(...selectedNodes.map((n) => n.position.y)) : 100;

    const result = groupStatesIntoComposite(scxmlDoc, ids, { extraNodes: parsedData.nodes });
    if (!result.ok) {
      showFeedback(result.error, 'warning');
      return;
    }
    const composite = findStateById(scxmlDoc, result.compositeId);
    if (composite) {
      const isInitial = isMarkedInitial(scxmlDoc, result.compositeId);
      const { width, height } = nodeDimensionCalculator.calculateDimensions(
        result.compositeId,
        'compound',
        0,
        0,
        isInitial
      );
      (composite as any)['@_viz:xywh'] = `${Math.round(x)},${Math.round(y)},${width},${height}`;
    }

    const nestingCheck = introducesNestedParallel(docBefore, scxmlDoc);
    if (nestingCheck.blocked) {
      showFeedback(nestingCheck.reason || 'Parallel states cannot be nested.', 'warning');
      return;
    }

    const updatedSCXML = parserRef.current!.serialize(scxmlDoc, true);
    onSCXMLChange(updatedSCXML, 'structure');
    setActiveStates(new Set([result.compositeId]));

    const notice = describeRemovedTransitions(result.removedTransitions);
    if (notice) {
      showFeedback(notice, 'warning', { durationMs: 10000 });
    } else {
      showFeedback(
        `Grouped ${ids.length} state${ids.length === 1 ? '' : 's'} into '${result.compositeId}'. Double-click it to rename.`,
        'info'
      );
    }
  }, [activeStates, scxmlContent, onSCXMLChange, parsedData?.nodes, showFeedback]);

  // ==================== DRAG-TO-NEST ====================
  const handleReparent = useCallback(
    (stateIds: string[], targetParentId: string | undefined) => {
      if (!onSCXMLChange || !scxmlContent) return;
      const parseResult = parserRef.current?.parse(scxmlContent);
      if (!parseResult?.success || !parseResult.data) return;
      const scxmlDoc = parseResult.data as SCXMLDocument;
      // A <final> can't contain child states
      if (targetParentId && isFinalState(scxmlDoc, targetParentId)) return;
      const docBeforeMove = JSON.parse(JSON.stringify(scxmlDoc)) as SCXMLDocument;
      // Hierarchy before the move, so transitions the move breaks can be told apart
      // from ones that were already cross-level (#81).
      const parentsBefore = buildStateParentMap(scxmlDoc);
      const targetIsParallel =
        !!targetParentId && findElementById(scxmlDoc, targetParentId)?.tag === 'parallel';

      const movedIds: string[] = [];
      stateIds.forEach((id) => {
        if (id === targetParentId) return;
        // A <parallel> can't hold a <final> directly — it would vanish from
        // the diagram (computeDropTarget already rejects this drop).
        if (targetIsParallel && isFinalState(scxmlDoc, id)) return;
        if (targetParentId && isDescendantOf(scxmlDoc, targetParentId, id)) return;
        const detached = detachElementFromParent(scxmlDoc, id);
        if (!detached) return;
        addStateToDocument(scxmlDoc, detached.element, targetParentId, detached.tag);
        movedIds.push(id);

        if (targetParentId) {
          // A <parallel> takes no `initial` — every child is an always-active region.
          const newParentEntry = findElementById(scxmlDoc, targetParentId);
          const newParent = newParentEntry?.tag === 'state' ? newParentEntry.element : null;
          if (newParent && !newParent['@_initial']) {
            const children = [
              ...(Array.isArray(newParent.state) ? newParent.state : newParent.state ? [newParent.state] : []),
              ...(Array.isArray((newParent as any).parallel)
                ? (newParent as any).parallel
                : (newParent as any).parallel
                  ? [(newParent as any).parallel]
                  : []),
            ];
            if (children.length === 1) {
              newParent['@_initial'] = children[0]['@_id'];
            }
          }
        }
      });

      if (movedIds.length === 0) return;
      const nestingCheck = introducesNestedParallel(docBeforeMove, scxmlDoc);
      if (nestingCheck.blocked) {
        showFeedback(nestingCheck.reason || 'Parallel states cannot be nested.', 'warning');
        return;
      }

      // Transitions between a moved state and one left outside would now span
      // hierarchy levels — hidden on the canvas but still in the document. Remove
      // them and say which; Undo restores them.
      const removedTransitions = fixTransitionsAfterReparent(scxmlDoc, movedIds, parentsBefore);

      const updatedSCXML = parserRef.current!.serialize(scxmlDoc, true);
      onSCXMLChange(updatedSCXML, 'structure');
      setActiveStates(new Set());

      const notice = describeRemovedTransitions(removedTransitions);
      if (notice) {
        // Lists transitions by name, so give it time to be read (still dismissable).
        showFeedback(notice, 'warning', { durationMs: 10000 });
      }
    },
    [scxmlContent, onSCXMLChange, showFeedback]
  );

  const rectsOverlap = (
    a: { x: number; y: number; width: number; height: number },
    b: { x: number; y: number; width: number; height: number }
  ) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

  const handleNodeDragStart = useCallback(
    (_event: React.MouseEvent, node: Node, draggedNodes: Node[]) => {
      // Dragging a Parallel State wrapper moves its member states as a
      // group (see expandWrapperPositionChanges) — track those member ids
      // instead of the wrapper's own synthetic id, so drop-target/reparent
      // detection below (which drag-to-nests INTO another state) is either
      // skipped entirely (the wrapper itself is never a valid drop target,
      // per handleNodeDrag below) or, if it ever runs, reasons about the
      // real states being moved rather than a node with no SCXML element of
      // its own to reparent.
      const memberIds = (node.data as any)?.memberIds as string[] | undefined;
      draggingNodeIdsRef.current = memberIds
        ? memberIds
        : (draggedNodes.length > 0 ? draggedNodes : [node]).map((n) => n.id);
    },
    []
  );

  // React Flow drags a multi-node selection via a SEPARATE overlay element
  // (`.react-flow__nodesselection-rect`, shown once 2+ nodes are selected)
  // rather than through any individual node — that overlay fires its own
  // onSelectionDragStart/onSelectionDrag/onSelectionDragStop props, distinct
  // from onNodeDragStart/onNodeDrag/onNodeDragStop. Without wiring those too,
  // dragging a marquee-selected group silently does nothing on the first
  // attempt (the mousedown lands on the overlay, not a node, so none of the
  // onNodeDrag* handlers below ever fire) until the selection is lost some
  // other way and a subsequent drag happens to target a single node instead.
  // Both paths share the same drop-target detection, factored out here.
  const computeDropTarget = useCallback(
    (draggedRect: { x: number; y: number; width: number; height: number }) => {
      const candidate = nodes.find((n) => {
        if (draggingNodeIdsRef.current.includes(n.id) || isNoteId(n.id)) return false;
        const rect = { x: n.position.x, y: n.position.y, width: n.width || 120, height: n.height || 60 };
        return rectsOverlap(draggedRect, rect);
      });

      if (!candidate || !scxmlContent) {
        setDropTargetId((prev) => (prev === null ? prev : null));
        return;
      }

      const parseResult = parserRef.current?.parse(scxmlContent);
      if (!parseResult?.success || !parseResult.data) {
        setDropTargetId(null);
        return;
      }
      const scxmlDoc = parseResult.data as SCXMLDocument;
      const invalid =
        candidate.type !== 'scxmlState' ||
        // A <final> can't contain child states
        isFinalState(scxmlDoc, candidate.id) ||
        // ...and a <parallel> can't hold a <final> directly (only regions)
        (findElementById(scxmlDoc, candidate.id)?.tag === 'parallel' &&
          draggingNodeIdsRef.current.some((id) => isFinalState(scxmlDoc, id))) ||
        draggingNodeIdsRef.current.includes(candidate.id) ||
        draggingNodeIdsRef.current.some((id) => isDescendantOf(scxmlDoc, candidate.id, id));

      setDropTargetId(invalid ? null : candidate.id);
    },
    [nodes, scxmlContent]
  );

  const handleNodeDrag = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      // Dragging a Parallel State wrapper moves its group of member states —
      // it's never itself a valid drag-to-nest source (it has no SCXML
      // element of its own to reparent), so skip drop-target detection
      // entirely rather than have the wrapper's own (huge) bounding box
      // spuriously match whatever member node it happens to overlap.
      if ((node.data as any)?.isParallelGroupWrapper) return;
      computeDropTarget({
        x: node.position.x,
        y: node.position.y,
        width: node.width || 120,
        height: node.height || 60,
      });
    },
    [computeDropTarget]
  );

  const handleSelectionDragStart = useCallback(
    (_event: React.MouseEvent, draggedNodes: Node[]) => {
      draggingNodeIdsRef.current = draggedNodes.map((n) => n.id);
    },
    []
  );

  const handleSelectionDrag = useCallback(
    (_event: React.MouseEvent, draggedNodes: Node[]) => {
      if (draggedNodes.length === 0) return;
      const lefts = draggedNodes.map((n) => n.position.x);
      const tops = draggedNodes.map((n) => n.position.y);
      const rights = draggedNodes.map((n) => n.position.x + (n.width || 120));
      const bottoms = draggedNodes.map((n) => n.position.y + (n.height || 60));
      const left = Math.min(...lefts);
      const top = Math.min(...tops);
      computeDropTarget({
        x: left,
        y: top,
        width: Math.max(...rights) - left,
        height: Math.max(...bottoms) - top,
      });
    },
    [computeDropTarget]
  );

  const justReparentedIdsRef = React.useRef<Set<string>>(new Set());

  const handleNodeDragStop = useCallback(() => {
    if (dropTargetId) {
      justReparentedIdsRef.current = new Set(draggingNodeIdsRef.current);
      handleReparent(draggingNodeIdsRef.current, dropTargetId);
    }
    setDropTargetId(null);
    draggingNodeIdsRef.current = [];
  }, [dropTargetId, handleReparent]);

  const handleAddNote = React.useCallback(() => {
    if (!onSCXMLChange || !scxmlContent) {
      console.error('Cannot add note: SCXML not available');
      return;
    }

    try {
      const noteId = `${VISUAL_METADATA_CONSTANTS.NOTE.ID_PREFIX}${uuidv4().slice(0, 8)}`;

      // Place to the right of nodes already visible at the current
      // hierarchy level (root, or whichever state we've navigated into).
      // `nodes` only ever holds the currently displayed level's nodes.
      let x = 100;
      let y = 100;
      if (nodes.length > 0) {
        const maxX = Math.max(
          ...nodes.map((n) => n.position.x + (n.width || 160))
        );
        x = maxX + 100;
      }

      const { AddNoteCommand } = require('@/lib/commands');
      // currentParentId is set when the user has drilled into a state; the
      // note is stored as a child of that state so it only appears there.
      const command = new AddNoteCommand(
        noteId,
        x,
        y,
        '',
        currentParentId || undefined
      );
      const result = command.execute(scxmlContent);

      if (result.success) {
        onSCXMLChange(result.newContent, 'structure');

        setTimeout(() => {
          fitView({
            padding: 0.3,
            includeHiddenNodes: false,
            minZoom: 0.5,
            maxZoom: 2,
            duration: 600,
          });
        }, 200);
      } else {
        console.error('Failed to add note:', result.error);
      }
    } catch (error) {
      console.error('Failed to add note:', error);
    }
  }, [scxmlContent, onSCXMLChange, nodes, fitView, currentParentId]);

  // ==================== NODE ENHANCEMENTS ====================
  const nodeEnhancements = React.useMemo(() => {
    const enhancements = new Map();

    filteredNodes.forEach((node) => {
      const isActive = activeStates.has(node.id);
      const visualMetadata = metadataManagerRef.current?.getVisualMetadata(
        node.id
      );
      const updatedVisualStyles = computeVisualStyles(
        visualMetadata,
        node.data?.stateType || 'simple',
        isActive,
        false
      );

      enhancements.set(node.id, {
        data: {
          ...node.data,
          isActive,
          visualStyles: updatedVisualStyles,
          // Preserve all callback functions
          onNavigateInto: node.data?.onNavigateInto,
          onResize: node.data?.onResize,
          onLabelChange: node.data?.onLabelChange,
          onStateTypeChange: node.data?.onStateTypeChange,
          onActionsChange: node.data?.onActionsChange,
          onDelete: node.data?.onDelete,
          onTextChange: node.data?.onTextChange,
        },
        style: {
          ...node.style,
        },
        // Sync React Flow's selected property with our activeStates
        selected: activeStates.has(node.id),
      });
    });

    return enhancements;
  }, [filteredNodes, activeStates]);

  const enhancedNodes = React.useMemo(() => {
    return filteredNodes.map((node) => {
      const enhancement = nodeEnhancements.get(node.id);
      return {
        ...node,
        data: enhancement ? enhancement.data : node.data,
        style: enhancement ? enhancement.style : node.style,
        selected: enhancement ? enhancement.selected : false,
      };
    });
  }, [filteredNodes, nodeEnhancements]);

  // ==================== EDGE FILTERING ====================
  const displayFilteredEdges = React.useMemo(() => {
    const applySelectionStyles = (edge: Edge) => {
      const isSelected = selectedTransitions.has(edge.id);
      // Threaded through edge data so SCXMLTransitionEdge can derive its own
      // theme-aware selection shadow without each edge instance running its
      // own useIsDark()/MutationObserver.
      const data = { ...edge.data, canvasDark };
      if (isSelected) {
        const existingMarker = (edge.markerEnd as any) || {
          type: MarkerType.ArrowClosed,
          color: '#6b7280',
        };

        // Determine selection color based on edge type
        const selectionColor = getTransitionColor(edge.data?.condition, edge.data?.event);
        // Dark canvas needs a lighter/brighter glow to read as a shadow;
        // light canvas needs a darker one — matches the edge label's shadow.
        const selectionShadowColor = canvasDark
          ? 'rgba(255, 255, 255, 0.45)'
          : 'rgba(0, 0, 0, 0.55)';
        return {
          ...edge,
          data,
          selected: true, // CRITICAL: This prop enables waypoint handles to show
          style: {
            ...edge.style,
            stroke: selectionColor,
            strokeWidth: 3,
            filter: `drop-shadow(0 0 4px ${selectionShadowColor})`,
          },
          animated: false,
          // markerEnd: {
          //   type: MarkerType.ArrowClosed,
          //   color: selectionColor,
          //   width: 20,
          //   height: 20,
          // },
          selectable: true,
          focusable: true,
        };
      }
      return {
        ...edge,
        data,
        selected: false,
        selectable: true,
        focusable: true,
      };
    };

    return hierarchyFilteredEdges
      .filter((edge) => true)
      .map((edge) => applySelectionStyles(edge));
  }, [hierarchyFilteredEdges, activeStates, selectedTransitions, canvasDark]);

  // Pooled across every currently-visible Parallel State wrapper node —
  // ParallelRegionDividerOverlay draws one full-height line per gap,
  // independent of any single group's own bounding box. Recomputed from the
  // live `nodes` array (not read off a wrapper's stale data.dividerLines)
  // so a divider tracks a member drag in real time instead of lagging until
  // some unrelated event (e.g. deselecting) happens to resync nodes from a
  // fresh SCXML re-parse — see computeLiveParallelDividerXs.
  const parallelDividerXs = React.useMemo(() => computeLiveParallelDividerXs(nodes), [nodes]);

  // Expose this canvas to the toolbar's "Export PDF" action. Getters read
  // refs so the registered source stays valid while the export navigates
  // through hierarchy levels (which re-renders this component).
  const parallelDividerXsRef = React.useRef(parallelDividerXs);
  parallelDividerXsRef.current = parallelDividerXs;
  const setDiagramExportSource = useDiagramExportStore((state) => state.setSource);
  React.useEffect(() => {
    setDiagramExportSource({
      isReady: () => exportReadyRef.current,
      getViewportElement: () =>
        reactFlowWrapperRef.current?.querySelector<HTMLElement>('.react-flow__viewport') ?? null,
      getAllNodes: () => allNodesRef.current,
      getEdgeCount: () => getEdges().length,
      getDividerXs: () => parallelDividerXsRef.current,
      clearSelection: () => {
        setActiveStates(new Set());
        setSelectedTransitions(new Set());
        setSelectedEdgeForEdit(null);
        setSelectedStateForActions(null);
        setHoveredEdge(null);
      },
    });
    return () => setDiagramExportSource(null);
  }, [setDiagramExportSource, getEdges]);

  // Applies the latest parsed SCXML (enhancedNodes/hierarchyFilteredEdges)
  // to the live `nodes`/`edges` state — the same application the main
  // resync effect below performs, extracted so it can also be invoked as a
  // one-shot retry once isUpdatingPositionRef reopens (see
  // applyLatestEnhancedNodesRef's declaration for why that retry exists).
  // Safe to call redundantly: if nothing changed since the last apply,
  // React bails the resulting state updates out as no-ops.
  const applyLatestEnhancedNodes = React.useCallback(() => {
    if (draggingNodeIdsRef.current.length > 0) return;
    if (enhancedNodes.length === 0 && !hasParsedOnceRef.current) return;

    setNodes(enhancedNodes);
    const selectableEdges = hierarchyFilteredEdges.map((edge) => ({
      ...edge,
      selectable: true,
      focusable: true,
    }));
    setEdges(selectableEdges);
    pendingNodeInternalsUpdateRef.current = true;
  }, [enhancedNodes, hierarchyFilteredEdges, setNodes, setEdges]);

  applyLatestEnhancedNodesRef.current = applyLatestEnhancedNodes;

  // ==================== EFFECTS ====================
  // Set node delete handler ref
  React.useEffect(() => {
    handleNodeDeleteRef.current = handleNodeDelete;
  }, [handleNodeDelete]);

  // Initialize nodes and edges when SCXML content changes or when enhanced nodes update
  React.useEffect(() => {
    const contentChanged = scxmlContent !== previousScxmlRef.current;

    if (contentChanged) {
      if (positionUpdateTimeoutRef.current) {
        clearTimeout(positionUpdateTimeoutRef.current);
        positionUpdateTimeoutRef.current = null;
      }
      lastPositionUpdateRef.current.clear();
      previousScxmlRef.current = scxmlContent;
    }

    // Always update nodes when:
    // 1. Coming from history (undo/redo) — unconditional, even if a node
    //    drag happens to be in flight (mouse still down): an undo/redo must
    //    never be silently dropped waiting for a drag to end, since nothing
    //    re-triggers this effect once draggingNodeIdsRef (a plain ref, not a
    //    reactive dependency) later empties out. OR
    // 2. Not currently updating positions from a drag operation, AND no node
    //    drag gesture is in progress (mouse still down, tracked via
    //    draggingNodeIdsRef — see drag-to-nest below): enhancedNodes' positions
    //    come from parsedData (the last-committed SCXML), not the live drag
    //    position, so firing this effect mid-drag for a non-history reason
    //    (e.g. a drop-target highlight change) would snap the dragged node(s)
    //    back to their pre-drag position while the user is still dragging.
    //    (The drop-target highlight itself is applied via a separate,
    //    position-preserving effect further below, specifically to avoid
    //    routing through this resync.)
    // This runs whenever enhancedNodes changes (which happens after parsing).
    if (
      (isUpdatingFromHistory ||
        (!isUpdatingPositionRef.current && draggingNodeIdsRef.current.length === 0)) &&
      (enhancedNodes.length > 0 || hasParsedOnceRef.current)
    ) {
      if (historyActionType === 'node-resize') {
        setNodes([]);
        setEdges([]);
      } else {
        setNodes(enhancedNodes);

        const selectableEdges = hierarchyFilteredEdges.map((edge) => ({
          ...edge,
          selectable: true,
          focusable: true,
        }));
        setEdges(selectableEdges);

        // Node dimensions can change as a side effect of a full re-parse
        // (e.g. the "Initial" badge resizing a node, or a label edit
        // changing its calculated width) without going through the
        // interactive NodeResizer drag path — the only case ReactFlow
        // automatically re-measures handle positions for. Without this,
        // edges render against stale handle coordinates and visually
        // disconnect from the node. Flag it for the effect below, which
        // fires once this nodes update has actually committed and painted.
        pendingNodeInternalsUpdateRef.current = true;
      }
    }
  }, [
    scxmlContent,
    enhancedNodes,
    hierarchyFilteredEdges,
    setNodes,
    setEdges,
    isUpdatingFromHistory,
  ]);

  // Reflect the current drag-to-nest drop target directly onto the live
  // `nodes` state's `data.isDropTarget`, deliberately NOT routed through
  // nodeEnhancements/enhancedNodes above: that path feeds the resync effect
  // just above, which replaces node positions from parsedData (the last
  // COMMITTED SCXML) — firing that mid-drag would snap the actively-dragged
  // node back to its pre-drag position on every hover-target change, since
  // parsedData doesn't reflect the live, uncommitted drag position. This
  // effect instead uses the functional setNodes form, which always starts
  // from the latest live node state (including in-flight drag positions),
  // and only ever touches the `isDropTarget` field.
  React.useEffect(() => {
    setNodes((nds) => {
      let changed = false;
      const next = nds.map((n) => {
        const isDropTarget = n.id === dropTargetId;
        if (Boolean((n.data as any)?.isDropTarget) === isDropTarget) {
          return n;
        }
        changed = true;
        return { ...n, data: { ...n.data, isDropTarget } };
      });
      return changed ? next : nds;
    });
  }, [dropTargetId, setNodes]);

  // Runs strictly after the `nodes` state update above has committed and
  // React has painted the new (possibly resized) node — see the flag's
  // comment at its declaration for why this doesn't run on every drag frame.
  React.useEffect(() => {
    if (!pendingNodeInternalsUpdateRef.current) return;
    pendingNodeInternalsUpdateRef.current = false;
    nodes.forEach((node) => updateNodeInternals(node.id));
  }, [nodes, updateNodeInternals]);

  // Sync nodes with hierarchy navigation changes
  // This effect preserves node positions during hierarchy navigation,
  // but should NOT run when updating from history (undo/redo)
  React.useEffect(() => {
    const didNavigate = currentParentId !== previousParentIdForResyncRef.current;
    previousParentIdForResyncRef.current = currentParentId;

    // Skip this effect when updating from history - let the previous effect handle it
    if (isUpdatingFromHistory) {
      return;
    }

    // This effect exists to stop drilling into/out of a state from resetting
    // everyone's on-screen position back to enhancedNodes' freshly-computed
    // layout — only relevant when currentParentId itself just changed. It
    // also re-runs on every ordinary content edit, though, since enhancedNodes
    // is a dependency (a new array reference on every reparse); when that's
    // why it fired, skip entirely and let the effect above's setNodes
    // (enhancedNodes) stand — otherwise a layout pass that legitimately moves
    // an EXISTING node (e.g. separateParallelRegions pulling a Parallel
    // State's regions apart) gets its new position silently overwritten back
    // to the node's last on-screen spot here.
    if (!didNavigate) {
      return;
    }

    setNodes((currentNodes) => {
      if (enhancedNodes.length === 0) {
        // Clear nodes when navigating into an empty state
        return [];
      }

      const currentPositions = new Map(
        currentNodes.map((node) => [node.id, node.position])
      );

      return enhancedNodes.map((node) => {
        const currentPosition = currentPositions.get(node.id);
        return {
          ...node,
          position: currentPosition || node.position,
        };
      });
    });
  }, [currentParentId, enhancedNodes, setNodes, isUpdatingFromHistory]);

  // Auto-fit view when hierarchy level changes
  React.useEffect(() => {
    if (filteredNodes.length > 0) {
      const timeoutId = setTimeout(() => {
        if (!isUpdatingPositionRef.current) {
          fitView({
            padding: 0.3,
            includeHiddenNodes: false,
            minZoom: 0.5,
            maxZoom: 2,
            duration: 800,
          });
        } else {
          const retryTimeoutId = setTimeout(() => {
            fitView({
              padding: 0.3,
              includeHiddenNodes: false,
              minZoom: 0.5,
              maxZoom: 2,
              duration: 800,
            });
          }, 300);
          return () => clearTimeout(retryTimeoutId);
        }
      }, 150);
      return () => clearTimeout(timeoutId);
    }
  }, [currentParentId, fitView, filteredNodes.length]);

  // Handle keyboard events for edge deletion
  React.useEffect(() => {
    if (isReadOnly()) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Delete' && !activePanel && selectedTransitions.size > 0) {
        event.preventDefault();
        const edgeId = Array.from(selectedTransitions)[0];
        handleEdgesChange([{ id: edgeId, type: 'remove' }]);
      }
      if (event.key === 'Delete' && !activePanel && activeStates.size > 0) {
        event.preventDefault();
        const stateId = Array.from(activeStates);
        handleNodesChange(stateId.map((id) => ({ id, type: 'remove' })));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedTransitions, handleEdgesChange, activeStates, handleNodesChange]);

  // Handle Ctrl/Cmd+C / Ctrl/Cmd+V for copy/paste of selected states
  React.useEffect(() => {
    // Paste inserts states; cut deletes them.
    if (isReadOnly()) return;
    const isTextInputFocused = () => {
      const el = document.activeElement;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable;
    };

    const handleCopyPasteKeys = (event: KeyboardEvent) => {
      if (isTextInputFocused()) return;
      const isMod = event.ctrlKey || event.metaKey;
      if (!isMod) return;

      if (event.key === 'c' && activeStates.size > 0) {
        event.preventDefault();
        handleCopySelection();
      } else if (event.key === 'x' && activeStates.size > 0) {
        event.preventDefault();
        handleCutSelection();
      } else if (event.key === 'v') {
        event.preventDefault();
        handlePasteClipboard();
      }
    };

    window.addEventListener('keydown', handleCopyPasteKeys);
    return () => window.removeEventListener('keydown', handleCopyPasteKeys);
  }, [activeStates, handleCopySelection, handleCutSelection, handlePasteClipboard]);

  // Cleanup timeout on unmount
  React.useEffect(() => {
    return () => {
      if (positionUpdateTimeoutRef.current) {
        clearTimeout(positionUpdateTimeoutRef.current);
      }
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
      }
      if (clickTimeoutRef.current) {
        clearTimeout(clickTimeoutRef.current);
      }
    };
  }, []);
  // ==================== RENDER ====================
  return (
    <div className='h-full w-full flex'>
      {/* Diagram area */}
      <div className='flex-1 bg-base flex flex-col relative overflow-hidden'>
        {/* Edge hover tooltip */}
        {hoveredEdge && (
          <div
            className='fixed z-[10000] pointer-events-none'
            style={{
              left: hoveredEdge.x + 10,
              top: hoveredEdge.y + 10,
            }}
          >
            <div className='bg-gray-900 text-white text-xs px-3 py-2 rounded-md shadow-lg max-w-xs break-words'>
              {hoveredEdge.fullLabel}
            </div>
          </div>
        )}

        <div ref={reactFlowWrapperRef} className='flex-1 relative'>
          <ReactFlow
            nodes={nodes}
            edges={displayFilteredEdges}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onReconnect={onReconnect}
            onReconnectStart={onReconnectStart}
            onReconnectEnd={onReconnectEnd}
            onNodeClick={(event, node) =>
              handleStateClick(node.id, event, node.type)
            }
            onSelectionStart={handleSelectionStart}
            onSelectionEnd={handleSelectionEnd}
            onNodeDragStart={handleNodeDragStart}
            onNodeDrag={handleNodeDrag}
            onNodeDragStop={handleNodeDragStop}
            onSelectionDragStart={handleSelectionDragStart}
            onSelectionDrag={handleSelectionDrag}
            onSelectionDragStop={handleNodeDragStop}
            onNodeDoubleClick={(event, node) => {
              event.stopPropagation();
              // Double-click starts a rename / note text edit.
              if (isReadOnly()) return;
              const nodeElement = nodes.find((n) => n.id === node.id);
              if (
                nodeElement?.data?.onLabelChange ||
                nodeElement?.type === 'scxmlNote'
              ) {
                setNodes((nds) =>
                  nds.map((n) => {
                    if (n.id === node.id) {
                      return {
                        ...n,
                        data: {
                          ...n.data,
                          isEditing: true,
                        },
                      };
                    }
                    return n;
                  })
                );
              }
            }}
            onEdgeClick={handleEdgeClick}
            onEdgeMouseEnter={handleEdgeMouseEnter}
            onEdgeMouseLeave={handleEdgeMouseLeave}
            onPaneClick={() => {
              setSelectedEdgeForEdit(null);
              setSelectedTransitions(new Set());
              setSelectedStateForActions(null);
              setActiveStates(new Set());
              setActivePanel(null);
            }}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView={true}
            fitViewOptions={{
              padding: 0.3,
              includeHiddenNodes: false,
              minZoom: 0.5,
              maxZoom: 2,
            }}
            attributionPosition='bottom-left'
            className='bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-900 dark:to-slate-950'
            minZoom={0.2}
            maxZoom={4}
            defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
            nodesDraggable={!isReadOnly()}
            nodesConnectable={!isReadOnly()}
            elementsSelectable={!isReadOnly()}
            deleteKeyCode={isReadOnly() || activePanel === 'validation' ? null : ['Delete']}
            connectionLineType={ConnectionLineType.SmoothStep}
            connectionMode={ConnectionMode.Loose}
            connectionRadius={2}
            reconnectRadius={20}
            edgesUpdatable={!isReadOnly()}
            edgesFocusable={true}
            elevateEdgesOnSelect={true}
            elevateNodesOnSelect={false}
            zoomOnScroll={true}
            zoomOnPinch={true}
            panOnScroll={false}
            panOnDrag={true}
            zoomOnDoubleClick={false}
            selectionKeyCode={isReadOnly() ? null : ['Control', 'Meta']}
          >
            {/* Global SVG definitions for arrows */}
            <svg style={{ position: 'absolute', width: 0, height: 0 }}>
              <defs>
                <marker
                  id='arrow-marker'
                  viewBox='0 0 20 20'
                  refX='20'
                  refY='10'
                  markerWidth='10'
                  markerHeight='10'
                  orient='auto'
                >
                  <path d='M 2 2 L 18 10 L 2 18 L 7 10 Z' fill='currentColor' />
                </marker>
                <marker
                  id='arrow-marker-selected'
                  viewBox='0 0 20 20'
                  refX='20'
                  refY='10'
                  markerWidth='12'
                  markerHeight='12'
                  orient='auto'
                >
                  <path d='M 2 2 L 18 10 L 2 18 L 7 10 Z' fill={EVENT_TRANSITION_COLOR} />
                </marker>
              </defs>
            </svg>
            <Background
              color={canvasDark ? '#3f3f46' : '#cbd5e1'}
              gap={20}
              size={1}
              variant={BackgroundVariant.Dots}
            />
            <Controls
              position='bottom-left'
              showZoom={true}
              showFitView={true}
              // The lock toggle would switch dragging/connecting/selecting back on.
              showInteractive={!isReadOnly()}
            >
              {!isReadOnly() && (
                <>
                  <ControlButton
                    onClick={() => handleAddRootState()}
                    title='Add State'
                    aria-label='Add State'
                    className='text-muted hover:text-default'
                  >
                    S
                  </ControlButton>
                  <ControlButton
                    onClick={handleAddNote}
                    title='Add Note'
                    aria-label='Add Note'
                    className='text-muted hover:text-default'
                  >
                    N
                  </ControlButton>
                </>
              )}
            </Controls>
            <MiniMap
              position='bottom-right'
              nodeStrokeColor='#64748b'
              nodeColor='#f8fafc'
              nodeBorderRadius={12}
              maskColor='rgba(0, 0, 0, 0.05)'
              className='bg-white/90 border border-slate-200 rounded-lg shadow-sm'
            />
          </ReactFlow>
          <ParallelRegionDividerOverlay dividerXs={parallelDividerXs} />
          <InitialGroupConflictBanner
            message={connectionBlockedMessage}
            onDismiss={() => setConnectionBlockedMessage(null)}
          />
          {!isReadOnly() && activeStates.size >= 1 && (
            <MultiSelectToolbar
              count={activeStates.size}
              onCopy={handleCopySelection}
              onCut={handleCutSelection}
              onGroup={handleGroupSelection}
              onDelete={() => {
                const ids = Array.from(activeStates);
                handleNodesChange(ids.map((id) => ({ id, type: 'remove' })));
              }}
            />
          )}
        </div>
      </div>

      {/* Transition panel */}
      {selectedEdgeForEdit && activePanel === 'transition' && isReadOnly() && (
        <TransitionViewPanel
          key={selectedEdgeForEdit.id}
          edgeId={selectedEdgeForEdit.id}
          source={selectedEdgeForEdit.source}
          target={selectedEdgeForEdit.target}
          event={selectedEdgeForEdit.event}
          cond={selectedEdgeForEdit.cond}
          scxmlContent={scxmlContent}
          entryActions={nodes.find((n) => n.id === selectedEdgeForEdit.source)?.data.entryActions ?? []}
          onClose={() => {
            setSelectedEdgeForEdit(null);
            setSelectedTransitions(new Set());
            setActivePanel(null);
          }}
        />
      )}
      {selectedEdgeForEdit && activePanel === 'transition' && !isReadOnly() && (
        <TransitionPanel
          key={selectedEdgeForEdit.id}
          edgeId={selectedEdgeForEdit.id}
          source={selectedEdgeForEdit.source}
          target={selectedEdgeForEdit.target}
          event={selectedEdgeForEdit.event}
          cond={selectedEdgeForEdit.cond}
          scxmlContent={scxmlContent}
          entryActions={nodes.find((n) => n.id === selectedEdgeForEdit.source)?.data.entryActions ?? []}
          exitActions={nodes.find((n) => n.id === selectedEdgeForEdit.source)?.data.exitActions ?? []}
          onApply={handleTransitionApply}
          onClose={() => {
            setSelectedEdgeForEdit(null);
            setSelectedTransitions(new Set());
            setActivePanel(null);
          }}
        />
      )}

      {/* State Actions side panel */}
      <StateActionsPanel
        isVisible={selectedStateForActions !== null && activePanel === 'stateActions'}
        onClose={() => {
          setSelectedStateForActions(null);
          setActiveStates(new Set());
          setActivePanel(null);
        }}
        stateId={selectedStateForActions?.id ?? ''}
        entryActions={selectedStateForActions?.entryActions ?? []}
        exitActions={selectedStateForActions?.exitActions ?? []}
        internalEventActions={selectedStateForActions?.internalEventActions ?? []}
        scxmlContent={scxmlContent}
        stateType={selectedStateForActions?.stateType ?? 'simple'}
        isInitial={selectedStateForActions?.isInitial ?? false}
        canMarkInitial={selectedStateForActions?.canMarkInitial ?? true}
        isParallelRegion={selectedStateForActions?.isParallelRegion ?? false}
        onToggleInitial={() => {
          if (selectedStateForActions) {
            handleToggleInitialState(selectedStateForActions.id);
          }
        }}
        canMarkFinal={finalCheck?.allowed ?? false}
        finalBlockedReason={finalCheck && !finalCheck.allowed ? finalCheck.reason : undefined}
        onToggleFinal={() => {
          if (selectedStateForActions) {
            handleToggleFinalState(selectedStateForActions.id);
          }
        }}
        onApply={(entryActions, exitActions) => {
          if (selectedStateForActions) {
            handleNodeActionsChange(
              selectedStateForActions.id,
              mergeHiddenActions(entryActions, selectedStateForActions.hiddenEntryActions),
              mergeHiddenActions(exitActions, selectedStateForActions.hiddenExitActions),
            );
          }
        }}
        onApplyReactions={(actions) => {
          if (selectedStateForActions) {
            handleNodeInternalEventsChange(selectedStateForActions.id, actions);
          }
        }}
        validateReactions={(actions) =>
          selectedStateForActions
            ? validateNodeInternalEvents(selectedStateForActions.id, actions)
            : { blocked: false }
        }
        readOnly={isReadOnly()}
      />
    </div>
  );
};

// ==================== EXPORT WRAPPER ====================
export const VisualDiagram: React.FC<VisualDiagramProps> = (props) => {
  return (
    <ReactFlowProvider>
      <VisualDiagramInner {...props} />
    </ReactFlowProvider>
  );
};
