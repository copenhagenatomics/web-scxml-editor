'use client';

import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

/** Explains why an editor came up read-only: config.json couldn't be loaded or is invalid. */
export function ConfigErrorBanner() {
  return (
    <div
      role='alert'
      className='flex items-center gap-3 px-4 py-2 border-b border-default bg-elevated text-sm text-default'
    >
      <TriangleAlert className='h-4 w-4 text-warning flex-shrink-0' />
      <span className='flex-1 min-w-0'>
        Opened read-only because the settings file (config.json) could not be loaded.
      </span>
      <Button size='sm' onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}
