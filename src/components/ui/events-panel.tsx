'use client';

import React, { useRef, useState } from 'react';
import { Eye, EyeOff, GripVertical, Trash2 } from 'lucide-react';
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
import { useHostAPIStore } from '@/stores/host-api-store';
import type { EventEntry } from '@/types/host-api';
import { SearchableSelect } from './searchable-select';
import { EVENT_FALLBACK_VALUE } from '@/lib/utils/common-utils';
import { reorderByDragEvent } from '@/lib/utils/reorder-by-drag-event';
import { Panel, inputClass, FormActions, FooterAddButton, PanelEmptyState } from '@/components/ui/primitives';

const UNITS = ['V', 'A', 'l/min', '% rh', 'g/m3', 'Hz', 'rpm', 'Vdc', 'Vac', 'ppm', 'Ohm', 'bar', 'mbar', '°C', 's', 'g/day', 'on/off', 'state'];

interface SortableEventRowProps {
  id: string;
  disabled: boolean;
  children: React.ReactNode;
  /** Rendered beside the drag handle; the rest of `children` goes below. */
  header: React.ReactNode;
}

// The drag handle is the only drag source, so the row's text inputs keep
// normal click/selection behavior.
function SortableEventRow({ id, disabled, header, children }: SortableEventRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    position: 'relative',
    zIndex: isDragging ? 10 : undefined,
  };

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`px-3 py-2 hover:bg-muted group ${isDragging ? 'bg-muted shadow-md' : ''}`}
    >
      <div className='flex items-center gap-2'>
        <button
          type='button'
          aria-label='Reorder user action'
          data-row-id={id}
          title={disabled ? undefined : 'Drag to reorder'}
          disabled={disabled}
          {...attributes}
          {...listeners}
          className={`flex-shrink-0 -ml-1 ${
            disabled
              ? 'text-dimmed opacity-30 cursor-not-allowed'
              : 'text-dimmed hover:text-default cursor-grab active:cursor-grabbing'
          }`}
        >
          <GripVertical className='h-3 w-3' />
        </button>
        {header}
      </div>
      {children}
    </li>
  );
}

interface EventsPanelProps {
  isVisible: boolean;
  onClose: () => void;
}

export function EventsPanel({ isVisible, onClose }: EventsPanelProps) {
  const events = useHostAPIStore(state => state.events);
  const setEvents = useHostAPIStore(state => state.setEvents);
  const showFeedback = useHostAPIStore(state => state.showFeedback);
  const fieldOriginalRef = useRef('');
  const [isAdding, setIsAdding] = useState<false | 'plain' | 'arg'>(false);
  const [newName, setNewName] = useState('');
  const [newDefaultValue, setNewDefaultValue] = useState('0');
  const [newMin, setNewMin] = useState('');
  const [newMax, setNewMax] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [newHidden, setNewHidden] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  // Events have no stable id (names are editable and may be blank mid-edit),
  // so rows get client-only ids kept parallel to `events`. Index-as-id makes
  // dnd-kit snap the dropped row back before the reorder repaints. When the
  // host replaces the list with a different length, the ids are regenerated
  // (React's "adjust state while rendering" pattern).
  const [rowIds, setRowIds] = useState<string[]>(() => events.map(() => uuidv4()));
  if (rowIds.length !== events.length) setRowIds(events.map(() => uuidv4()));
  const ids = rowIds.length === events.length ? rowIds : events.map((_, i) => `pending-${i}`);

  const update = (index: number, patch: Partial<EventEntry>) =>
    setEvents(events.map((e, i) => i === index ? { ...e, ...patch } : e));

  const handleDelete = (index: number) => {
    setRowIds(ids.filter((_, i) => i !== index));
    setEvents(events.filter((_, i) => i !== index));
    showFeedback('User action deleted.', 'info');
  };

  const handleDragEnd = (dragEvent: DragEndEvent) => {
    const pairs = events.map((entry, i) => ({ entry, id: ids[i] }));
    const reordered = reorderByDragEvent(pairs, p => p.id, dragEvent.active.id, dragEvent.over?.id);
    if (reordered === pairs) return;
    setRowIds(reordered.map(p => p.id));
    setEvents(reordered.map(p => p.entry));
    showFeedback('User actions reordered.', 'info');
  };

  const handleConfirmAdd = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const hasArgument = isAdding === 'arg';
    setRowIds([...ids, uuidv4()]);
    setEvents([...events, {
      name: trimmed,
      type: EVENT_FALLBACK_VALUE,
      hasArgument,
      defaultValue: hasArgument ? newDefaultValue : undefined,
      min: hasArgument ? parseLimit(newMin) : undefined,
      max: hasArgument ? parseLimit(newMax) : undefined,
      unit: hasArgument && newUnit.trim() ? newUnit.trim() : undefined,
      hidden: newHidden || undefined,
    }]);
    resetForm();
    showFeedback('User action added.', 'info');
  };

  const parseLimit = (s: string) => { const n = parseFloat(s.trim()); return isNaN(n) ? undefined : n; };

  const resetForm = () => {
    setNewName('');
    setNewDefaultValue('0');
    setNewMin('');
    setNewMax('');
    setNewUnit('');
    setNewHidden(false);
    setIsAdding(false);
  };

  const argInputClass = `min-w-0 ${inputClass}`;

  const trackFieldFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    fieldOriginalRef.current = e.target.value;
  };

  const notifyIfFieldChanged = (e: React.FocusEvent<HTMLInputElement>, message: string) => {
    if (e.target.value !== fieldOriginalRef.current) showFeedback(message, 'info');
  };

  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleConfirmAdd();
    if (e.key === 'Escape') resetForm();
  };

  if (!isVisible) return null;

  return (
    <Panel
      title='User Actions'
      onClose={onClose}
      widthClass='w-[380px]'
      footer={
        !isAdding ? (
          <div className='flex flex-col gap-1.5'>
            <FooterAddButton onClick={() => setIsAdding('plain')}>Add user action</FooterAddButton>
            <FooterAddButton onClick={() => setIsAdding('arg')}>Add user action with argument</FooterAddButton>
          </div>
        ) : undefined
      }
    >
      {events.length === 0 && !isAdding ? (
        <PanelEmptyState>
          <p>No user actions defined. Add a user action to create a web UI button in the operate page.</p>
          <p>User actions with an argument add a value input next to the button.</p>
        </PanelEmptyState>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className='divide-y divide-[var(--ui-border)]'>
          {events.map((event, index) => (
            <SortableEventRow
              key={ids[index]}
              id={ids[index]}
              disabled={!!isAdding || events.length < 2}
              header={<>
                <input
                  type='text'
                  value={event.name}
                  onFocus={trackFieldFocus}
                  onChange={e => update(index, { name: e.target.value })}
                  onBlur={e => notifyIfFieldChanged(e, 'User action renamed.')}
                  onKeyDown={blurOnEnter}
                  className={`flex-1 ${inputClass}`}
                />
                <button
                  onClick={() => update(index, { hidden: !event.hidden || undefined })}
                  className={`flex-shrink-0 p-1 rounded transition-colors ${
                    event.hidden
                      ? 'text-primary bg-primary-muted hover:bg-primary-muted'
                      : 'text-dimmed group-hover:text-muted hover:!text-default hover:bg-muted'
                  }`}
                  title={event.hidden ? 'Hidden from operators — click to make visible to operators' : 'Visible to operators — click to hide from operators'}
                >
                  {event.hidden ? <EyeOff className='h-3 w-3' /> : <Eye className='h-3 w-3' />}
                </button>
                <button
                  onClick={() => handleDelete(index)}
                  className='flex-shrink-0 p-1 rounded text-dimmed group-hover:text-muted hover:!text-error hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors'
                  title='Delete'
                >
                  <Trash2 className='h-3 w-3' />
                </button>
              </>}
            >
              {event.hasArgument && (
                <div className='flex items-start gap-1.5 mt-1.5 pl-4'>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Default</label>
                    <input
                      type='text'
                      value={event.defaultValue ?? '0'}
                      onFocus={trackFieldFocus}
                      onChange={e => update(index, { defaultValue: e.target.value })}
                      onBlur={e => notifyIfFieldChanged(e, 'Default value updated.')}
                      onKeyDown={blurOnEnter}
                      placeholder='default'
                      className={argInputClass}
                    />
                  </div>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Min</label>
                    <input
                      type='number'
                      value={event.min ?? ''}
                      onFocus={trackFieldFocus}
                      onChange={e => update(index, { min: isNaN(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber })}
                      onBlur={e => notifyIfFieldChanged(e, 'Min updated.')}
                      onKeyDown={blurOnEnter}
                      placeholder='min'
                      className={argInputClass}
                    />
                  </div>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Max</label>
                    <input
                      type='number'
                      value={event.max ?? ''}
                      onFocus={trackFieldFocus}
                      onChange={e => update(index, { max: isNaN(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber })}
                      onBlur={e => notifyIfFieldChanged(e, 'Max updated.')}
                      onKeyDown={blurOnEnter}
                      placeholder='max'
                      className={argInputClass}
                    />
                  </div>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Unit</label>
                    <SearchableSelect
                      value={event.unit ?? ''}
                      options={UNITS}
                      onChange={v => {
                        update(index, { unit: v || undefined });
                        if (v !== (event.unit ?? '')) showFeedback('Unit updated.', 'info');
                      }}
                      placeholder='?'
                    />
                  </div>
                </div>
              )}
            </SortableEventRow>
          ))}

          {isAdding && (
            <li className='px-3 py-2 bg-primary-muted'>
              <div className='flex items-center gap-2'>
                <span aria-hidden className='flex-shrink-0 w-3 -ml-1' />
                <input
                  autoFocus
                  type='text'
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder='user action name'
                  className={`flex-1 ${inputClass}`}
                />
                <button
                  type='button'
                  onClick={() => setNewHidden(h => !h)}
                  className={`flex-shrink-0 p-1 rounded transition-colors ${
                    newHidden
                      ? 'text-primary bg-primary-muted hover:bg-primary-muted'
                      : 'text-dimmed hover:text-muted hover:bg-muted'
                  }`}
                  title={newHidden ? 'Hidden from operators — click to make visible to operators' : 'Visible to operators — click to hide from operators'}
                >
                  {newHidden ? <EyeOff className='h-3 w-3' /> : <Eye className='h-3 w-3' />}
                </button>
              </div>
              {isAdding === 'arg' && (
                <div className='flex items-start gap-1.5 mt-1.5 pl-4'>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Default</label>
                    <input
                      type='text'
                      value={newDefaultValue}
                      onChange={e => setNewDefaultValue(e.target.value)}
                      onKeyDown={onKeyDown}
                      placeholder='default'
                      className={inputClass}
                    />
                  </div>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Min</label>
                    <input
                      type='text'
                      value={newMin}
                      onChange={e => setNewMin(e.target.value)}
                      onKeyDown={onKeyDown}
                      placeholder='min'
                      className={inputClass}
                    />
                  </div>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Max</label>
                    <input
                      type='text'
                      value={newMax}
                      onChange={e => setNewMax(e.target.value)}
                      onKeyDown={onKeyDown}
                      placeholder='max'
                      className={inputClass}
                    />
                  </div>
                  <div className='flex-1 min-w-0'>
                    <label className='text-[10px] text-muted block mb-0.5'>Unit</label>
                    <SearchableSelect
                      value={newUnit}
                      options={UNITS}
                      onChange={v => setNewUnit(v)}
                      placeholder='?'
                    />
                  </div>
                </div>
              )}
              <FormActions
                onApply={handleConfirmAdd}
                onDiscard={resetForm}
                applyDisabled={!newName.trim()}
                className='justify-end mt-1.5'
              />
            </li>
          )}
        </ul>
        </SortableContext>
        </DndContext>
      )}
    </Panel>
  );
}
