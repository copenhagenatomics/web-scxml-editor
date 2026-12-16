'use client';

import { BADGE_COLORS, EVENT_FALLBACK_VALUE, getVariableType } from '@/lib';
import { extractDatamodelVariables } from '@/lib/utils/datamodel-extractor';
import { useHostAPIStore } from '@/stores/host-api-store';
import { useActionClipboardStore } from '@/stores/action-clipboard-store';
import { ClipboardPaste, Copy, GripVertical, Plus, X } from 'lucide-react';
import React from 'react';
import { Panel, inputClass, FormActions, PanelEmptyState } from '@/components/ui/primitives';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { v4 as uuidv4 } from 'uuid';
import { reorderByDragEvent } from '@/lib/utils/reorder-by-drag-event';
import {
  getExpressionSuggestions,
  applyExpressionSuggestion,
  type ExpressionSuggestion,
} from '@/lib/utils/expression-autocomplete';
import type { ChannelInfo, ChannelMapping } from '@/types/host-api';

export interface AssignActionRow { type: 'assign'; location: string; expr: string; }
interface SendActionRow   { type: 'send'; event: string; delayType: 'delay' | 'delayexpr'; delayValue: string; }
interface CancelActionRow { type: 'cancel'; sendid: string; }
type ActionRow = AssignActionRow | SendActionRow | CancelActionRow;

export interface InternalEventActionRow {
  event: string;
  location: string;
  expr: string;
  type: 'internal' | 'external';
}

type Tab = 'onentry' | 'onexit' | 'reactions';
type FormMode = 'idle' | 'editing' | 'adding';
type Suggestion = { label: string; kind: 'channel' | 'variable' | 'new-channel' };

interface StateActionsPanelProps {
  isVisible: boolean;
  onClose: () => void;
  stateId: string;
  entryActions: ActionRow[];
  exitActions: ActionRow[];
  internalEventActions: InternalEventActionRow[];
  scxmlContent: string;
  stateType: 'simple' | 'compound' | 'parallel' | 'final';
  isInitial: boolean;
  canMarkInitial: boolean;
  /** A region of a <parallel> is always active, so it has no Initial toggle. */
  isParallelRegion?: boolean;
  onToggleInitial: () => void;
  /** Whether "Final State" may be ticked (checkCanMarkFinal). Unticking is always allowed. */
  canMarkFinal?: boolean;
  /** Why "Final State" can't be ticked — shown as the disabled checkbox's tooltip. */
  finalBlockedReason?: string;
  onToggleFinal?: () => void;
  onApply: (entryActions: string[], exitActions: string[]) => void;
  onApplyReactions: (actions: InternalEventActionRow[]) => void;
  /**
   * Checks a reaction list before it's saved by adding/editing or pasting a row
   * (checkReactionsDoneStateConflict); a blocked list isn't saved and its reason is
   * shown as a warning. Deleting and reordering never add an event, so they skip it.
   */
  validateReactions?: (actions: InternalEventActionRow[]) => { blocked: boolean; reason?: string };
  /**
   * View-only (the read-only viewer build): shows the onentry / onexit / event
   * reactions lists and the Initial/Final state, with no way to add, edit, paste,
   * copy, delete, reorder or toggle anything.
   */
  readOnly?: boolean;
}

function toStrings(rows: ActionRow[]): string[] {
  return rows.map((r): string | undefined => {
    if (r.type === 'assign') return (r.location && r.expr) ? `assign|${r.location}|${r.expr}` : undefined;
    if (r.type === 'send') return `send|${r.event}|${r.delayType}|${r.delayValue}`;
    if (r.type === 'cancel') return `cancel|${r.sendid}`;
  }).filter((s): s is string => s !== undefined);
}

// Rows have no persistent identity in the SCXML source (they're plain
// tuples). We attach a client-only `_rowId` so React and dnd-kit can track
// each row's identity across a reorder instead of recycling identity by
// array index — index-as-id caused the dragged row to visually snap back to
// its old position before jumping to the new one, since dnd-kit had no way
// to tell that "slot 0" now holds a different row.
type WithRowId<T> = T & { _rowId: string };

function withRowIds<T>(rows: T[]): WithRowId<T>[] {
  return rows.map((row) => ({ ...row, _rowId: uuidv4() }));
}

interface SortableActionRowProps {
  id: string;
  index: number;
  disabled: boolean;
  align?: 'center' | 'start';
  onClick: () => void;
  onCopy?: () => void;
  onDelete: () => void;
  /** Display only: no reorder grip, no copy/delete buttons, no click-to-edit. */
  readOnly?: boolean;
  children: React.ReactNode;
}

function SortableActionRow({
  id,
  index,
  disabled,
  align = 'center',
  onClick,
  onCopy,
  onDelete,
  readOnly = false,
  children,
}: SortableActionRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
    id,
    disabled: disabled || readOnly,
  });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={readOnly ? undefined : onClick}
      className={`flex ${align === 'start' ? 'items-start' : 'items-center'} justify-between px-2 py-1.5 rounded text-xs ${
        readOnly ? '' : 'cursor-pointer group hover:bg-muted'
      }`}
    >
      <div className={`flex ${align === 'start' ? 'items-start' : 'items-center'} gap-1.5 min-w-0 flex-1`}>
        {!readOnly && (
          <button
            type='button'
            aria-label='Reorder action'
            disabled={disabled}
            onClick={(e) => e.stopPropagation()}
            {...attributes}
            {...listeners}
            className={`flex-shrink-0 ${
              disabled
                ? 'text-dimmed opacity-30 cursor-not-allowed'
                : 'text-dimmed hover:text-default cursor-grab active:cursor-grabbing'
            }`}
          >
            <GripVertical className='h-3 w-3' />
          </button>
        )}
        <span
          data-testid='action-order-badge'
          className='text-[10px] text-dimmed font-mono flex-shrink-0 w-4 text-right'
        >
          {index + 1}
        </span>
        <div className='min-w-0 flex-1'>{children}</div>
      </div>
      {!readOnly && (
        <div
          className={`ml-2 flex-shrink-0 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity ${
            align === 'start' ? 'mt-0.5' : ''
          }`}
        >
          {onCopy && (
            <button
              type='button'
              title='Copy action'
              onClick={(e) => {
                e.stopPropagation();
                onCopy();
              }}
              className='text-dimmed hover:text-primary'
            >
              <Copy className='h-3 w-3' />
            </button>
          )}
          <button
            type='button'
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            className='text-dimmed hover:text-error'
          >
            <X className='h-3 w-3' />
          </button>
        </div>
      )}
    </div>
  );
}

interface ExpressionSuggestionDropdownProps {
  suggestions: ExpressionSuggestion[];
  activeIndex: number;
  channels: ChannelInfo[];
  channelMappings: ChannelMapping[];
  onSelect: (s: ExpressionSuggestion) => void;
}

// Docked directly under the Expression textarea at its full width, like the
// Location field's dropdown — not floated at the caret (user feedback,
// 2026-11-19: a caret-anchored 200px box covered the text being typed and
// clipped long names behind a horizontal scrollbar).
function ExpressionSuggestionDropdown({
  suggestions,
  activeIndex,
  channels,
  channelMappings,
  onSelect,
}: ExpressionSuggestionDropdownProps) {

  const renderBadge = (s: ExpressionSuggestion) => {
    if (s.kind === 'operator' || s.kind === 'new-channel') return null;
    const type =
      s.kind === 'variable'
        ? getVariableType(s.label)
        : s.kind === 'channel'
          ? channels.find((c) => c.name === s.label)?.type
          : channels.find((c) => c.name === channelMappings.find((m) => m.scxmlRef === s.label)?.mappedChannel)?.type;
    if (!type) return null;
    return (
      <span
        className='text-xs px-1 rounded font-mono text-black shrink-0'
        style={{ backgroundColor: BADGE_COLORS[type] }}
      >
        {type}
      </span>
    );
  };

  return (
    <div className='absolute top-full left-0 right-0 mt-1 z-50 bg-elevated border border-default rounded shadow-lg max-h-36 overflow-y-auto overflow-x-hidden'>
      {suggestions.map((s, i) => (
        <div
          key={`${s.kind}-${s.label}`}
          onMouseDown={(e) => {
            // Keep focus in the textarea, so the caret stays put and no blur
            // closes the list mid-pick.
            e.preventDefault();
            onSelect(s);
          }}
          title={s.label}
          className={`px-2 py-1 text-xs cursor-pointer flex items-center gap-2 ${
            s.kind === 'new-channel'
              ? 'bg-amber-50 text-amber-800 border-l-2 border-amber-400'
              : i === activeIndex
                ? 'bg-primary text-primary-fg'
                : 'hover:bg-primary-muted text-default'
          }`}
        >
          {s.kind === 'new-channel' && <span className='text-xs text-amber-600'>(new channel)</span>}
          {renderBadge(s)}
          <span className='truncate min-w-0'>{s.label}</span>
          {s.kind === 'mapped-channel' && (
            <span className='text-xs text-muted ml-1 truncate min-w-0'>→ {channelMappings.find((m) => m.scxmlRef === s.label)?.mappedChannel}</span>
          )}
        </div>
      ))}
    </div>
  );
}

export function StateActionsPanel({
  isVisible,
  onClose,
  stateId,
  entryActions: initialEntry,
  exitActions: initialExit,
  internalEventActions: initialReactions,
  scxmlContent,
  stateType,
  isInitial,
  canMarkInitial,
  isParallelRegion = false,
  onToggleInitial,
  canMarkFinal = false,
  finalBlockedReason,
  onToggleFinal,
  onApply,
  onApplyReactions,
  validateReactions,
  readOnly = false,
}: StateActionsPanelProps) {
  const [activeTab, setActiveTab] = React.useState<Tab>('onentry');
  const [localEntry, setLocalEntry] = React.useState<WithRowId<ActionRow>[]>(() => withRowIds(initialEntry));
  const [localExit, setLocalExit] = React.useState<WithRowId<ActionRow>[]>(() => withRowIds(initialExit));
  const [localReactions, setLocalReactions] = React.useState<WithRowId<InternalEventActionRow>[]>(() => withRowIds(initialReactions));

  // Form state
  const [formMode, setFormMode] = React.useState<FormMode>('idle');
  const [editingRowIndex, setEditingRowIndex] = React.useState<number | null>(null);
  const [formEvent, setFormEvent] = React.useState('');
  const [formLocation, setFormLocation] = React.useState('');
  const [formExpr, setFormExpr] = React.useState('');
  const [formReactionType, setFormReactionType] = React.useState<'internal' | 'external'>('internal');

  // Autocomplete state — location field
  const [isOpen, setIsOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const blurTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Autocomplete state — expression field (independent of the location
  // field's: different token model — multi-token expression vs. a single
  // identifier — and its own cursor position to track).
  const [isExprOpen, setIsExprOpen] = React.useState(false);
  const [exprActiveIndex, setExprActiveIndex] = React.useState(-1);
  const [exprCursorPos, setExprCursorPos] = React.useState(0);
  const exprBlurTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const exprTextareaRef = React.useRef<HTMLTextAreaElement>(null);
  const formRef = React.useRef<HTMLDivElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const channels = useHostAPIStore((s) => s.channels);
  const channelMappings = useHostAPIStore((s) => s.channelMappings);
  const showFeedback = useHostAPIStore((s) => s.showFeedback);
  const copied = useActionClipboardStore((s) => s.copied);
  // Any copied row can be pasted into any tab — handlePaste converts between
  // the action and reaction shapes, so the clipboard's kind doesn't matter here.
  const canPaste = copied !== null;
  const dataVars = React.useMemo(
    () => extractDatamodelVariables(scxmlContent),
    [scxmlContent],
  );

  const currentList = activeTab === 'onentry' ? localEntry : localExit;

  const resetForm = React.useCallback(() => {
    setFormMode('idle');
    setEditingRowIndex(null);
    setFormEvent('');
    setFormLocation('');
    setFormExpr('');
    setFormReactionType('internal');
    setIsOpen(false);
    setActiveIndex(-1);
    setIsExprOpen(false);
    setExprActiveIndex(-1);
  }, []);

  // Points at the *previous* render's leaveForm when the effect below runs:
  // it's refreshed by an effect declared after that one, and effects run in
  // declaration order. That closure still holds the old state's form and the
  // parent's onApply/onApplyReactions bound to the old state, so autosave on a
  // state switch writes to the state the user was editing, not the new one.
  const leaveFormRef = React.useRef<() => void>(() => {});

  // On a state switch, or when the panel is closed/hidden (it stays mounted),
  // autosave the open form, then reset local lists and the form.
  React.useEffect(() => {
    leaveFormRef.current();
    setLocalEntry(withRowIds(initialEntry));
    setLocalExit(withRowIds(initialExit));
    setLocalReactions(withRowIds(initialReactions));
    resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateId, isVisible]);

  // The onexit tab is only shown while onexit actions exist (see tab bar
  // below); if it empties out — the last row was removed, or a state switch
  // landed on an onexit tab that has nothing in it — fall back to onentry
  // rather than leaving activeTab pointed at a tab with no visible button.
  React.useEffect(() => {
    if (activeTab === 'onexit' && localExit.length === 0) {
      setActiveTab('onentry');
    }
  }, [activeTab, localExit.length]);

  // Same fallback for the reactions tab, which a final state doesn't get
  // (reactions are <transition> children — see the tab bar below).
  const isFinal = stateType === 'final';
  React.useEffect(() => {
    if (activeTab === 'reactions' && isFinal) {
      setActiveTab('onentry');
    }
  }, [activeTab, isFinal]);

  // Cleanup blur timer on unmount
  React.useEffect(() => {
    return () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      if (exprBlurTimerRef.current) clearTimeout(exprBlurTimerRef.current);
    };
  }, []);

  const suggestions: Suggestion[] = React.useMemo(() => {
    if (formMode === 'idle') return [];
    const prefix = formLocation.toLowerCase();
    const channelSet = new Set(channels.map((c) => c.name));
    const vars = dataVars
      .filter((v) => !channelSet.has(v) && v.toLowerCase().includes(prefix))
      .map((v): Suggestion => ({ label: v, kind: 'variable' }));
    const chans = channels
      .filter((c) => c.name.toLowerCase().includes(prefix))
      .map((c): Suggestion => ({ label: c.name, kind: 'channel' }));
    const combined = [...vars, ...chans];
    if (combined.length === 0 && formLocation.startsWith('this_')) {
      return [{ label: formLocation, kind: 'new-channel' }];
    }
    return combined;
  }, [formLocation, dataVars, channels, formMode]);

  const showSuggestions = isOpen && suggestions.length > 0;

  // Moves the caret to the end of the Expression field so the user can go
  // from Location to Expression without clicking. Deferred a frame because a
  // mouse-picked suggestion fires on mousedown, whose default action would
  // otherwise blur the textarea right after we focus it.
  const focusExpression = () => {
    requestAnimationFrame(() => {
      const el = exprTextareaRef.current;
      if (!el) return;
      const end = el.value.length;
      el.focus();
      el.setSelectionRange(end, end);
      setExprCursorPos(end);
    });
  };

  const selectSuggestion = (s: Suggestion) => {
    setFormLocation(s.label);
    setIsOpen(false);
    setActiveIndex(-1);
    focusExpression();
  };

  // The suggestion Tab/Enter accepts: the highlighted one, else an exact match
  // for what's typed (so Enter on an unchanged existing row keeps its value
  // instead of swapping in a longer name that merely contains it), else the first.
  const pickSuggestion = (): Suggestion =>
    activeIndex >= 0
      ? suggestions[activeIndex]
      : (suggestions.find((s) => s.label === formLocation) ?? suggestions[0]);

  // `location` lets a caller check a value it's about to set, before state updates.
  const isFormComplete = (location: string = formLocation) =>
    Boolean(location && formExpr && (activeTab !== 'reactions' || formEvent));

  const exprSuggestionResult = React.useMemo(() => {
    if (formMode === 'idle') return { suggestions: [] as ExpressionSuggestion[], tokenStart: 0, tokenEnd: 0 };
    return getExpressionSuggestions(formExpr, exprCursorPos, {
      variables: dataVars,
      channels,
      channelMappings,
    });
  }, [formExpr, exprCursorPos, dataVars, channels, channelMappings, formMode]);

  const exprSuggestions = exprSuggestionResult.suggestions;
  const showExprSuggestions = isExprOpen && exprSuggestions.length > 0;

  // Live preview while arrow-cycling the dropdown, matching the Location
  // field's existing preview-swap pattern — splices the highlighted
  // suggestion into its token range without committing to formExpr/state
  // until Tab/Enter actually accepts it.
  const exprDisplayValue =
    exprActiveIndex >= 0 && exprSuggestions[exprActiveIndex]
      ? applyExpressionSuggestion(
          formExpr,
          exprSuggestionResult.tokenStart,
          exprSuggestionResult.tokenEnd,
          exprSuggestions[exprActiveIndex].label
        ).newText
      : formExpr;

  // Writing a new value into the textarea (preview swap, preview revert,
  // accepting a suggestion) makes the browser jump the caret to the end, and
  // that jump comes back through onSelect as if the user moved it — which
  // re-targeted suggestions at the last token ("true" in "Main == true").
  // Put the caret back where it belongs: after the previewed token while
  // previewing, else at exprCursorPos.
  const exprPreviewActive = exprActiveIndex >= 0 && exprSuggestions[exprActiveIndex] !== undefined;
  const exprCaretTarget = exprPreviewActive
    ? exprSuggestionResult.tokenStart + exprSuggestions[exprActiveIndex].label.length
    : Math.min(exprCursorPos, exprDisplayValue.length);
  React.useLayoutEffect(() => {
    const el = exprTextareaRef.current;
    if (!el || document.activeElement !== el) return;
    if (el.selectionStart !== exprCaretTarget || el.selectionEnd !== exprCaretTarget) {
      el.setSelectionRange(exprCaretTarget, exprCaretTarget);
    }
  }, [exprDisplayValue, exprCaretTarget]);

  const selectExprSuggestion = (s: ExpressionSuggestion) => {
    const { newText, newCursorPos } = applyExpressionSuggestion(
      formExpr,
      exprSuggestionResult.tokenStart,
      exprSuggestionResult.tokenEnd,
      s.label
    );
    setFormExpr(newText);
    setExprCursorPos(newCursorPos);
    setIsExprOpen(false);
    setExprActiveIndex(-1);
    requestAnimationFrame(() => {
      exprTextareaRef.current?.setSelectionRange(newCursorPos, newCursorPos);
      exprTextareaRef.current?.focus();
    });
    // A "(new channel)" is only declared once the action is applied (the parent's
    // onApply/onApplyReactions declares every this_ channel the actions reference).
  };

  /** Runs validateReactions; on a block, warns with its reason (plus `suffix`) and returns true. */
  const reactionsBlocked = (list: InternalEventActionRow[], suffix = ''): boolean => {
    const check = validateReactions?.(list);
    if (!check?.blocked) return false;
    showFeedback(`${check.reason ?? 'This reaction is not allowed.'}${suffix}`, 'warning');
    return true;
  };

  type SaveResult = 'saved' | 'blocked' | 'incomplete';

  /** True when the row being edited still has exactly its saved values. */
  const isEditUnchanged = (): boolean => {
    if (formMode !== 'editing' || editingRowIndex === null) return false;
    if (activeTab === 'reactions') {
      const r = localReactions[editingRowIndex];
      return !!r && r.event === formEvent && r.location === formLocation && r.expr === formExpr && r.type === formReactionType;
    }
    const r = currentList[editingRowIndex];
    return !!r && r.type === 'assign' && r.location === formLocation && r.expr === formExpr;
  };

  // Every save path (Apply button, Enter in any field, leaving the form) goes
  // through here, so the completeness check also stops Enter from saving a
  // half-filled form. A blocked save leaves the form open; `blockedSuffix` is
  // appended to the warning (leaveForm uses it to say the reaction was dropped).
  const handleApply = (location: string = formLocation, blockedSuffix = ''): SaveResult => {
    if (formMode === 'idle' || !isFormComplete(location)) return 'incomplete';

    if (activeTab === 'reactions') {
      const rowId = formMode === 'editing' && editingRowIndex !== null
        ? localReactions[editingRowIndex]._rowId
        : uuidv4();
      const newRow: WithRowId<InternalEventActionRow> = {
        _rowId: rowId,
        event: formEvent,
        location,
        expr: formExpr,
        type: formReactionType,
      };
      const updatedList: WithRowId<InternalEventActionRow>[] =
        formMode === 'adding'
          ? [...localReactions, newRow]
          : localReactions.map((r, i) => (i === editingRowIndex ? newRow : r));
      // Blocked: keep the form open with the user's input so they can change the event.
      if (reactionsBlocked(updatedList, blockedSuffix)) return 'blocked';
      setLocalReactions(updatedList);
      onApplyReactions(updatedList);
      resetForm();
      showFeedback('Reaction saved.', 'info');
      return 'saved';
    }

    const rowId = formMode === 'editing' && editingRowIndex !== null
      ? currentList[editingRowIndex]._rowId
      : uuidv4();
    const newRow: WithRowId<AssignActionRow> = { _rowId: rowId, type: 'assign', location, expr: formExpr };

    const updatedList: WithRowId<ActionRow>[] = formMode === 'adding'
      ? [...currentList, newRow]
      : currentList.map((r, i) => (i === editingRowIndex ? newRow : r));

    if (activeTab === 'onentry') {
      setLocalEntry(updatedList);
      onApply(toStrings(updatedList), toStrings(localExit));
    } else {
      setLocalExit(updatedList);
      onApply(toStrings(localEntry), toStrings(updatedList));
    }

    resetForm();
    showFeedback('Action saved.', 'info');
    return 'saved';
  };

  // Autosave (client request, 2026-11-19): leaving an open form — clicking
  // elsewhere in the panel, switching tab or state, closing or hiding the
  // panel — saves it instead of discarding it. Only Discard/Esc throw edits
  // away on purpose. A form that can't be saved is dropped with a message
  // saying so, since the user is moving on and can't fix it in place.
  const leaveForm = () => {
    if (formMode === 'idle') return;
    if (isEditUnchanged()) {
      // Opened a row just to look at it: no save, no toast, no undo entry.
      resetForm();
      return;
    }
    const result = handleApply(formLocation, ' The reaction was not saved.');
    if (result === 'saved') return;
    // An untouched new form is dropped silently; anything else gets a message.
    if (result === 'incomplete' && (formMode === 'editing' || formLocation || formExpr)) {
      showFeedback('Incomplete action not saved.', 'warning');
    }
    resetForm();
  };

  // Must stay declared after the state-switch effect above (see leaveFormRef).
  React.useEffect(() => {
    leaveFormRef.current = leaveForm;
  });

  const handleDelete = (index: number) => {
    if (formMode === 'editing' && editingRowIndex === index) resetForm();

    if (activeTab === 'reactions') {
      const updated = localReactions.filter((_, i) => i !== index);
      setLocalReactions(updated);
      onApplyReactions(updated);
      return;
    }

    const updated = currentList.filter((_, i) => i !== index);
    if (activeTab === 'onentry') {
      setLocalEntry(updated);
      onApply(toStrings(updated), toStrings(localExit));
    } else {
      setLocalExit(updated);
      onApply(toStrings(localEntry), toStrings(updated));
    }
  };

  const handleCopyRow = (row: ActionRow) => {
    if (row.type !== 'assign') return;
    useActionClipboardStore.getState().copy({
      kind: 'action',
      row: { type: 'assign', location: row.location, expr: row.expr },
    });
    showFeedback('Action copied.', 'info');
  };

  const handleCopyReaction = (row: InternalEventActionRow) => {
    useActionClipboardStore.getState().copy({
      kind: 'reaction',
      row: { event: row.event, location: row.location, expr: row.expr, type: row.type },
    });
    showFeedback('Action copied.', 'info');
  };

  // Pasting works across buckets: both row shapes share location + expr, so a
  // reaction pasted into onentry/onexit becomes an assign (event/type
  // dropped), and an assign pasted into reactions gets the same event/type
  // defaults the Add button uses.
  const handlePaste = () => {
    if (!copied) return;

    if (activeTab === 'reactions') {
      // A copied assign has no event/type, so fill in the Add-button defaults.
      const reaction: InternalEventActionRow =
        copied.kind === 'reaction'
          ? copied.row
          : { event: 'vector', location: copied.row.location, expr: copied.row.expr, type: 'internal' };
      const newRow: WithRowId<InternalEventActionRow> = { ...reaction, _rowId: uuidv4() };
      const updated = [...localReactions, newRow];
      if (reactionsBlocked(updated)) return;
      setLocalReactions(updated);
      onApplyReactions(updated);
      showFeedback('Action pasted.', 'info');
      return;
    }

    // A copied reaction keeps only location/expr; its event/type have no
    // equivalent on an onentry/onexit assign and are dropped.
    const assign: AssignActionRow =
      copied.kind === 'action'
        ? copied.row
        : { type: 'assign', location: copied.row.location, expr: copied.row.expr };
    const newRow: WithRowId<ActionRow> = { ...assign, _rowId: uuidv4() };
    const updated = [...currentList, newRow];
    if (activeTab === 'onentry') {
      setLocalEntry(updated);
      onApply(toStrings(updated), toStrings(localExit));
    } else {
      setLocalExit(updated);
      onApply(toStrings(localEntry), toStrings(updated));
    }
    showFeedback('Action pasted.', 'info');
  };

  const handleActionsDragEnd = (event: DragEndEvent) => {
    const reordered = reorderByDragEvent(currentList, (r) => r._rowId, event.active.id, event.over?.id);
    if (reordered === currentList) return;

    if (activeTab === 'onentry') {
      setLocalEntry(reordered);
      onApply(toStrings(reordered), toStrings(localExit));
    } else {
      setLocalExit(reordered);
      onApply(toStrings(localEntry), toStrings(reordered));
    }
  };

  const handleReactionsDragEnd = (event: DragEndEvent) => {
    const reordered = reorderByDragEvent(localReactions, (r) => r._rowId, event.active.id, event.over?.id);
    if (reordered === localReactions) return;

    setLocalReactions(reordered);
    onApplyReactions(reordered);
  };

  const handleRowClick = (row: ActionRow, index: number) => {
    if (row.type !== 'assign') return;
    setFormMode('editing');
    setEditingRowIndex(index);
    setFormLocation(row.location);
    setFormExpr(row.expr);
    setFormEvent('');
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleReactionsRowClick = (row: InternalEventActionRow, index: number) => {
    setFormMode('editing');
    setEditingRowIndex(index);
    setFormEvent(row.event);
    setFormLocation(row.location);
    setFormExpr(row.expr);
    setFormReactionType(row.type);
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleAddClick = () => {
    setFormMode('adding');
    setEditingRowIndex(null);
    setFormEvent(activeTab === 'reactions' ? 'vector' : '');
    setFormLocation('');
    setFormExpr('');
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleLocationKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (showSuggestions) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((p) => (p < suggestions.length - 1 ? p + 1 : 0));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((p) => (p > 0 ? p - 1 : suggestions.length - 1));
        return;
      }
      // Tab accepts and moves to Expression. Enter accepts and saves when the
      // form is then complete (e.g. editing an existing row), else it moves on too.
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        const pick = pickSuggestion();
        if (e.key === 'Enter' && isFormComplete(pick.label)) {
          setFormLocation(pick.label); // kept if the save is blocked and the form stays open
          setIsOpen(false);
          setActiveIndex(-1);
          handleApply(pick.label);
          return;
        }
        selectSuggestion(pick);
        return;
      }
      if (e.key === 'Escape') {
        setIsOpen(false);
        setActiveIndex(-1);
        return;
      }
    }
    // Enter saves a complete form; on a half-filled one it advances to Expression.
    if (e.key === 'Enter') {
      e.preventDefault();
      if (isFormComplete()) handleApply();
      else focusExpression();
    }
    if (e.key === 'Escape') resetForm();
  };

  // Autosave an in-progress add/edit when the user clicks anywhere in the
  // panel outside the inline form itself (another tab, another row, the
  // sub-header, empty list space) — see leaveForm.
  const handlePanelMouseDown = (e: React.MouseEvent) => {
    if (formMode === 'idle') return;
    if (formRef.current && !formRef.current.contains(e.target as Node)) {
      leaveForm();
    }
  };

  const isApplyDisabled = !isFormComplete();

  // Inline form shared between expanded rows and the new-action form
  const inlineForm = (
    <div ref={formRef} className='bg-primary-muted rounded p-2 space-y-1.5'>
      {/* reactions: event field + type toggle */}
      {activeTab === 'reactions' && (
        <>
          <div>
            <label className='text-[10px] text-muted block mb-0.5'>Event</label>
            <input
              type='text'
              value={formEvent}
              onChange={(e) => setFormEvent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleApply();
                if (e.key === 'Escape') resetForm();
              }}
              placeholder='vector'
              className={inputClass}
            />
          </div>
          <div>
            <label className='text-[10px] text-muted block mb-0.5'>Type</label>
            <div className='flex gap-1'>
              {(['internal', 'external'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setFormReactionType(t)}
                  className={`text-[10px] px-2 py-0.5 rounded border transition-colors ${
                    formReactionType === t
                      ? 'border-primary bg-primary text-primary-fg'
                      : 'border-default text-muted hover:border-primary'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* assign fields (also used by reactions tab for location + expr) */}
      <div className='relative'>
        <label className='text-[10px] text-muted block mb-0.5'>Channel</label>
        <input
          autoFocus
          type='text'
          value={activeIndex >= 0 ? suggestions[activeIndex].label : formLocation}
          onChange={(e) => {
            setFormLocation(e.target.value);
            setIsOpen(true);
            setActiveIndex(-1);
          }}
          onFocus={() => setIsOpen(true)}
          onBlur={() => {
            blurTimerRef.current = setTimeout(() => setIsOpen(false), 100);
          }}
          onKeyDown={handleLocationKeyDown}
          placeholder='variable or channel'
          className={inputClass}
        />
        {showSuggestions && (
          <div className='absolute top-full left-0 right-0 mt-1 z-50 bg-elevated border border-default rounded shadow-lg max-h-36 overflow-y-auto'>
            {suggestions.map((s, i) => (
              <div
                key={s.label}
                onMouseDown={() => selectSuggestion(s)}
                className={`px-2 py-1 text-xs cursor-pointer flex items-center gap-2 ${
                  s.kind === 'new-channel'
                    ? 'bg-amber-50 text-amber-800 border-l-2 border-amber-400'
                    : i === activeIndex
                      ? 'bg-primary text-primary-fg'
                      : 'hover:bg-primary-muted text-default'
                }`}
              >
                {s.kind === 'new-channel' && <span className='text-xs text-amber-600'>(new channel)</span>}
                {s.kind !== 'new-channel' && (
                  <span
                    className='text-xs px-1 rounded font-mono text-black'
                    style={{
                      backgroundColor: BADGE_COLORS[
                        s.kind === 'channel'
                          ? (channels.find((c) => c.name === s.label)?.type ?? EVENT_FALLBACK_VALUE)
                          : getVariableType(s.label)
                      ],
                    }}
                  >
                    {s.kind === 'channel'
                      ? (channels.find((c) => c.name === s.label)?.type ?? EVENT_FALLBACK_VALUE)
                      : getVariableType(s.label)}
                  </span>
                )}
                {s.label}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className='relative'>
        <label className='text-[10px] text-muted block mb-0.5'>Expression</label>
        <textarea
          ref={exprTextareaRef}
          value={exprDisplayValue}
          onChange={(e) => {
            setFormExpr(e.target.value);
            setExprCursorPos(e.target.selectionStart ?? e.target.value.length);
            setIsExprOpen(true);
            setExprActiveIndex(-1);
          }}
          onSelect={(e) => {
            // Fires on any caret/selection change — arrow-left/right, Home/End,
            // clicking elsewhere in the text — not just typing (onChange).
            // Without this, exprCursorPos goes stale once the user moves the
            // caret without editing, and the suggestion dropdown detaches from
            // where the caret actually is until the next keystroke self-corrects it.
            // Ignored while previewing: the caret then sits in the previewed text,
            // whose positions don't map onto formExpr.
            if (exprPreviewActive) return;
            setExprCursorPos(e.currentTarget.selectionStart ?? 0);
          }}
          onMouseDown={() => {
            // Clicking into the text drops the preview first, so the click lands
            // in the real text, not the previewed one.
            if (exprActiveIndex >= 0) setExprActiveIndex(-1);
          }}
          onBlur={() => {
            exprBlurTimerRef.current = setTimeout(() => setIsExprOpen(false), 100);
          }}
          onKeyDown={(e) => {
            if (showExprSuggestions) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setExprActiveIndex((p) => (p < exprSuggestions.length - 1 ? p + 1 : 0));
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setExprActiveIndex((p) => (p > 0 ? p - 1 : exprSuggestions.length - 1));
                return;
              }
              if (e.key === 'Tab' || e.key === 'Enter') {
                e.preventDefault();
                selectExprSuggestion(exprSuggestions[exprActiveIndex >= 0 ? exprActiveIndex : 0]);
                return;
              }
              if (e.key === 'Escape') {
                setIsExprOpen(false);
                setExprActiveIndex(-1);
                return;
              }
            }
            // Moving the caret cancels a preview: revert to the real text (the
            // layout effect puts the caret back), then let the key move it.
            if (exprActiveIndex >= 0 && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
              setExprActiveIndex(-1);
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleApply();
            }
            if (e.key === 'Escape') resetForm();
          }}
          placeholder='expression'
          rows={3}
          className={`${inputClass} resize-y`}
        />
        {showExprSuggestions && (
          <ExpressionSuggestionDropdown
            suggestions={exprSuggestions}
            activeIndex={exprActiveIndex}
            channels={channels}
            channelMappings={channelMappings}
            onSelect={selectExprSuggestion}
          />
        )}
      </div>

      <FormActions
        onApply={() => handleApply()}
        onDiscard={resetForm}
        applyDisabled={isApplyDisabled}
        showKeyHints
        className='justify-end'
      />
    </div>
  );

  if (!isVisible) return null;

  return (
    <Panel title='State Actions' onClose={onClose} widthClass='w-[520px]'>
      <div className='flex flex-col h-full' onMouseDown={handlePanelMouseDown}>
        {/* Sub-header: stateId + add button */}
        <div className='flex items-center justify-between px-3 py-1.5 border-b border-default bg-muted flex-shrink-0'>
          <p className='text-xs text-primary'>{stateId}</p>
          {!readOnly && (
            <div className='flex items-center gap-1'>
              <button
                onClick={handlePaste}
                disabled={!canPaste}
                title={canPaste ? 'Paste action' : 'Copy an action first'}
                className={`p-0.5 rounded transition-colors ${
                  canPaste
                    ? 'text-dimmed hover:text-primary hover:bg-primary-muted'
                    : 'text-dimmed opacity-30 cursor-not-allowed'
                }`}
              >
                <ClipboardPaste className='h-4 w-4' />
              </button>
              <button
                onClick={handleAddClick}
                title='Add action'
                className='text-dimmed hover:text-primary p-0.5 rounded hover:bg-primary-muted transition-colors'
              >
                <Plus className='h-4 w-4' />
              </button>
            </div>
          )}
        </div>

        {/* Initial State / Final State toggles. Neither is offered for a
            region of a parallel state (always active, never final).
            - Initial: simple/compound/parallel states (not final). Unmarking
              is always allowed; only marking can be blocked (it would merge
              two Initial State groups). Marking that would nest a parallel
              state stays clickable — the toggle command refuses it and the
              canvas shows why.
            - Final: simple/compound states and finals (not a parallel).
              Unmarking is always allowed; marking is blocked, with the
              reason as the tooltip, per checkCanMarkFinal.
            Read-only: both stay visible as information, always disabled,
            without the "why it's blocked" tooltips. */}
        {!isParallelRegion && (() => {
          const showInitial = stateType !== 'final';
          const initialBlocked = !isInitial && !canMarkInitial;
          const initialDisabled = readOnly || initialBlocked;
          const initialTitle = initialBlocked && !readOnly
            ? 'This state is already connected (directly or indirectly) to another Initial State — marking it would merge two Initial State groups'
            : undefined;

          const showFinal = stateType !== 'parallel' && !!onToggleFinal;
          const finalBlocked = !isFinal && !canMarkFinal;
          const finalDisabled = readOnly || finalBlocked;
          if (!showInitial && !showFinal) return null;

          return (
            <div className='flex items-center gap-4 px-3 py-1 border-b border-default bg-muted flex-shrink-0'>
              {showInitial && (
                <label
                  className={`flex items-center gap-1.5 text-[10px] ${
                    initialDisabled ? 'text-dimmed cursor-not-allowed' : 'text-muted cursor-pointer'
                  }`}
                  title={initialTitle}
                >
                  <input
                    type='checkbox'
                    checked={isInitial}
                    disabled={initialDisabled}
                    // Not just disabled: no handler at all in read-only.
                    readOnly={readOnly}
                    onChange={readOnly ? undefined : onToggleInitial}
                    className='h-3 w-3'
                  />
                  Initial State
                </label>
              )}
              {showFinal && (
                <label
                  className={`flex items-center gap-1.5 text-[10px] ${
                    finalDisabled ? 'text-dimmed cursor-not-allowed' : 'text-muted cursor-pointer'
                  }`}
                  title={finalBlocked && !readOnly ? finalBlockedReason : undefined}
                >
                  <input
                    type='checkbox'
                    checked={isFinal}
                    disabled={finalDisabled}
                    readOnly={readOnly}
                    onChange={readOnly ? undefined : onToggleFinal}
                    className='h-3 w-3'
                  />
                  Final State
                </label>
              )}
            </div>
          );
        })()}

        {/* Tabs — no event reactions for a final state: reactions are
            <transition> children, which a <final> can't have */}
        <div className='flex border-b border-default flex-shrink-0'>
          {(['onentry', 'onexit', 'reactions'] as Tab[])
            .filter((tab) => tab !== 'onexit' || localExit.length > 0)
            .filter((tab) => tab !== 'reactions' || !isFinal)
            .map((tab) => (
            <button
              key={tab}
              onClick={() => {
                // Usually already left on mousedown; this covers keyboard activation.
                leaveForm();
                resetForm();
                setActiveTab(tab);
              }}
              className={`flex-1 py-1.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                activeTab === tab
                  ? 'border-b-2 border-primary text-primary bg-primary-muted'
                  : 'text-muted hover:text-default'
              }`}
            >
              {tab === 'reactions'
              ? `event reactions (${localReactions.length})`
              : `${tab} (${(tab === 'onentry' ? localEntry : localExit).length})`}
            </button>
          ))}
        </div>

      {/* Action list — scrolls independently */}
      <div className='flex-1 overflow-y-auto p-2 space-y-1'>
        {activeTab === 'reactions' ? (
          <>
            {localReactions.length === 0 && formMode !== 'adding' && (
              <PanelEmptyState><p>{readOnly ? 'No reactions.' : 'No reactions yet.'}</p></PanelEmptyState>
            )}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleReactionsDragEnd}>
              <SortableContext
                items={localReactions.map((r) => r._rowId)}
                strategy={verticalListSortingStrategy}
              >
                {localReactions.map((row, index) =>
                  formMode === 'editing' && editingRowIndex === index ? (
                    <div key={row._rowId}>{inlineForm}</div>
                  ) : (
                    <SortableActionRow
                      key={row._rowId}
                      id={row._rowId}
                      index={index}
                      disabled={formMode !== 'idle'}
                      align='start'
                      readOnly={readOnly}
                      onClick={() => handleReactionsRowClick(row, index)}
                      onCopy={() => handleCopyReaction(row)}
                      onDelete={() => handleDelete(index)}
                    >
                      <div className='flex flex-col min-w-0'>
                        <div className='flex items-center gap-1'>
                          <span className='text-primary text-[10px] font-medium'>{row.event}</span>
                          <span className='text-[9px] px-1 rounded border border-default text-dimmed'>{row.type}</span>
                        </div>
                        <span className='text-xs text-default pl-2 break-all'>
                          <span className='text-default'>{row.location || '…'}</span>
                          <span className='text-default'> = </span>
                          <span className='text-muted'>{row.expr || '…'}</span>
                        </span>
                      </div>
                    </SortableActionRow>
                  )
                )}
              </SortableContext>
            </DndContext>
            {formMode === 'adding' && <div>{inlineForm}</div>}
          </>
        ) : (
          <>
            {currentList.length === 0 && formMode !== 'adding' && (
              <PanelEmptyState><p>{readOnly ? 'No actions.' : 'No actions yet.'}</p></PanelEmptyState>
            )}

            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleActionsDragEnd}>
              <SortableContext
                items={currentList.map((r) => r._rowId)}
                strategy={verticalListSortingStrategy}
              >
                {currentList.map((row, index) =>
                  formMode === 'editing' && editingRowIndex === index ? (
                    <div key={row._rowId}>{inlineForm}</div>
                  ) : (
                    <SortableActionRow
                      key={row._rowId}
                      id={row._rowId}
                      index={index}
                      disabled={formMode !== 'idle'}
                      align='start'
                      readOnly={readOnly}
                      onClick={() => handleRowClick(row, index)}
                      onCopy={row.type === 'assign' ? () => handleCopyRow(row) : undefined}
                      onDelete={() => handleDelete(index)}
                    >
                      {row.type === 'assign' && (
                        <span className='block break-all text-default'>
                          <span className='text-primary'>{row.location || '…'}</span>
                          <span className='text-dimmed'> = </span>
                          <span className='text-default'>{row.expr || '…'}</span>
                        </span>
                      )}
                      {row.type === 'send' && (
                        <span className='text-default flex flex-col min-w-0'>
                          <span className='text-primary break-all'>{row.event || '…'}</span>
                          <span className='text-dimmed text-[10px]'>{row.delayType}: {row.delayValue || '…'}</span>
                        </span>
                      )}
                      {row.type === 'cancel' && (
                        <span className='block break-all text-default'>
                          <span className='text-dimmed'>cancel: </span>
                          <span className='text-primary'>{row.sendid || '…'}</span>
                        </span>
                      )}
                    </SortableActionRow>
                  ),
                )}
              </SortableContext>
            </DndContext>

            {/* New action form appended at bottom when adding */}
            {formMode === 'adding' && <div>{inlineForm}</div>}
          </>
        )}
      </div>
    </div>
  </Panel>
  );
}
