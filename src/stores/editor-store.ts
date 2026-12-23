import { create } from 'zustand';
import type { ValidationError, FileInfo, EditorState } from '@/types/common';
import type { InitialChildInfo } from '@/lib/utils/hierarchy-initial-info';
import { SCXMLParser } from '@/lib/parsers/scxml-parser';
import { normalizeParallelGroups } from '@/lib/utils/parallel-group-normalization';

/**
 * Best-effort: wraps 2+ initial-state work trees into a real <parallel>
 * element (and unwraps back to flat siblings when they no longer qualify),
 * live, on the actual document content — not a display/export-only
 * transform. Returns the input unchanged if the XML doesn't parse (typing
 * mid-edit) or nothing needs to change.
 */
function normalizeContent(content: string): string {
  const parser = new SCXMLParser();
  const parseResult = parser.parse(content);
  if (!parseResult.success || !parseResult.data) return content;

  const { changed } = normalizeParallelGroups(parseResult.data);
  if (!changed) return content;

  parser.getVisualMetadataManager().extractAllVisualMetadata(parseResult.data);
  return parser.serialize(parseResult.data, true);
}

// Hierarchy navigation state
export interface HierarchyState {
  currentPath: string[];        // Path from root to current level ['stateB', 'stateB2']
  currentParentId: string | null;  // ID of current container we're inside
  navigationHistory: string[][];   // Stack for back navigation
  visibleNodes: Set<string>;      // IDs of nodes to show at current level
}

interface EditorStore extends EditorState {
  fileInfo: FileInfo | null;
  // Incremented by every setFileInfo() call (a document load: upload, create-new,
  // GitHub pull, host loadScxml) — but not by markSaved(), which only moves the
  // dirty-tracking baseline. Lets the draft autosave tell "a new document was
  // loaded" apart from "the current one was saved".
  loadGeneration: number;

  // Hierarchy navigation state
  hierarchyState: HierarchyState;
  // Initial child(ren) info per parent state id, keyed for the hierarchy
  // index panel's hover tooltip (HIERARCHY_ROOT_KEY for top-level).
  initialChildByParent: Map<string, InitialChildInfo[]>;
  // Cross-component request to navigate the diagram to and highlight a
  // specific state (e.g. from clicking a validation error, or double-clicking
  // a row in the State Tree). Consumed and cleared by VisualDiagram, which
  // waits for its first parse if it was only just mounted. TwoTabLayout
  // switches to the Visual tab whenever one is set.
  focusTarget: FocusTarget | null;

  // Actions
  setContent: (content: string, options?: { immediate?: boolean }) => void;
  setErrors: (errors: ValidationError[]) => void;
  setFileInfo: (fileInfo: FileInfo | null) => void;
  markDirty: () => void;
  markClean: () => void;
  // Make the current content the new dirty-tracking baseline (e.g. after a
  // successful GitHub push), without counting as a document load.
  markSaved: () => void;
  reset: () => void;

  // Hierarchy navigation actions
  navigateIntoState: (stateId: string) => void;
  navigateUp: () => void;
  navigateToRoot: () => void;
  setVisibleNodes: (nodes: Set<string>) => void;
  setInitialChildByParent: (map: Map<string, InitialChildInfo[]>) => void;
  setFocusTarget: (target: FocusTarget | null) => void;
}

export interface FocusTarget {
  stateId: string;
  targetStateId?: string;
  /**
   * What to show when `stateId` has no diagram node. That happens for a parallel
   * region, which the diagram draws as a column rather than a node: the diagram
   * opens this state instead (its parallel), or the top level if null.
   */
  fallbackEnterStateId?: string | null;
}

const initialState: EditorState = {
  content: '',
  isDirty: false,
  errors: []
};

const initialHierarchyState: HierarchyState = {
  currentPath: [],
  currentParentId: null,
  navigationHistory: [],
  visibleNodes: new Set(),
};

export const useEditorStore = create<EditorStore>((set, get) => ({
  ...initialState,
  fileInfo: null,
  loadGeneration: 0,
  hierarchyState: initialHierarchyState,
  initialChildByParent: new Map(),
  focusTarget: null,

  setContent: (content: string, options?: { immediate?: boolean }) => {
    const immediate = options?.immediate ?? true;
    const normalized = immediate ? normalizeContent(content) : content;
    set({
      content: normalized,
      isDirty: normalized !== (get().fileInfo?.content || '')
    });
  },

  setErrors: (errors: ValidationError[]) => {
    set({ errors });
  },

  setFileInfo: (fileInfo: FileInfo | null) => {
    const normalized = fileInfo ? normalizeContent(fileInfo.content) : '';
    // Keep fileInfo.content/size in sync with the normalized buffer so the
    // dirty-tracking baseline in setContent() compares against what's
    // actually loaded, not the pre-normalization original.
    const normalizedFileInfo = fileInfo ? { ...fileInfo, content: normalized, size: normalized.length } : null;
    set({
      fileInfo: normalizedFileInfo,
      content: normalized,
      isDirty: false,
      errors: [],
      loadGeneration: get().loadGeneration + 1,
    });
  },

  markDirty: () => {
    set({ isDirty: true });
  },

  markClean: () => {
    set({ isDirty: false });
  },

  markSaved: () => {
    const { content, fileInfo } = get();
    if (!fileInfo) {
      set({ isDirty: false });
      return;
    }
    set({
      fileInfo: { ...fileInfo, content, size: content.length },
      isDirty: false,
    });
  },

  reset: () => {
    set({
      ...initialState,
      fileInfo: null,
      hierarchyState: initialHierarchyState,
      initialChildByParent: new Map(),
      focusTarget: null,
    });
  },

  // Hierarchy navigation implementations
  navigateIntoState: (stateId: string) => {
    const currentState = get().hierarchyState;
    const newPath = [...currentState.currentPath, stateId];
    const newHistory = [...currentState.navigationHistory, currentState.currentPath];

    set({
      hierarchyState: {
        ...currentState,
        currentPath: newPath,
        currentParentId: stateId,
        navigationHistory: newHistory,
        visibleNodes: new Set(), // Will be populated by the diagram
      }
    });
  },

  navigateUp: () => {
    const currentState = get().hierarchyState;
    if (currentState.currentPath.length === 0) return;

    const newPath = currentState.currentPath.slice(0, -1);
    const newParentId = newPath.length > 0 ? newPath[newPath.length - 1] : null;
    const newHistory = [...currentState.navigationHistory, currentState.currentPath];

    set({
      hierarchyState: {
        ...currentState,
        currentPath: newPath,
        currentParentId: newParentId,
        navigationHistory: newHistory,
        visibleNodes: new Set(), // Will be populated by the diagram
      }
    });
  },

  navigateToRoot: () => {
    const currentState = get().hierarchyState;
    const newHistory = currentState.currentPath.length > 0
      ? [...currentState.navigationHistory, currentState.currentPath]
      : currentState.navigationHistory;

    set({
      hierarchyState: {
        currentPath: [],
        currentParentId: null,
        navigationHistory: newHistory,
        visibleNodes: new Set(), // Will be populated by the diagram
      }
    });
  },

  setVisibleNodes: (nodes: Set<string>) => {
    set({
      hierarchyState: {
        ...get().hierarchyState,
        visibleNodes: nodes
      }
    });
  },

  setInitialChildByParent: (map: Map<string, InitialChildInfo[]>) => {
    set({ initialChildByParent: map });
  },

  setFocusTarget: (target) => {
    set({ focusTarget: target });
  },
}));