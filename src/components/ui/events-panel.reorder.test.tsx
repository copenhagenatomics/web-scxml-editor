import { describe, it, expect, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, cleanup, act } from '@testing-library/react';
import type { DragEndEvent } from '@dnd-kit/core';
import { useHostAPIStore } from '@/stores/host-api-store';

// jsdom has no layout, so a real pointer drag can't be simulated. Capture the
// onDragEnd handler the panel gives DndContext and call it directly instead.
let capturedOnDragEnd: ((e: DragEndEvent) => void) | undefined;

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...actual,
    DndContext: (props: React.ComponentProps<typeof actual.DndContext>) => {
      capturedOnDragEnd = props.onDragEnd;
      return <actual.DndContext {...props} />;
    },
  };
});

const { EventsPanel } = await import('./events-panel');

function noop() {}

afterEach(() => {
  cleanup();
  capturedOnDragEnd = undefined;
  useHostAPIStore.setState({ events: [], feedbackQueue: [] });
});

function renderedTextValues(): string[] {
  return screen.getAllByRole('textbox').map(i => (i as HTMLInputElement).value);
}

function dragEnd(activeId: string, overId: string | null) {
  act(() => {
    capturedOnDragEnd?.({
      active: { id: activeId },
      over: overId === null ? null : { id: overId },
    } as unknown as DragEndEvent);
  });
}

function rowIdForName(name: string): string {
  const input = screen.getByDisplayValue(name);
  const handle = input.closest('li')!.querySelector('button[aria-label="Reorder user action"]')!;
  return handle.getAttribute('data-row-id')!;
}

describe('EventsPanel drag reorder', () => {
  const events = [
    { name: 'SW eStop', type: 'string', hasArgument: false },
    { name: 'Exit eStop', type: 'string', hasArgument: false },
    { name: 'Update target pressure', type: 'string', hasArgument: true, defaultValue: '0', min: -0.4, max: 0.63 },
  ];

  it('moves a user action to the drop position and saves the new order', () => {
    useHostAPIStore.setState({ events });
    render(<EventsPanel isVisible={true} onClose={noop} />);

    dragEnd(rowIdForName('Update target pressure'), rowIdForName('SW eStop'));

    expect(useHostAPIStore.getState().events.map(e => e.name))
      .toEqual(['Update target pressure', 'SW eStop', 'Exit eStop']);
    expect(useHostAPIStore.getState().events[0]).toMatchObject({ hasArgument: true, min: -0.4, max: 0.63 });
    expect(renderedTextValues()[0]).toBe('Update target pressure');
    expect(useHostAPIStore.getState().feedbackQueue.at(-1)?.message).toMatch(/reordered/i);
  });

  it('does nothing when dropped outside the list or onto itself', () => {
    useHostAPIStore.setState({ events });
    render(<EventsPanel isVisible={true} onClose={noop} />);

    dragEnd(rowIdForName('SW eStop'), null);
    dragEnd(rowIdForName('SW eStop'), rowIdForName('SW eStop'));

    expect(useHostAPIStore.getState().events).toBe(events);
    expect(useHostAPIStore.getState().feedbackQueue).toHaveLength(0);
  });

  it('keeps each row bound to its own data across consecutive reorders', () => {
    useHostAPIStore.setState({ events });
    render(<EventsPanel isVisible={true} onClose={noop} />);

    dragEnd(rowIdForName('SW eStop'), rowIdForName('Update target pressure'));
    dragEnd(rowIdForName('Exit eStop'), rowIdForName('SW eStop'));

    expect(useHostAPIStore.getState().events.map(e => e.name))
      .toEqual(['Update target pressure', 'SW eStop', 'Exit eStop']);
  });
});
