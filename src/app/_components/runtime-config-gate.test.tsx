import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { isReadOnly, setRuntimeConfig } from '@/lib/runtime-config';
import { RuntimeConfigGate } from './runtime-config-gate';

vi.mock('@vercel/analytics/react', () => ({ Analytics: () => <div>analytics</div> }));

const Mode = () => <div>{isReadOnly() ? 'viewer' : 'editor'}</div>;

describe('RuntimeConfigGate', () => {
  afterEach(() => {
    cleanup();
    delete window.__SCXML_CONFIG__;
    setRuntimeConfig({ readOnly: false, loadFailed: false });
  });

  it('mounts nothing until config.json has arrived, then the editor with analytics', async () => {
    let resolve!: (config: unknown) => void;
    window.__SCXML_CONFIG__ = new Promise((r) => { resolve = r; });
    const child = vi.fn(Mode);
    const Child = child as unknown as typeof Mode;
    render(<RuntimeConfigGate><Child /></RuntimeConfigGate>);
    await Promise.resolve();
    expect(child).not.toHaveBeenCalled();

    resolve({ readOnly: false });
    expect(await screen.findByText('editor')).toBeInTheDocument();
    expect(screen.getByText('analytics')).toBeInTheDocument();
  });

  it('mounts the viewer without analytics', async () => {
    window.__SCXML_CONFIG__ = Promise.resolve({ readOnly: true });
    render(<RuntimeConfigGate><Mode /></RuntimeConfigGate>);
    expect(await screen.findByText('viewer')).toBeInTheDocument();
    expect(screen.queryByText('analytics')).not.toBeInTheDocument();
  });
});
