'use client';

import { type XMLEditorRef } from '@/components/editor';
import { TwoTabLayout, type TabType } from '@/components/layout';
import { ErrorBoundary, UndoRedoControls } from '@/components/ui';
import { ValidationStatusBadge } from '@/components/ui/validation-status-badge';
import { HistoryManager } from '@/lib/history/history-manager';
import { getRuntimeConfig, isReadOnly } from '@/lib/runtime-config';
import { hasVisualMetadata } from '@/lib/utils';
import { useEditorStore } from '@/stores/editor-store';
import { useHostAPIStore } from '@/stores/host-api-store';
import { usePanelStore } from '@/stores/panel-store';
import type { ValidationError, ValidationFix } from '@/types/common';
import { applyValidationFix } from '@/lib/utils/validation-fix';
import { Download, Eye, FileText, Github, MoreVertical, Upload as UploadIcon } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { CodeEditorPane } from './_components/code-editor-pane';
import { CommandConfirmationOverlay } from './_components/command-confirmation-overlay';
import { ConfigErrorBanner } from './_components/config-error-banner';
import { DraftRestoreBanner } from './_components/draft-restore-banner';
import { PdfExportOverlay } from './_components/pdf-export-overlay';
import { RuntimeConfigGate } from './_components/runtime-config-gate';
import { TreeViewPane } from './_components/tree-view-pane';
import { VisualEditorPane, type DiagramChangeType } from './_components/visual-editor-pane';
import { WelcomeScreen } from './_components/welcome-screen';
import { useContentValidation } from './_hooks/use-content-validation';
import { useDownload } from './_hooks/use-download';
import { useDraftAutosave } from './_hooks/use-draft-autosave';
import { useFileOperations } from './_hooks/use-file-operations';
import { useHistoryRestore } from './_hooks/use-history-restore';
import { useHostAPIBridge } from './_hooks/use-host-api-bridge';
import { useInitialLoad } from './_hooks/use-initial-load';
import { useMoreMenu } from './_hooks/use-more-menu';

export default function Home() {
  return (
    <RuntimeConfigGate>
      <ScxmlApp />
    </RuntimeConfigGate>
  );
}

/**
 * The app itself. When config.json says read-only (see src/lib/runtime-config.ts), it
 * drops every edit entry point below and refuses any content change that isn't the
 * diagram's own first layout.
 */
function ScxmlApp() {
  // --- Store subscriptions ---
  const { content, errors, fileInfo, isDirty, setContent } = useEditorStore();
  const { activePanel, setActivePanel } = usePanelStore();
  const hostErrors = useHostAPIStore(state => state.hostErrors);
  const requestedValidationTab = useHostAPIStore(state => state.requestedValidationTab);
  const { setRequestedValidationTab, cancelPendingCommand } = useHostAPIStore();
  // Host-registered commands opted into rendering inside this "More options" menu
  // (placement: 'menu') rather than as their own toolbar button.
  const menuCommands = useHostAPIStore(
    useShallow(state => state.commands.filter(cmd => cmd.placement === 'menu'))
  );
  const executeCommand = useHostAPIStore(state => state.executeCommand);

  // --- Stable instances ---
  const historyManager = useMemo(() => HistoryManager.getInstance(), []);

  // --- Custom hooks ---
  const { isInitialLoading } = useInitialLoad();
  const { isUpdatingFromHistory, currentHistoryActionType, handleHistoryRestore } = useHistoryRestore();
  const { fileInputRef, handleFileLoad, handleFileError, handleCreateNewDocument, handleNewFileUpload, handleFileInputChange } = useFileOperations();
  const { handleDownloadClean, handleDownloadWithVisualData, handleDownloadPdf } = useDownload();
  const { isMoreMenuOpen, setIsMoreMenuOpen, moreMenuRef } = useMoreMenu();
  // Before useHostAPIBridge: it must already be subscribed when the host calls loadScxml.
  const { draftBanner, restoreDraft, discardDraft, discardRestoredChanges, dismissRestoredNotice } =
    useDraftAutosave({ enabled: !isReadOnly() });
  const draftBannerElement = (
    <DraftRestoreBanner
      state={draftBanner}
      onRestore={restoreDraft}
      onDiscard={discardDraft}
      onDiscardRestored={discardRestoredChanges}
      onDismissRestored={dismissRestoredNotice}
    />
  );
  const configErrorElement = getRuntimeConfig().loadFailed && <ConfigErrorBanner />;
  const { handleEntriesChange } = useHostAPIBridge();
  useContentValidation();

  // --- Local state ---
  const [validationPanelTab, setValidationPanelTab] = React.useState<'validation' | 'host-alerts'>('validation');

  // --- Refs ---
  const editorRef = useRef<XMLEditorRef>(null);
  const pendingNavigateRef = useRef<{ line: number; column: number } | null>(null);
  const normalizeCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (normalizeCommitTimerRef.current) clearTimeout(normalizeCommitTimerRef.current);
    };
  }, []);

  // A pending normalize-commit from typing has no useful work left once a
  // history restore has replaced the content it was scheduled for — drop it
  // instead of letting it fire later against whatever is then current.
  useEffect(() => {
    if (isUpdatingFromHistory && normalizeCommitTimerRef.current) {
      clearTimeout(normalizeCommitTimerRef.current);
      normalizeCommitTimerRef.current = null;
    }
  }, [isUpdatingFromHistory]);

  // --- Derived ---
  const totalErrors = useMemo(
    () => errors.filter(e => e.severity === 'error').length + hostErrors.filter(e => e.level === 'error').length,
    [errors, hostErrors]
  );
  const totalWarnings = useMemo(
    () => errors.filter(e => e.severity === 'warning').length + hostErrors.filter(e => e.level === 'warning').length,
    [errors, hostErrors]
  );

  // --- Handlers ---
  const handleContentChange = useCallback(
    (newContent: string) => {
      if (isReadOnly()) return;
      // Update immediately, un-normalized, so live preview/validation keep
      // up with every keystroke without rewriting the buffer under the
      // user's cursor. The auto-<parallel>-wrap normalization only commits
      // once typing pauses, piggybacking on the same 500ms debounce boundary
      // trackTextEdit already uses for history entries.
      setContent(newContent, { immediate: false });
      if (!isUpdatingFromHistory) historyManager.trackTextEdit(newContent);

      if (normalizeCommitTimerRef.current) clearTimeout(normalizeCommitTimerRef.current);
      normalizeCommitTimerRef.current = setTimeout(() => {
        normalizeCommitTimerRef.current = null;
        setContent(useEditorStore.getState().content, { immediate: true });
      }, 500);
    },
    [setContent, historyManager, isUpdatingFromHistory]
  );

  const handleSCXMLChangeFromDiagram = useCallback(
    (newContent: string, changeType?: DiagramChangeType) => {
      // The viewer still lets the diagram write back its automatic first layout
      // (viz:xywh): rendering depends on it, and it is no user edit (it becomes the
      // clean baseline below). Every other diagram change is refused.
      if (isReadOnly() && changeType !== 'layout-init') return;
      const wasClean = !useEditorStore.getState().isDirty;
      setContent(newContent);
      // The diagram's automatic first layout (adding viz:xywh to a document that
      // had none) is not a user edit: if nothing was edited yet, it becomes part of
      // the baseline, so it doesn't count as unsaved changes (draft / leave prompt).
      if (changeType === 'layout-init' && wasClean) {
        useEditorStore.getState().markSaved();
      }
      // Track the post-normalization content (already computed synchronously
      // by setContent above), not the pre-normalization newContent, so a
      // history entry always matches what was actually live at that point.
      if (!isUpdatingFromHistory) {
        historyManager.trackDiagramChange(
          useEditorStore.getState().content,
          undefined,
          changeType === 'layout-init' ? 'position' : changeType
        );
      }
    },
    [setContent, historyManager, isUpdatingFromHistory]
  );

  // A Validation panel fix is a discrete edit like a diagram change: applied at once, with its own
  // undo entry (not merged into the debounced typing history).
  const handleApplyValidationFix = useCallback(
    (fix: ValidationFix) => {
      const current = useEditorStore.getState().content;
      const fixed = applyValidationFix(current, fix);
      if (fixed !== current) handleSCXMLChangeFromDiagram(fixed, 'property');
    },
    [handleSCXMLChangeFromDiagram]
  );

  const handleErrorClick = useCallback((error: ValidationError) => {
    if (error.line && error.column && editorRef.current) {
      editorRef.current.navigateToLine(error.line, error.column);
    }
  }, []);

  const handleEditorMount = useCallback(() => {
    const pending = pendingNavigateRef.current;
    if (pending) {
      pendingNavigateRef.current = null;
      editorRef.current?.navigateToLine(pending.line, pending.column);
    }
  }, []);

  const handleValidationClose = useCallback(() => {
    setActivePanel(null);
    setValidationPanelTab('validation');
  }, [setActivePanel]);

  // --- Effects ---
  // Open requested validation tab driven by host API
  useEffect(() => {
    if (requestedValidationTab !== null) {
      setValidationPanelTab(requestedValidationTab);
      setActivePanel('validation');
      setRequestedValidationTab(null);
    }
  }, [requestedValidationTab, setRequestedValidationTab, setActivePanel]);

  // A command confirmation (a modal, CommandConfirmationOverlay) opens the Validation panel behind
  // it, so the warnings stay listed after Cancel. Closing the panel (or replacing it with another
  // panel) answers a still-open confirmation with "cancel". Keyed on activePanel changes only, so the render that
  // sets a confirmation, before the effect above opens the panel, does not cancel it.
  useEffect(() => {
    if (activePanel !== 'validation') cancelPendingCommand();
  }, [activePanel, cancelPendingCommand]);

  // --- Render ---
  const renderActions = useCallback(
    (activeTab: TabType, setActiveTab: (tab: TabType) => void) => (
      <>
        {!isReadOnly() && (
          <>
            <input
              ref={fileInputRef}
              type='file'
              accept='.scxml,.xml'
              onChange={handleFileInputChange}
              className='hidden'
            />

            {/* Also owns the Ctrl+Z / Ctrl+Y listeners, so they go with it. */}
            <UndoRedoControls onUndo={handleHistoryRestore} onRedo={handleHistoryRestore} />
          </>
        )}

        <ValidationStatusBadge
          errorCount={totalErrors}
          warningCount={totalWarnings}
          isOpen={activePanel === 'validation'}
          onClick={() => {
            const opening = activePanel !== 'validation';
            setActivePanel(opening ? 'validation' : null);
            if (!opening) setValidationPanelTab('validation');
          }}
        />

        {!isReadOnly() && (
          <button
            onClick={() => setActivePanel(activePanel === 'github' ? null : 'github')}
            title='GitHub'
            className='p-2 rounded-md text-muted hover:bg-muted hover:text-default transition-colors'
          >
            <Github className='h-4 w-4' />
          </button>
        )}

        <div className='h-6 w-px bg-[var(--ui-border)]' />

        <div className='relative' ref={moreMenuRef}>
          <button
            onClick={() => setIsMoreMenuOpen(v => !v)}
            className='p-2 rounded-md text-muted hover:bg-muted hover:text-default transition-colors'
            title='More options'
          >
            <MoreVertical className='h-4 w-4' />
          </button>

          {isMoreMenuOpen && (
            <div className='absolute right-0 top-full mt-1 w-48 bg-elevated border border-default rounded-lg shadow-lg z-50 py-1'>
              {!isReadOnly() && (
                <button
                  onClick={() => { handleNewFileUpload(); setIsMoreMenuOpen(false); }}
                  className='w-full flex items-center gap-3 px-4 py-2 text-sm text-default hover:bg-muted transition-colors'
                >
                  <UploadIcon className='h-4 w-4 text-muted' />
                  Upload
                </button>
              )}
              <button
                onClick={() => { handleDownloadClean(); setIsMoreMenuOpen(false); }}
                className='w-full flex items-center gap-3 px-4 py-2 text-sm text-default hover:bg-muted transition-colors'
              >
                <Download className='h-4 w-4 text-muted' />
                Clean SCXML
              </button>
              {hasVisualMetadata(content) && (
                <button
                  onClick={() => { handleDownloadWithVisualData(); setIsMoreMenuOpen(false); }}
                  className='w-full flex items-center gap-3 px-4 py-2 text-sm text-default hover:bg-muted transition-colors'
                >
                  <Eye className='h-4 w-4 text-muted' />
                  Download
                </button>
              )}
              <button
                onClick={() => { handleDownloadPdf(activeTab, setActiveTab); setIsMoreMenuOpen(false); }}
                className='w-full flex items-center gap-3 px-4 py-2 text-sm text-default hover:bg-muted transition-colors'
              >
                <FileText className='h-4 w-4 text-muted' />
                Export PDF
              </button>
              {menuCommands.map(cmd => (
                <button
                  key={cmd.id}
                  onClick={() => { executeCommand(cmd.id); setIsMoreMenuOpen(false); }}
                  disabled={cmd.isExecuting}
                  title={cmd.tooltip}
                  className='w-full flex items-center gap-3 px-4 py-2 text-sm text-default hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed'
                >
                  {cmd.isExecuting ? (
                    <span className='h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin inline-block' />
                  ) : (
                    <Download className='h-4 w-4 text-muted' />
                  )}
                  {cmd.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </>
    ),
    [
      fileInputRef, handleFileInputChange, handleHistoryRestore,
      activePanel, setActivePanel, totalErrors, totalWarnings,
      moreMenuRef, isMoreMenuOpen, setIsMoreMenuOpen,
      handleNewFileUpload, handleDownloadClean, handleDownloadWithVisualData, handleDownloadPdf, content,
      menuCommands, executeCommand,
    ]
  );

  return (
    <ErrorBoundary>
      <div className='min-h-screen bg-base overflow-hidden'>
        {isInitialLoading ? (
          <div className='flex items-center justify-center h-screen bg-base'>
            <div className='h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin' />
          </div>
        ) : !content ? (
          isReadOnly() ? (
            // The viewer only ever shows what its host pushes: no upload / create-new.
            <div className='h-screen flex flex-col bg-base text-sm text-muted'>
              {configErrorElement}
              <div className='flex-1 flex items-center justify-center'>No SCXML loaded</div>
            </div>
          ) : (
            <>
              {draftBannerElement}
              <WelcomeScreen
                onFileLoad={handleFileLoad}
                onFileError={handleFileError}
                onCreateNew={handleCreateNewDocument}
              />
            </>
          )
        ) : (
          <div className='h-screen flex flex-col'>
            {configErrorElement}
            {draftBannerElement}
            <div className='flex-1 min-h-0 relative'>
              <TwoTabLayout
                codeEditor={
                  <CodeEditorPane
                    editorRef={editorRef}
                    onContentChange={handleContentChange}
                    onErrorClick={handleErrorClick}
                    onApplyValidationFix={isReadOnly() ? undefined : handleApplyValidationFix}
                    validationPanelTab={validationPanelTab}
                    onValidationTabChange={setValidationPanelTab}
                    onValidationClose={handleValidationClose}
                    onEntriesChange={handleEntriesChange}
                    onEditorMount={handleEditorMount}
                  />
                }
                visualDiagram={
                  <VisualEditorPane
                    onSCXMLChange={handleSCXMLChangeFromDiagram}
                    isUpdatingFromHistory={isUpdatingFromHistory}
                    historyActionType={currentHistoryActionType}
                    onEntriesChange={handleEntriesChange}
                    onContentChange={handleContentChange}
                  />
                }
                treeView={
                  <TreeViewPane
                    onEntriesChange={handleEntriesChange}
                    onContentChange={handleContentChange}
                  />
                }
                fileInfo={{ name: fileInfo?.name, isDirty }}
                actions={renderActions}
                validationPanelTab={validationPanelTab}
                onValidationTabChange={setValidationPanelTab}
                onValidationClose={handleValidationClose}
                onApplyValidationFix={isReadOnly() ? undefined : handleApplyValidationFix}
                onNavigateToLine={(line, column) => {
                  pendingNavigateRef.current = { line, column };
                }}
              />
            </div>
            <PdfExportOverlay />
            <CommandConfirmationOverlay />
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
