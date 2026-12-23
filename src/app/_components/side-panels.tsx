'use client';

import { useCallback } from 'react';
import { ChannelMappingPanel, ConfigPanel, EventsPanel, GithubPanel } from '@/components/ui';
import { isReadOnly } from '@/lib/runtime-config';
import { deleteConfigField, getConfigFieldUsage, updateConfigFieldExpr, updateConfigFieldType } from '@/lib/utils/datamodel-extractor';
import { useEditorStore } from '@/stores/editor-store';
import { useHostAPIStore } from '@/stores/host-api-store';
import { usePanelStore } from '@/stores/panel-store';
import type { ConfigValue } from '@/types/host-api';

export interface SidePanelsProps {
  onEntriesChange: (values: ConfigValue[]) => void;
  onContentChange: (content: string) => void;
}

export function SidePanels({ onEntriesChange, onContentChange }: SidePanelsProps) {
  const { activePanel, setActivePanel } = usePanelStore();
  const content = useEditorStore(state => state.content);
  const showFeedback = useHostAPIStore(state => state.showFeedback);
  const handleClose = useCallback(() => setActivePanel(null), [setActivePanel]);

  // Config / channel mapping / events / GitHub all edit the document, so the
  // read-only viewer never shows them, whichever tab renders this. Checked
  // here rather than by each caller so a new tab can't forget it. After the
  // hooks above, which must run on every render.
  if (isReadOnly()) return null;

  return (
    <>
      <ConfigPanel
        isVisible={activePanel === 'config'}
        onClose={handleClose}
        scxmlContent={content}
        onEntriesChange={onEntriesChange}
        onFieldChange={(name, newValue) => {
          onContentChange(updateConfigFieldExpr(content, name, newValue));
        }}
        onTypeChange={(name, newType) => {
          onContentChange(updateConfigFieldType(content, name, newType));
        }}
        onDeleteField={(name) => {
          const usage = getConfigFieldUsage(content, name);
          if (usage.length > 0) {
            showFeedback(`Cannot delete 'conf_${name}': still referenced in ${usage.join(', ')}`, 'error');
            return;
          }
          onContentChange(deleteConfigField(content, name));
          showFeedback('Config value deleted.', 'info');
        }}
        onAddField={(name, defaultValue) => {
          const node = `\n    <data id="conf_${name}" expr="${defaultValue}" confType="string"/>`;
          const next = content.includes('</datamodel>')
            ? content.replace('</datamodel>', `${node}\n  </datamodel>`)
            : content.replace('</scxml>', `\n  <datamodel>${node}\n  </datamodel>\n</scxml>`);
          onContentChange(next);
        }}
      />
      <ChannelMappingPanel
        isVisible={activePanel === 'channelMapping'}
        onClose={handleClose}
        scxmlContent={content}
      />
      <EventsPanel
        isVisible={activePanel === 'events'}
        onClose={handleClose}
      />
      <GithubPanel
        isVisible={activePanel === 'github'}
        onClose={handleClose}
      />
    </>
  );
}
