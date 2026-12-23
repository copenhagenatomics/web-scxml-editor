'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { isReadOnly, loadRuntimeConfig, setRuntimeConfig } from '@/lib/runtime-config';

/**
 * Mounts the app only once config.json has decided between editor and viewer, so nothing
 * below ever renders, or installs a listener, in the wrong mode.
 *
 * Host calls made meanwhile are safe as long as they go through `onReady`: the pre-ready
 * stub queues those until useHostAPIBridge mounts. The spinner matches the one page.tsx
 * shows while it waits for the host's document.
 */
export function RuntimeConfigGate({ children }: { children: ReactNode }) {
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadRuntimeConfig().then((config) => {
      if (cancelled) return;
      setRuntimeConfig(config);
      setIsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!isLoaded) {
    return (
      <div className='flex items-center justify-center h-screen bg-base'>
        <div className='h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin' />
      </div>
    );
  }

  return (
    <>
      {children}
      {/* The viewer runs inside Plots (incl. offline on-prem sites): no analytics. */}
      {!isReadOnly() && <Analytics />}
    </>
  );
}
