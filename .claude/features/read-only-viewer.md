# Feature: Read-Only Viewer Build

## Purpose

A second build of this app that only displays an SCXML document (diagram and code) and can't change it, for embedding in Plots (Copenhagen Atomics' machine monitoring web app). Plots shows a machine's SCXML on its System Info page and must never let a viewer edit it.

## User behavior

- The host (Plots) pushes the document with `ScxmlEditorAPI.loadScxml(xml)`, as LoopControl does. With nothing pushed, the viewer shows "No SCXML loaded" instead of the Welcome screen (no upload, no create-new).
- Users can switch between the Visual and Code tabs, pan, zoom, fit view, use the minimap, drill into states that have children (and back out via the breadcrumb), hover a transition for its event/condition tooltip, click a state to see its State Actions panel (onentry, onexit and event reactions, plus whether it is an Initial / Final state) view-only, click a transition to see its event, condition and actions in a view-only Transition panel, open the Validation panel, and download (clean SCXML, SCXML with visual data, PDF).
- Nothing edits: no dragging, connecting, reconnecting, resizing, renaming, deleting, adding states or notes, waypoints, anchors, copy/cut/paste, undo/redo, typing in the code editor, validation one-click fixes, or side panels (config, channel mapping, events, GitHub).
- The theme follows the host's `?theme=dark|light` URL param (falling back to the system preference). There is no theme toggle.

## UI behavior

- Toolbar: no undo/redo, GitHub button, Upload menu item, tips popover or theme toggle. The validation badge, the ⋮ menu (minus Upload), host-registered commands and the version label remain.
- Canvas: no "S"/"N" (Add State / Add Note) or interactive-lock control buttons. Connection-handle dots are invisible. Simple states have no "+ add children" button; only states with children keep the navigate-into button.
- Clicking a state selects it and opens the State Actions panel with `readOnly`: rows only (no reorder grip, copy/delete buttons or click-to-edit), no Add / Paste buttons, Initial / Final State shown as disabled checkboxes without their "why it's blocked" tooltips, and "No actions." / "No reactions." empty states. Ctrl/Cmd+click is a plain click (no multi-select).
- Clicking a transition opens `TransitionViewPanel` (`transition-view-panel.tsx`) instead of the editing `TransitionPanel`. It shows source → target, the event (an "after X" time event reconstructed from the source state's onentry `<send>`, as the editor shows it), the condition ("—" when absent), and the transition's executable content in document order (log, assign, send with its "after X" delay, cancel, raise; any other element such as `<if>` by tag name and key attribute), or "No actions.". There is no text field and no Save button, only Close. Shift+click never adds a waypoint.

## Internal architecture

- **One build-time switch**: `isReadOnlyBuild()` (`src/lib/read-only.ts`) returns `process.env.NEXT_PUBLIC_SCXML_READ_ONLY === 'true'`. Next.js inlines the value into the static bundle, so the read-only build has no runtime way back to editing (see `decisions/configuration.md` #5). Modules that use it at module scope (`page.tsx`, `visual-diagram.tsx` as `READ_ONLY`; `scxml-state-node.tsx` as `HANDLE_CLASS`) read it once at load.
- **Content guard (`page.tsx`)**: `handleContentChange` returns immediately, and `handleSCXMLChangeFromDiagram` drops every change except `'layout-init'`. The diagram's automatic first layout still writes `viz:xywh` back, because rendering expects it, and it becomes the clean baseline as in any build (`draft-autosave.md`). Validation fixes route through `handleSCXMLChangeFromDiagram` with `'property'`, so they are refused too; `onApplyValidationFix` is also passed as `undefined` so the panel doesn't offer them.
- **Edit surfaces not rendered** (not just disabled): Welcome screen, file input, `UndoRedoControls` (which owns the Ctrl+Z/Y listener), GitHub button, Upload item, `SidePanels` (in both panes), `TipsPopover`, `ThemeToggle`, Add State/Note control buttons, `MultiSelectToolbar`.
- **Diagram (`visual-diagram.tsx`)**: nodes and edges are built without edit callbacks (`onLabelChange`, `onStateTypeChange`, `onActionsChange`, `onDelete`, `onResize`, `onAddAnchor`, `onRemoveAnchor`, `onTextChange`, `onWaypoint*`). The node and edge components already hide each control whose callback is missing. ReactFlow gets `nodesDraggable`/`nodesConnectable`/`elementsSelectable`/`edgesUpdatable` = false, `deleteKeyCode` and `selectionKeyCode` = null, and `showInteractive={false}` (the lock toggle would otherwise switch those back on inside ReactFlow's own store). `handleStateClick` still opens the State Actions panel but ignores Ctrl/Cmd (no multi-select), and the panel gets `readOnly={READ_ONLY}`. Its checkboxes get no `onChange` at all in read-only, not just `disabled`. `handleEdgeClick` skips the Shift+click waypoint branch and otherwise selects the edge and opens the transition panel as usual, which renders `TransitionViewPanel` when `READ_ONLY` (no `onApply` exists on it). Edge data only carries a transition's `<log>` actions, so the panel reads the transition element from the source with `getTransitionActions` (`src/lib/utils/transition-details.ts`): the `-idx{N}` edge-id suffix is the index among the source state's direct `<transition>` children. `onNodeDoubleClick` returns early; the Delete and copy/cut/paste window listeners aren't installed.
- **Navigation (`use-hierarchy-navigation.ts`)**: `onNavigateInto` is set only for states with children.
- **Code editor**: `XMLEditor` gets `readOnly`. Its whole-document paste normalization calls `editor.executeEdits`, which Monaco's `readOnly` option does not block, so it checks `readOnlyRef` first.
- **Draft autosave**: `useDraftAutosave({ enabled: false })` installs nothing (no storage, banner or leave-page prompt).
- **Theme**: `layout.tsx` embeds `themeInitScript(isReadOnlyBuild())` (`src/lib/theme/theme-init-script.ts`). The read-only variant reads `?theme=` and never touches localStorage, which belongs to the host's origin there. `<Analytics />` isn't rendered in the read-only build.
- **Build and release**: the viewer is built with `NEXT_PUBLIC_SCXML_READ_ONLY=true` and `SCXML_EDITOR_BASE_PATH=/scxml-editor` (`next.config.ts` `basePath`), set only for that one build command, never in a `.env` file (Next loads those into every build). The real artifact comes from `release.yml`: every `-p` tag also publishes `scxml-viewer-<tag>-r.tar.gz` + `.sha256` (see `workflows/release-process.md`). Plots pins one of those by version and SHA256 in its `scxml-viewer.json`, and its `prebuild` script downloads, verifies and unpacks it into `public/scxml-editor/` (git-ignored there). Plots serves it same-origin, which the host API's direct `iframe.contentWindow.ScxmlEditorAPI` access requires, and the files are baked into Plots' Docker image, so offline on-prem sites work.
- **Telling the variants apart**: both builds of a release share the tag as `version`. `next.config.ts` makes the toolbar label `<tag>-r` for the viewer (tooltip "SCXML Viewer …") and writes `public/build-info.json` (`version`, `label`, `variant: "viewer" | "editor"`, `readOnly`, `commit`), exported as `/build-info.json`. The release workflow and Plots' fetch script both refuse a "viewer" whose `build-info.json` doesn't say `variant: "viewer"`, `readOnly: true`.
- **Local testing**: `deploy-plots.ps1` (`npm run deploy:plots`) builds the working tree the same way, removes both env vars again, and copies `out/` into `<Plots>/public/scxml-editor/`. For unreleased changes only; never commit that output in Plots.

## Relevant components

`src/app/page.tsx`, `src/app/layout.tsx`, `src/app/_components/code-editor-pane.tsx`, `src/app/_components/visual-editor-pane.tsx`, `src/components/layout/two-tab-layout.tsx`, `src/components/diagram/visual-diagram.tsx`, `src/components/diagram/transition-view-panel.tsx`, `src/components/diagram/nodes/scxml-state-node.tsx`, `src/components/editor/xml-editor.tsx`.

## Relevant state/store

No store. The flag is a build-time constant, deliberately not a Zustand field that something could set at runtime.

## Relevant utilities

`src/lib/read-only.ts`, `src/lib/theme/theme-init-script.ts`, `src/lib/utils/transition-details.ts` (`getTransitionActions`), `src/hooks/use-hierarchy-navigation.ts`.

## SCXML behavior

`loadScxml` runs the same path as in LoopControl, including the editor store's parallel-group normalization on load, so the viewer shows the document as the editor would. The only write back is the `'layout-init'` `viz:xywh` layout, which stays in the viewer's memory; nothing is saved or sent to the host.

## Validation rules

Unchanged. The Validation panel and badge work as in the editor, without one-click fixes.

## Related features

- `host-api-embedding.md`: the viewer is fed through the same `window.ScxmlEditorAPI`.
- `draft-autosave.md`: disabled in this build.
- `theme-and-appearance.md`: host-driven theme in this build.
- `hierarchy-navigation.md`, `zoom-pan-controls.md`: the interactions that stay available.

## Related files

See Relevant components and utilities, plus `.github/workflows/release.yml` (viewer build and archive), `deploy-plots.ps1`, `next.config.ts` (`basePath`, `-r` label, `build-info.json`), `package.json` (`deploy:plots`), `.env.local.example` (the "never in .env" note).

## Tests

`src/lib/read-only.test.ts` (flag parsing), `src/components/ui/state-actions-panel.test.tsx` ("read-only" section: rows listed, no controls, row clicks open no form, disabled Initial/Final), `src/lib/theme/theme-init-script.test.ts` (both variants), `src/app/_hooks/use-draft-autosave.test.ts` ("disabled" section), `src/components/diagram/nodes/scxml-state-node.test.tsx` ("read-only viewer": no controls without callbacks, invisible same-size handles), `src/hooks/use-hierarchy-navigation.test.ts`, `src/lib/utils/transition-details.test.ts` (action order and formatting, direct-children indexing, null cases). `TransitionViewPanel` is presentational and has no RTL test, per `project/coding-rules.md`. Not automated: the `page.tsx` content guard, the toolbar, and the ReactFlow props in `visual-diagram.tsx` (no component test renders `page.tsx` or the full diagram). Those need the manual check in a browser.

## Known limitations

- It's a UI guarantee, not a security boundary: someone editing the running page with devtools can change what their own tab shows. That's acceptable because the viewer has no write path (no drafts, no GitHub, no host save call); the host must simply never add one.
- Host-registered commands still render, so a host could add a command that writes. Plots registers none.
- The edit code is still in the bundle (gated by the compiled-in constant), so the build is not smaller than the editor's.

## Important edge cases

- `'layout-init'` must stay allowed in read-only. Refusing it changes the rendering path the diagram is otherwise always tested under.
- Handles stay mounted at their normal size (only `!opacity-0 !pointer-events-none` added): edges attach to them, and ReactFlow measures edge endpoints from their box.

## Things that must NOT be changed

- Don't make read-only a runtime switch (URL param, host API method, stored setting). See `decisions/configuration.md` #5.
- Don't drop `showInteractive={!READ_ONLY}`: the lock toggle re-enables dragging, connecting and selection inside ReactFlow's store, regardless of the props.
- Don't remove the env-var cleanup in `deploy-plots.ps1`: if the script is dot-sourced, a later `deploy.ps1` in the same session would otherwise produce a read-only LoopControl build.
- Don't put `NEXT_PUBLIC_SCXML_READ_ONLY` or `SCXML_EDITOR_BASE_PATH` in any `.env*` file, for the same reason: every local build (`npm run dev`, `deploy.ps1`) would turn into the viewer.
- Don't drop the `-p` guard on the viewer steps in `release.yml`: `release/no-parallel` runs the same file but has no read-only code, so its "viewer" would be editable.

## Previous design decisions

A `?readonly=1` URL param was proposed first and rejected because anyone could remove it (or open `/scxml-editor/index.html` directly) and get the full editor. See `decisions/configuration.md` #5.
