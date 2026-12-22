'use client';

import { useMemo } from 'react';
import { CommandConfirmationDialog } from '@/components/ui';
import { useEditorStore } from '@/stores/editor-store';
import { useHostAPIStore } from '@/stores/host-api-store';

// Shows a host command's pending warnings confirmation (requiresValidScxml:
// 'errors-confirm-warnings') as a centered modal over the whole app.
export function CommandConfirmationOverlay() {
  const pendingConfirmation = useHostAPIStore((state) => state.pendingConfirmation);
  const confirmPendingCommand = useHostAPIStore((state) => state.confirmPendingCommand);
  const cancelPendingCommand = useHostAPIStore((state) => state.cancelPendingCommand);
  const errors = useEditorStore((state) => state.errors);
  const warnings = useMemo(() => errors.filter((e) => e.severity === 'warning'), [errors]);

  if (!pendingConfirmation) return null;

  return (
    <CommandConfirmationDialog
      label={pendingConfirmation.label}
      warnings={warnings}
      onConfirm={confirmPendingCommand}
      onCancel={cancelPendingCommand}
    />
  );
}
