# Feature: Read-Only Viewer

## Purpose

A mode of this app that only displays an SCXML document (diagram and code) and can't change it, for embedding in Plots (Copenhagen Atomics' machine monitoring web app). Plots shows a machine's SCXML on its System Info page and must never let a viewer edit it. It is the same build as the editor: the `config.json` served next to it decides.

## User behavior

- The host (Plots) pushes the document with `ScxmlEditorAPI.loadScxml(xml)`, as LoopControl does. With nothing pushed, the viewer shows "No SCXML loaded" instead of the Welcome screen (no upload, no create-new).
- Users can switch between the Visual and Code tabs, pan, zoom, fit view, use the minimap, drill into states that have children (and back out via the breadcrumb), hover a transition for its event/condition tooltip, click a state to see its State Actions panel (onentry, onexit and event reactions, plus whether it is an Initial / Final state) view-only, click a transition to see its event, condition and actions in a view-only Transition panel, open the Validation panel, and download (clean SCXML, SCXML with visual data, PDF).
- Nothing edits: no dragging, connecting, reconnecting, resizing, renaming, deleting, adding states or notes, waypoints, anchors, copy/cut/paste, undo/redo, typing in the code editor, validation one-click fixes, or side panels (config, channel mapping, events, GitHub).
- The theme follows the host's `?theme=dark|light` URL param, which Plots always passes. There is no theme toggle.
- If `config.json` can't be loaded or is invalid, the app opens read-only with a banner saying so and a Reload button. In an editor deployment (LoopControl) that banner is the only sign of what went wrong.

## UI behavior

- Toolbar: no undo/redo, GitHub button, Upload menu item, tips popover, theme toggle or host-registered commands. The validation badge, the ⋮ menu (minus Upload) and the version label remain (tooltip "SCXML Viewer …").
- Canvas: no "S"/"N" (Add State / Add Note) or interactive-lock control buttons. Connection-handle dots are invisible. Simple states have no "+ add children" button; only states with children keep the navigate-into button.
- Clicking a state selects it and opens the State Actions panel with `readOnly`: rows only (no reorder grip, copy/delete buttons or click-to-edit), no Add / Paste buttons, Initial / Final State shown as disabled checkboxes without their "why it's blocked" tooltips, and "No actions." / "No reactions." empty states. Ctrl/Cmd+click is a plain click (no multi-select).
- Clicking a transition opens `TransitionViewPanel` (`transition-view-panel.tsx`) instead of the editing `TransitionPanel`. It shows source → target, the event (an "after X" time event reconstructed from the source state's onentry `<send>`, as the editor shows it), the condition ("—" when absent), and the transition's executable content in document order (log, assign, send with its "after X" delay, cancel, raise; any other element such as `<if>` by tag name and key attribute), or "No actions.". There is no text field and no Save button, only Close. Shift+click never adds a waypoint.

## Internal architecture

- **One switch, loaded at startup**: an inline script in `layout.tsx` (`runtimeConfigScript`) requests `<basePath>/config.json` with `no-store` while the bundle downloads, so waiting for it normally adds no visible delay. `RuntimeConfigGate` (`src/app/_components/runtime-config-gate.tsx`) wraps the whole app in `page.tsx`, shows the loading spinner until the file has arrived (5 s at most), stores the result and only then mounts anything. Everything else calls `isReadOnly()` (`src/lib/runtime-config.ts`) while rendering or in handlers. It must never be called at module level, where the file hasn't arrived yet and the answer is always `true`.
- **Fallback**: only a literal boolean `readOnly` counts. A missing file, an error, a timeout, an HTML page or `"false"` as a string all give read-only with `loadFailed`, which shows `ConfigErrorBanner`.
- **Host calls during the wait**: hosts must go through `onReady`, which the pre-ready stub queues. The stub's `loadScxml` drops the document. LoopControl and Plots both use `onReady`. The 3 s wait for the host's document (`use-initial-load.ts`) starts after the gate.
- **No host commands (`use-host-api-bridge.ts`)**: `registerCommand` is ignored in read-only, queued calls included. LoopControl's Apply sends `getConfigValues()`, which is empty without the side panels, and LoopControl would then remove the machine's config overrides.
- **Content guard (`page.tsx`)**: `handleContentChange` returns immediately, and `handleSCXMLChangeFromDiagram` drops every change except `'layout-init'`. The diagram's automatic first layout still writes `viz:xywh` back, because rendering expects it, and it becomes the clean baseline as in any build (`draft-autosave.md`). Validation fixes route through `handleSCXMLChangeFromDiagram` with `'property'`, so they are refused too; `onApplyValidationFix` is also passed as `undefined` so the panel doesn't offer them.
- **Edit surfaces not rendered** (not just disabled): Welcome screen, file input, `UndoRedoControls` (which owns the Ctrl+Z/Y listener), GitHub button, Upload item, `SidePanels` (it returns null itself in read-only, so every tab that renders it — Code, Visual, Tree, any later one — is covered without a check of its own), `TipsPopover`, `ThemeToggle`, Add State/Note control buttons, `MultiSelectToolbar`.
- **Diagram (`visual-diagram.tsx`)**: nodes and edges are built without edit callbacks (`onLabelChange`, `onStateTypeChange`, `onActionsChange`, `onDelete`, `onResize`, `onAddAnchor`, `onRemoveAnchor`, `onTextChange`, `onWaypoint*`). The node and edge components already hide each control whose callback is missing. ReactFlow gets `nodesDraggable`/`nodesConnectable`/`elementsSelectable`/`edgesUpdatable` = false, `deleteKeyCode` and `selectionKeyCode` = null, and `showInteractive={false}` (the lock toggle would otherwise switch those back on inside ReactFlow's own store). `nodesDraggable` only covers nodes that leave `draggable` unset, and the parallel-group wrapper is built with `draggable: true` (`computeParallelGroupWrapperNodes`), so the node mapping also passes every state and wrapper through `lockNodeDragForViewer` (`src/lib/utils/viewer-node-lock.ts`), which sets `draggable: false` in read-only. `handleStateClick` still opens the State Actions panel but ignores Ctrl/Cmd (no multi-select), and the panel gets `readOnly={isReadOnly()}`. Its checkboxes get no `onChange` at all in read-only, not just `disabled`. `SCXMLTransitionEdge` draws waypoint handles only when `onWaypointDrag` is passed, so a selected viewer edge keeps its waypoint-routed path but shows no grab handles. `handleEdgeClick` skips the Shift+click waypoint branch and otherwise selects the edge and opens the transition panel as usual, which renders `TransitionViewPanel` when `isReadOnly()` (no `onApply` exists on it). Edge data only carries a transition's `<log>` actions, so the panel reads the transition element from the source with `getTransitionActions` (`src/lib/utils/transition-details.ts`): the `-idx{N}` edge-id suffix is the index among the source state's direct `<transition>` children. `onNodeDoubleClick` returns early; the Delete and copy/cut/paste window listeners aren't installed.
- **Navigation (`use-hierarchy-navigation.ts`)**: `onNavigateInto` is set only for states with children.
- **Code editor**: `XMLEditor` gets `readOnly`. Its whole-document paste normalization calls `editor.executeEdits`, which Monaco's `readOnly` option does not block, so it checks `readOnlyRef` first.
- **Draft autosave**: `useDraftAutosave({ enabled: false })` installs nothing (no storage, banner or leave-page prompt).
- **Theme**: the theme script can't wait for `config.json`, so it is the same in both modes: `?theme=`, else the persisted choice, else the system preference (`src/lib/theme/theme-init-script.ts`). It never writes localStorage, which belongs to Plots there. `<Analytics />` is rendered by the gate, so not at all in read-only.
- **Build and release**: `release.yml` builds once per tag with `SCXML_EDITOR_BASE_PATH=/scxml-editor` (`next.config.ts` `basePath`), the path both LoopControl and Plots serve it under, and packs it in a `scxml-editor/` folder inside `scxml-editor-<tag>.zip` with `config.json` saying `false`. Plots pins a `-p` release by version and SHA256 in its `scxml-viewer.json`; its `prebuild` script downloads, verifies and unpacks it into `public/scxml-editor/` (git-ignored there) and writes `{ "readOnly": true }`. Plots serves it same-origin, which the host API's direct `iframe.contentWindow.ScxmlEditorAPI` access requires, and the files are baked into Plots' Docker image, so offline on-prem sites work.
- **`build-info.json`**: `next.config.ts` writes `version`, `runtimeConfig: true` and `commit` into `public/` (git-ignored). Plots refuses a release without `runtimeConfig`, because an older build ignores `config.json` and stays editable.
- **Local testing**: `deploy-plots.ps1` (`npm run deploy:plots`) builds the working tree, copies `out/` into `<Plots>/public/scxml-editor/` and writes the read-only `config.json`. For unreleased changes only; never commit that output in Plots. To try the mode in `npm run dev`, set `readOnly` to `true` in `public/config.json` and don't commit it.

## Relevant components

`src/app/page.tsx`, `src/app/layout.tsx`, `src/app/_components/runtime-config-gate.tsx`, `src/app/_components/config-error-banner.tsx`, `src/app/_components/code-editor-pane.tsx`, `src/app/_components/visual-editor-pane.tsx`, `src/components/layout/two-tab-layout.tsx`, `src/components/diagram/visual-diagram.tsx`, `src/components/diagram/transition-view-panel.tsx`, `src/components/diagram/nodes/scxml-state-node.tsx`, `src/components/editor/xml-editor.tsx`.

## Relevant state/store

No store. The loaded config is a module variable in `runtime-config.ts`, set once by the gate, deliberately not a Zustand field that something could change later.

## Relevant utilities

`src/lib/runtime-config.ts`, `src/lib/theme/theme-init-script.ts`, `src/lib/utils/transition-details.ts` (`getTransitionActions`), `src/hooks/use-hierarchy-navigation.ts`.

## SCXML behavior

`loadScxml` runs the same path as in LoopControl, including the editor store's parallel-group normalization on load, so the viewer shows the document as the editor would. The only write back is the `'layout-init'` `viz:xywh` layout, which stays in the viewer's memory; nothing is saved or sent to the host.

## Validation rules

Unchanged. The Validation panel and badge work as in the editor, without one-click fixes.

## Related features

- `host-api-embedding.md`: the viewer is fed through the same `window.ScxmlEditorAPI`.
- `draft-autosave.md`: disabled in this mode.
- `theme-and-appearance.md`: host-driven theme in this mode.
- `hierarchy-navigation.md`, `zoom-pan-controls.md`: the interactions that stay available.

## Related files

See Relevant components and utilities, plus `public/config.json`, `.github/workflows/release.yml`, `deploy-plots.ps1`, `next.config.ts` (`basePath`, `build-info.json`), `package.json` (`deploy:plots`), `.env.local.example` (the "never in .env" note).

## Tests

`src/lib/runtime-config.test.ts` (loading, every fallback case, nothing taken from the URL, `basePath` escaped so it can't close the inline `<script>`), `src/app/_components/runtime-config-gate.test.tsx` (nothing mounts early, analytics), `src/app/_hooks/use-host-api-bridge.test.ts` ("host commands" section), `src/components/ui/state-actions-panel.test.tsx` ("read-only" section: rows listed, no controls, row clicks open no form, disabled Initial/Final), `src/lib/theme/theme-init-script.test.ts` (order of preference), `src/app/_hooks/use-draft-autosave.test.ts` ("disabled" section), `src/components/diagram/nodes/scxml-state-node.test.tsx` ("read-only viewer": no controls without callbacks, invisible same-size handles), `src/hooks/use-hierarchy-navigation.test.ts`, `src/lib/utils/transition-details.test.ts` (action order and formatting, direct-children indexing, null cases), `src/lib/utils/viewer-node-lock.test.ts` (the parallel-group wrapper is built draggable and is locked in read-only; unchanged in the editor), `src/components/diagram/edges/scxml-transition-edge.test.tsx` (waypoint handles only with `onWaypointDrag`; the waypoint-routed path is the same without it). `TransitionViewPanel` is presentational and has no RTL test, per `project/coding-rules.md`. `vitest.setup.ts` sets the editor mode for all tests; a read-only test calls `setRuntimeConfig` and resets it. Not automated: the `page.tsx` content guard, the toolbar, and the ReactFlow props in `visual-diagram.tsx` (no component test renders `page.tsx` or the full diagram). Those need the manual check in a browser.

## Known limitations

- It's a UI guarantee, not a security boundary: someone editing the running page with devtools can change what their own tab shows. That's acceptable because the viewer has no write path (no drafts, no GitHub, no host save call); the host must simply never add one.
- Whoever can change the files Plots serves can switch editing on by editing `config.json`.
- The edit code is still in the bundle (it is the same build).

## Important edge cases

- `'layout-init'` must stay allowed in read-only. Refusing it changes the rendering path the diagram is otherwise always tested under.
- Handles stay mounted at their normal size (only `!opacity-0 !pointer-events-none` added): edges attach to them, and ReactFlow measures edge endpoints from their box.

## Things that must NOT be changed

- Don't let a visitor influence the mode: no URL param, host API method or stored setting, and no config address taken from the page URL. See `decisions/configuration.md` #5.
- Don't change the fallback to editable, and don't register host commands in read-only.
- Don't drop `showInteractive={!isReadOnly()}`: the lock toggle re-enables dragging, connecting and selection inside ReactFlow's store, regardless of the props.
- Don't drop `lockNodeDragForViewer` from the node mapping: a node's own `draggable: true` (the parallel-group wrapper's) overrides `nodesDraggable={false}`.
- Don't build for LoopControl or Plots without `SCXML_EDITOR_BASE_PATH=/scxml-editor`: the app would look for `/config.json`, not find it, and open read-only.
- Don't put `SCXML_EDITOR_BASE_PATH` in any `.env*` file: `npm run dev` would move to `/scxml-editor`.
- Don't drop the `-p` guard on the config check in `release.yml`: `release/no-parallel` runs the same file but has no `config.json` code, so the check would fail there.

## Previous design decisions

A `?readonly=1` URL param was proposed first and rejected because anyone could remove it (or open `/scxml-editor/index.html` directly) and get the full editor. Then the viewer was a separate build with the mode compiled in, until `config.json` replaced it so that a release has one file. See `decisions/configuration.md` #5.
