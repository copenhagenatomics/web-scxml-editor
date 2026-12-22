'use client';

import { XMLEditor, type XMLEditorRef } from '@/components/editor';
import { ValidationPanel } from '@/components/ui';
import { isReadOnly } from '@/lib/runtime-config';
import { useIsDark } from '@/lib/theme/use-is-dark';
import { useEditorStore } from '@/stores/editor-store';
import { useHostAPIStore } from '@/stores/host-api-store';
import { usePanelStore } from '@/stores/panel-store';
import type { ValidationError, ValidationFix } from '@/types/common';
import type { ConfigValue } from '@/types/host-api';
import { SidePanels } from './side-panels';

export interface CodeEditorPaneProps {
  editorRef: React.RefObject<XMLEditorRef | null>;
  onContentChange: (content: string) => void;
  onErrorClick: (error: ValidationError) => void;
  /** Omitted in the read-only viewer, which hides the validation panel's fix buttons. */
  onApplyValidationFix?: (fix: ValidationFix) => void;
  validationPanelTab: 'validation' | 'host-alerts';
  onValidationTabChange: (tab: 'validation' | 'host-alerts') => void;
  onValidationClose: () => void;
  onEntriesChange: (values: ConfigValue[]) => void;
  onEditorMount?: () => void;
}

export function CodeEditorPane({
  editorRef,
  onContentChange,
  onErrorClick,
  onApplyValidationFix,
  validationPanelTab,
  onValidationTabChange,
  onValidationClose,
  onEntriesChange,
  onEditorMount,
}: CodeEditorPaneProps) {
  const { content, errors } = useEditorStore();
  const { activePanel } = usePanelStore();
  const hostErrors = useHostAPIStore(state => state.hostErrors);
  const dismissHostError = useHostAPIStore(state => state.dismissHostError);
  const clearHostErrors = useHostAPIStore(state => state.clearHostErrors);
  const pendingConfirmation = useHostAPIStore(state => state.pendingConfirmation);
  const confirmPendingCommand = useHostAPIStore(state => state.confirmPendingCommand);
  const cancelPendingCommand = useHostAPIStore(state => state.cancelPendingCommand);
  const isDark = useIsDark();

  return (
    <div className='flex gap-4 h-full overflow-hidden'>
      <div className='flex-1 min-w-0 h-full'>
        <XMLEditor
          ref={editorRef}
          value={content}
          onChange={onContentChange}
          errors={errors}
          height='100%'
          theme={isDark ? 'dark' : 'light'}
          onMount={onEditorMount}
          readOnly={isReadOnly()}
        />
      </div>
      <div className='shrink-0 h-full'>
        <ValidationPanel
          errors={errors}
          hostErrors={hostErrors}
          isVisible={activePanel === 'validation'}
          activeTab={validationPanelTab}
          onClose={onValidationClose}
          onTabChange={onValidationTabChange}
          onErrorClick={onErrorClick}
          onApplyFix={onApplyValidationFix}
          onDismissHostError={dismissHostError}
          onClearHostErrors={clearHostErrors}
          pendingConfirmation={pendingConfirmation}
          onConfirmPending={confirmPendingCommand}
          onCancelPending={cancelPendingCommand}
        />
        {/* Config / channel mapping / events / GitHub all edit the document. */}
        {!isReadOnly() && (
          <SidePanels onEntriesChange={onEntriesChange} onContentChange={onContentChange} />
        )}
      </div>
    </div>
  );
}
