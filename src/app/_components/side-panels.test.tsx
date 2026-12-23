import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { usePanelStore } from '@/stores/panel-store';
import { SidePanels } from './side-panels';

// SidePanels hides itself in the read-only viewer, so every tab that renders
// it (Code, Visual, Tree, and any later one) is covered without its own check.
describe('SidePanels', () => {
  const renderPanels = () =>
    render(<SidePanels onEntriesChange={() => {}} onContentChange={() => {}} />);

  afterEach(() => {
    cleanup();
    setRuntimeConfig({ readOnly: false, loadFailed: false });
    usePanelStore.setState({ activePanel: null });
  });

  it('shows the open panel in the editor', () => {
    setRuntimeConfig({ readOnly: false, loadFailed: false });
    usePanelStore.setState({ activePanel: 'config' });

    renderPanels();

    expect(screen.getByText('Config Values')).toBeInTheDocument();
  });

  it('renders nothing in the read-only viewer, even with a panel open', () => {
    setRuntimeConfig({ readOnly: true, loadFailed: false });
    usePanelStore.setState({ activePanel: 'config' });

    const { container } = renderPanels();

    expect(screen.queryByText('Config Values')).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();
  });
});
