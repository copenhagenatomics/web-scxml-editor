'use client';

import { StateTreeView } from '@/components/layout/state-tree-view';
import { useEditorStore } from '@/stores/editor-store';
import type { ConfigValue } from '@/types/host-api';
import { SidePanels } from './side-panels';

export interface TreeViewPaneProps {
  onEntriesChange: (values: ConfigValue[]) => void;
  onContentChange: (content: string) => void;
}

export function TreeViewPane({ onEntriesChange, onContentChange }: TreeViewPaneProps) {
  const content = useEditorStore(state => state.content);
  // TwoTabLayout switches to the Visual tab when a focus target is set, and
  // the diagram then navigates to and highlights the state.
  const setFocusTarget = useEditorStore(state => state.setFocusTarget);

  return (
    <div className='h-full relative'>
      <StateTreeView scxmlContent={content} onOpenState={setFocusTarget} />
      {/* Same overlay as the Visual tab, so the toolbar's panels (GitHub, etc.) still open here.
          Hidden in the read-only viewer by SidePanels itself. */}
      <div className='absolute right-0 top-0 h-full flex pointer-events-none z-20'>
        <div className='pointer-events-auto h-full flex'>
          <SidePanels onEntriesChange={onEntriesChange} onContentChange={onContentChange} />
        </div>
      </div>
    </div>
  );
}
