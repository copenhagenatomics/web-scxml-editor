"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import { Code2, Workflow, ChevronRight, Home, Layers, FolderTree } from "lucide-react";
import { TipsPopover, type Tip } from "./tips-popover";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useHostAPIStore } from "@/stores/host-api-store";
import { useEditorStore } from "@/stores/editor-store";
import { Panel, Badge } from "@/components/ui/primitives";
import { formatInitialTooltip, HIERARCHY_ROOT_KEY } from "@/lib/utils/hierarchy-initial-info";
import { ValidationPanel } from "@/components/ui";
import { usePanelStore } from "@/stores/panel-store";
import { isReadOnly } from "@/lib/runtime-config";
import type { ValidationError, ValidationFix } from "@/types/common";

/** Set at build time by next.config.ts (release tag, or the nearest tag locally, e.g. v0.3.9). */
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION;

interface TwoTabLayoutProps {
  codeEditor: React.ReactNode;
  visualDiagram: React.ReactNode;
  /** Read-only state hierarchy tree (the "Tree" tab). */
  treeView: React.ReactNode;
  fileInfo?: {
    name?: string;
    isDirty?: boolean;
  };
  actions?:
    | React.ReactNode
    | ((
        activeTab: TabType,
        setActiveTab: (tab: TabType) => void,
      ) => React.ReactNode);
  validationPanelTab: 'validation' | 'host-alerts';
  onValidationTabChange: (tab: 'validation' | 'host-alerts') => void;
  onValidationClose: () => void;
  onNavigateToLine: (line: number, column: number) => void;
  onApplyValidationFix?: (fix: ValidationFix) => void;
}

export type TabType = "code" | "visual" | "tree";

export const TwoTabLayout: React.FC<TwoTabLayoutProps> = ({
  codeEditor,
  visualDiagram,
  treeView,
  fileInfo,
  actions,
  validationPanelTab,
  onValidationTabChange,
  onValidationClose,
  onNavigateToLine,
  onApplyValidationFix,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>(
    () => useHostAPIStore.getState().requestedTab ?? "code"
  );
  const {
    commands: allCommands, feedbackQueue, executeCommand, dismissFeedback, requestedTab, setRequestedTab,
    hostErrors, dismissHostError, clearHostErrors,
  } = useHostAPIStore();
  // Commands with placement: 'menu' render inside the ⋮ "More options" dropdown
  // (see page.tsx's renderActions) instead of here.
  const commands = allCommands.filter((cmd) => cmd.placement !== 'menu');
  const { hierarchyState, navigateToRoot, navigateUp, initialChildByParent, errors, setFocusTarget } = useEditorStore();
  const { activePanel } = usePanelStore();
  const currentPath = hierarchyState.currentPath;
  const visiblePath = currentPath.slice(-2);
  const hasHiddenSegments = currentPath.length > 2;

  const [isHierarchyPanelOpen, setIsHierarchyPanelOpen] = useState(false);
  const hierarchyPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isHierarchyPanelOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (hierarchyPanelRef.current && !hierarchyPanelRef.current.contains(e.target as Node)) {
        setIsHierarchyPanelOpen(false);
      }
    };
    // Capture phase: the ReactFlow canvas stops propagation of its own
    // mousedown handling, so a bubble-phase listener here never sees clicks
    // on the diagram — capture fires before that, regardless.
    document.addEventListener('mousedown', handleClickOutside, true);
    return () => document.removeEventListener('mousedown', handleClickOutside, true);
  }, [isHierarchyPanelOpen]);

  useEffect(() => {
    if (requestedTab !== null) {
      setActiveTab(requestedTab);
      setRequestedTab(null);
    }
  }, [requestedTab, setRequestedTab]);

  const handleTabChange = useCallback((tab: TabType) => {
    setActiveTab(tab);
  }, []);

  const handleVisualErrorClick = useCallback(
    (error: ValidationError) => {
      if (error.stateId) {
        setFocusTarget({ stateId: error.stateId, targetStateId: error.targetStateId });
        return;
      }
      if (error.line && error.column) {
        setActiveTab("code");
        onNavigateToLine(error.line, error.column);
      }
    },
    [setFocusTarget, onNavigateToLine]
  );

  // The tree has nothing to highlight, so an error with a line opens it in the
  // Code Editor. State-only errors can't be focused from here: the diagram's
  // focus effect needs its nodes already built, which isn't true on a fresh mount.
  const handleTreeErrorClick = useCallback(
    (error: ValidationError) => {
      if (error.line && error.column) {
        setActiveTab("code");
        onNavigateToLine(error.line, error.column);
      }
    },
    [onNavigateToLine]
  );

  const validationOverlay = (onErrorClick: (error: ValidationError) => void, supportsStateHighlight: boolean) =>
    activePanel === 'validation' && (
      <div className='absolute right-4 top-4 bottom-4 z-40'>
        <ValidationPanel
          errors={errors}
          hostErrors={hostErrors}
          isVisible={true}
          activeTab={validationPanelTab}
          onClose={onValidationClose}
          onTabChange={onValidationTabChange}
          onErrorClick={onErrorClick}
          onApplyFix={onApplyValidationFix}
          supportsStateHighlight={supportsStateHighlight}
          onDismissHostError={dismissHostError}
          onClearHostErrors={clearHostErrors}
        />
      </div>
    );

  const editorTips: Tip[] = [
    {
      tab: "code" as const,
      content: (
        <>
          Press{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Ctrl+Space
          </kbd>{" "}
          for autocomplete suggestions
        </>
      ),
    },
    {
      tab: "both" as const,
      content: (
        <>
          Use{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Ctrl+Z
          </kbd>{" "}
          to undo and{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Ctrl+Y
          </kbd>{" "}
          to redo changes
        </>
      ),
    },
    {
      tab: "both" as const,
      content: (
        <>
        You can create a new channel by using {" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            this_
          </kbd>{" "}prefix
        </>
      ),
    },
    {
      tab: "visual" as const,
      content: (
        <>
          Select an edge, then{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Shift+Click
          </kbd>{" "}
          to add waypoints
        </>
      ),
    },
    {
      tab: "visual" as const,
      content: (
        <>
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Shift+Click
          </kbd>{" "}
          near a state's edge to add a connection point;{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Alt+Click
          </kbd>{" "}
          (Mac:{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Option+Click
          </kbd>
          ) a connection point to remove it
        </>
      ),
    },
    {
      tab: "visual" as const,
      content: "Click the plus icon on a simple state to add a child state.",
    },
    {
      tab: "visual" as const,
      content:
        "Click the down arrow on a compound state to navigate inside it.",
    },
    {
      tab: "visual" as const,
      content: (
        <>
          Press{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            Delete
          </kbd>{" "}
          (Windows) or{" "}
          <kbd className='px-1.5 py-0.5 bg-muted rounded text-default font-mono'>
            fn+Delete
          </kbd>{" "}
          (Mac) to remove selected states or transitions
        </>
      ),
    },
    {
      tab: "tree" as const,
      content:
        "The tree is read-only. Use the chevrons to expand or collapse states; edit states in the Visual Diagram or Code Editor.",
    },
  ];

  return (
    <div className='h-full flex flex-col relative'>
      {feedbackQueue.map((item) => (
        <div
          key={item.id}
          className={`absolute bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-start space-x-3 px-4 py-3 rounded-lg shadow-lg text-sm max-w-lg w-full ${
            item.level === "info"
              ? "bg-green-50 dark:bg-green-950/90 border border-green-200 dark:border-green-900 text-green-800 dark:text-green-300"
              : item.level === "warning"
                ? "bg-yellow-50 dark:bg-yellow-950/90 border border-yellow-200 dark:border-yellow-900 text-yellow-800 dark:text-yellow-300"
                : "bg-red-50 dark:bg-red-950/90 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300"
          }`}
        >
          <span className='flex-1 whitespace-pre-wrap'>{item.message}</span>
          <button
            onClick={() => dismissFeedback(item.id)}
            className='shrink-0 font-bold opacity-60 hover:opacity-100'
          >
            ✕
          </button>
        </div>
      ))}

      {/* Combined toolbar */}
      <div className='flex items-center gap-1 px-3 py-2 border-b border-default bg-elevated'>
        {/* Tab switcher icon buttons */}
        <button
          onClick={() => handleTabChange("visual")}
          title="Visual Diagram"
          className={`p-2 rounded-md transition-colors ${
            activeTab === "visual"
              ? "bg-primary-muted text-primary"
              : "text-muted hover:bg-muted hover:text-default"
          }`}
        >
          <Workflow className='h-4 w-4' />
        </button>
        <button
          onClick={() => handleTabChange("tree")}
          title="State Tree"
          className={`p-2 rounded-md transition-colors ${
            activeTab === "tree"
              ? "bg-primary-muted text-primary"
              : "text-muted hover:bg-muted hover:text-default"
          }`}
        >
          <FolderTree className='h-4 w-4' />
        </button>
        <button
          onClick={() => handleTabChange("code")}
          title="Code Editor"
          className={`p-2 rounded-md transition-colors ${
            activeTab === "code"
              ? "bg-primary-muted text-primary"
              : "text-muted hover:bg-muted hover:text-default"
          }`}
        >
          <Code2 className='h-4 w-4' />
        </button>

        {/* Host-registered commands */}
        {commands.length > 0 && (
          <>
            <div className='h-6 w-px bg-[var(--ui-border)] mx-1' />
            {commands.map((cmd) => (
              <button
                key={cmd.id}
                onClick={() => executeCommand(cmd.id)}
                disabled={cmd.isExecuting}
                title={cmd.tooltip}
                className='cursor-pointer flex items-center space-x-2 text-sm px-3 py-1.5 rounded-md border border-primary text-primary bg-elevated hover:bg-primary-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed'
              >
                {cmd.isExecuting && (
                  <span className='h-3.5 w-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin inline-block' />
                )}
                <span>{cmd.label}</span>
              </button>
            ))}
          </>
        )}

        {/* Breadcrumb — visible when navigated into a nested state */}
        {currentPath.length > 0 && (
          <>
            <div className='h-4 w-px bg-[var(--ui-border)] mx-1' />
            <div className='flex items-center gap-0.5 text-sm'>
              <button
                onClick={navigateToRoot}
                className='p-0.5 text-dimmed hover:text-default transition-colors'
                title='Navigate to root'
              >
                <Home className='h-3.5 w-3.5' />
              </button>
              {hasHiddenSegments && (
                <>
                  <ChevronRight className='h-3.5 w-3.5 text-dimmed' />
                  <span className='text-dimmed px-0.5'>…</span>
                </>
              )}
              {visiblePath.map((segment, i) => {
                const isLast = i === visiblePath.length - 1;
                const stepsUp = visiblePath.length - 1 - i;
                return (
                  <React.Fragment key={i}>
                    <ChevronRight className='h-3.5 w-3.5 text-dimmed' />
                    {isLast ? (
                      <span className='text-default font-medium'>{segment}</span>
                    ) : (
                      <button
                        onClick={() => { for (let j = 0; j < stepsUp; j++) navigateUp(); }}
                        className='px-1 text-muted hover:text-default transition-colors'
                        title={`Navigate to ${segment}`}
                      >
                        {segment}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <div className='relative' ref={hierarchyPanelRef}>
              <button
                onClick={() => setIsHierarchyPanelOpen((v) => !v)}
                className='flex items-center gap-1 p-0.5 text-dimmed hover:text-default transition-colors'
                title='Show full state path'
              >
                <Layers className='h-3.5 w-3.5' />
                <Badge>{currentPath.length + 1}</Badge>
              </button>
              {isHierarchyPanelOpen && (
                <div className='absolute left-0 top-full mt-1 z-50'>
                  <Panel
                    title='State Path'
                    onClose={() => setIsHierarchyPanelOpen(false)}
                    widthClass='w-64'
                    className='max-h-[60vh]'
                  >
                    <ul className='py-1'>
                      <li>
                        <button
                          onClick={() => { navigateToRoot(); setIsHierarchyPanelOpen(false); }}
                          className='w-full flex items-center gap-1.5 px-3 py-1.5 text-sm text-muted hover:text-default hover:bg-muted transition-colors'
                          title={formatInitialTooltip(initialChildByParent.get(HIERARCHY_ROOT_KEY))}
                        >
                          <Home className='h-3.5 w-3.5' />
                          Home
                        </button>
                      </li>
                      {currentPath.map((segment, i) => {
                        const isLast = i === currentPath.length - 1;
                        const stepsUp = currentPath.length - 1 - i;
                        const tooltip = formatInitialTooltip(initialChildByParent.get(segment));
                        return (
                          <li key={i}>
                            {isLast ? (
                              <span
                                className='block px-3 py-1.5 pl-7 text-sm font-medium text-default'
                                title={tooltip}
                              >
                                {segment}
                              </span>
                            ) : (
                              <button
                                onClick={() => {
                                  for (let j = 0; j < stepsUp; j++) navigateUp();
                                  setIsHierarchyPanelOpen(false);
                                }}
                                className='w-full text-left px-3 py-1.5 pl-7 text-sm text-muted hover:text-default hover:bg-muted transition-colors'
                                title={tooltip}
                              >
                                {segment}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </Panel>
                </div>
              )}
            </div>
          </>
        )}

        <div className='flex-1' />

        {/* App version, fixed at build time in next.config.ts */}
        {APP_VERSION && (
          <span
            className='mr-2 text-xs text-dimmed tabular-nums whitespace-nowrap hidden sm:inline'
            title={`SCXML ${isReadOnly() ? 'Viewer' : 'Editor'} ${APP_VERSION}`}
          >
            {APP_VERSION}
          </span>
        )}

        {/* Read-only viewer: the tips are all editing gestures, and the host picks the theme. */}
        {!isReadOnly() && (
          <>
            <TipsPopover tips={editorTips} activeTab={activeTab} />

            <ThemeToggle />
          </>
        )}

        {/* Built-in actions (undo/redo + ⋮ menu from page.tsx) */}
        {actions &&
          (typeof actions === "function"
            ? actions(activeTab, setActiveTab)
            : actions)}
      </div>

      {/* Content Area */}
      <div className='flex-1 overflow-hidden'>
        {activeTab === "code" && (
          <div className='h-full p-4 bg-base'>{codeEditor}</div>
        )}
        {activeTab === "visual" && (
          <div className='h-full bg-muted relative'>
            {visualDiagram}
            {validationOverlay(handleVisualErrorClick, true)}
          </div>
        )}
        {activeTab === "tree" && (
          <div className='h-full relative'>
            {treeView}
            {validationOverlay(handleTreeErrorClick, false)}
          </div>
        )}
      </div>
    </div>
  );
};
