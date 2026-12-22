'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ValidationError } from '@/types/common';
import { Button } from './primitives';

// Command confirmation (requiresValidScxml: 'errors-confirm-warnings'): a modal
// centered on the screen, asking whether to run the command despite warnings.

interface CommandConfirmationDialogProps {
  /** The command's label, e.g. "Apply". */
  label: string;
  /** Live warnings: the user may fix some while the dialog is open. */
  warnings: ValidationError[];
  onConfirm: () => void;
  onCancel: () => void;
}

export function CommandConfirmationDialog({ label, warnings, onConfirm, onCancel }: CommandConfirmationDialogProps) {
  const titleId = React.useId();
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  const warningCount = warnings.length;
  const title =
    warningCount > 0
      ? `${warningCount} warning${warningCount !== 1 ? 's' : ''} found`
      : 'No warnings left';
  const question = warningCount > 0 ? `${label} anyway?` : `${label} now?`;

  // Cancel has focus, so Enter right after the prompt opens doesn't apply.
  React.useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // Escape cancels wherever focus is. Capture phase, so it runs before the
  // app's own window shortcuts.
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Keep the app's window shortcuts (Delete, undo, paste…) from acting
    // behind the modal while focus is in it.
    event.stopPropagation();
    if (event.key !== 'Tab') return;
    // Keep Tab inside the dialog.
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])');
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className='fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4'
      // Clicking the backdrop (not the dialog) cancels.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role='alertdialog'
        aria-modal='true'
        aria-labelledby={titleId}
        onKeyDown={handleKeyDown}
        className='w-[28rem] max-w-full max-h-[80vh] flex flex-col rounded-lg border border-default bg-elevated shadow-lg'
      >
        <div className='flex items-start gap-3 px-5 pt-5'>
          <AlertTriangle className='h-5 w-5 flex-shrink-0 mt-0.5 text-yellow-400' />
          <div className='min-w-0 flex-1'>
            <h2 id={titleId} className='text-base font-medium text-default'>
              {title}
            </h2>
            <p className='mt-1 text-sm text-muted'>{question}</p>
          </div>
        </div>

        {warningCount > 0 && (
          <ul
            aria-label='Warnings'
            className='mx-5 mt-4 space-y-2 overflow-y-auto scrollbar-thin min-h-0'
          >
            {warnings.map((warning, index) => (
              <li
                key={index}
                className='p-2.5 rounded-md border text-sm break-words bg-yellow-50 dark:bg-yellow-950/40 border-yellow-200 dark:border-yellow-900 text-yellow-800 dark:text-yellow-300'
              >
                {warning.message}
              </li>
            ))}
          </ul>
        )}

        <div className='flex justify-end gap-2 px-5 py-4'>
          <Button ref={cancelRef} variant='outline' size='md' onClick={onCancel}>
            Cancel
          </Button>
          <Button variant='solid' size='md' onClick={onConfirm}>
            {warningCount > 0 ? `${label} anyway` : label}
          </Button>
        </div>
      </div>
    </div>
  );
}
