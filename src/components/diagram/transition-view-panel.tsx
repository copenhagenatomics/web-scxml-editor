'use client';

import React from 'react';
import { Panel } from '@/components/ui/primitives/panel';
import { resolveTimeEventDisplay } from '@/lib/utils/time-transition';
import { getTransitionActions } from '@/lib/utils/transition-details';
import { parseTransitionIndexFromEdgeId } from '@/lib/converters/converter-modules/edge-conversion';

interface TransitionViewPanelProps {
  edgeId: string;
  source: string;
  target: string;
  event?: string;
  cond?: string;
  scxmlContent: string;
  /** The source state's onentry actions — where an "after X" transition's <send> lives. */
  entryActions?: string[];
  onClose: () => void;
}

/**
 * View-only counterpart of TransitionPanel, used by the read-only viewer build:
 * shows a transition's source → target, event (with "after X" reconstructed),
 * condition and executable content, with nothing to edit or save.
 */
export const TransitionViewPanel: React.FC<TransitionViewPanelProps> = ({
  edgeId,
  source,
  target,
  event,
  cond,
  scxmlContent,
  entryActions,
  onClose,
}) => {
  const eventDisplay = event
    ? resolveTimeEventDisplay(event, (token) =>
        (entryActions ?? []).find((a) => a.startsWith(`send|${token}|`))
      )
    : '';

  const actions = React.useMemo(
    () => getTransitionActions(scxmlContent, source, parseTransitionIndexFromEdgeId(edgeId)) ?? [],
    [scxmlContent, source, edgeId]
  );

  const emptyValue = <span className='text-dimmed'>—</span>;

  return (
    <Panel title='Transition' onClose={onClose}>
      {/* source → target */}
      <div className='flex items-center gap-1.5 px-3 py-1.5 border-b border-default text-[10px] text-muted'>
        <span className='border border-default rounded px-1.5 py-0.5 text-default'>{source}</span>
        <span>→</span>
        <span className='border border-default rounded px-1.5 py-0.5 text-default'>{target}</span>
      </div>

      <dl className='px-3 py-2.5 space-y-3 text-sm'>
        <div>
          <dt className='text-xs font-medium text-muted mb-1'>Event</dt>
          <dd data-testid='transition-view-event' className='font-mono text-default break-words'>
            {eventDisplay || emptyValue}
          </dd>
        </div>
        <div>
          <dt className='text-xs font-medium text-muted mb-1'>Condition</dt>
          <dd data-testid='transition-view-cond' className='font-mono text-default break-words'>
            {cond || emptyValue}
          </dd>
        </div>
        <div>
          <dt className='text-xs font-medium text-muted mb-1'>Actions</dt>
          <dd data-testid='transition-view-actions'>
            {actions.length === 0 ? (
              <p className='text-xs text-dimmed italic'>No actions.</p>
            ) : (
              <ul className='space-y-1'>
                {actions.map((a, i) => (
                  <li
                    key={i}
                    className='flex items-baseline gap-2 px-2 py-1 rounded border border-default bg-elevated'
                  >
                    <span className='text-[10px] uppercase tracking-wide text-muted shrink-0'>{a.kind}</span>
                    <span className='font-mono text-xs text-default break-words min-w-0'>{a.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
      </dl>
    </Panel>
  );
};
