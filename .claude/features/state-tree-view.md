# Feature: State Tree View (the "Tree" tab)

## Purpose

Show the whole state hierarchy at once, like a file explorer, because the diagram only ever shows one level at a time (`hierarchy-navigation.md`). Added from a user request (2026-12): "a third icon, between the Visual and Code icons, to see the tree structure of all the hierarchy levels".

> **No-parallel build (`release/no-parallel`):** `buildStateTree` walks `<state>` elements only, since this line has no `parallel-structure.ts` and no `<parallel>`/`<final>` support. `<final>` children are left out, `kind` is always `state`, `isRegion` always false, and the icon key lists only Compound state and State. The P/R/F row tiles and the region double-click fallback stay in `state-tree-view.tsx` as dormant code so cherry-picks from main stay clean. Everything about parallel, regions and final below applies to main only.

## User behavior

- Third toolbar view button (`FolderTree` icon, tooltip "State Tree"), between Visual Diagram and Code Editor. It replaces the main view like the other two; it is not a side panel.
- Header: "State hierarchy", the number of states and levels ("17 states · 3 levels"; `countLevels` in `state-tree.ts`, user request 2026-12-23), an icon key (`IconLegend`: folder = Compound state, P = Parallel state, R = Region of a parallel state, S = State, F = Final state; user request 2026-12-22), and Expand all / Collapse all buttons. The key reuses the row tiles with `decorative`, which leaves them unlabelled (`aria-hidden`), so `getByLabelText('State')` and similar queries still only match tree rows.
- Top row: Home icon plus the `<scxml name>` (or "Root" if no name is set).
- Row icons (`NodeIcon` / `LetterTile` in `state-tree-view.tsx`):
  - Ordinary compound states are folders (Folder/FolderOpen icon).
  - Parallel states show **P** in amber (`--ui-warning`). Their regions show **R** (even an empty region) in violet: the user asked for R to differ from P (2026-12). Violet is the one tile color that isn't a `--ui-*` token, because the token colors are all in use (green = Initial, blue = F, amber = P, red reads as an error). The user asked for letters "only for parallel" (2026-12), so do not turn compound folders into letters as well.
  - Leaf states show **S** (state, neutral grey) or **F** (final, info blue). Green is kept for the Initial badge.
  - Letters for leaf states were the user's request (2026-12), after a hollow circle "looked like a radio button" and a file icon was tried in between. The `F` replaces the diagram's `◉` marker here, so final states aren't marked twice. Initial states get a green "Initial" badge (shared `Badge`, `status='success'`).
- In each folder the Initial state(s) are listed first (user request, 2026-12). Everything else, including several Initial states among themselves, keeps document order (a stable sort in `buildStateTree`).
- Everything starts expanded. Clicking **anywhere on a folder's row** (chevron, icon, name or empty space) expands or collapses it, like a file explorer (user request, 2026-12; it used to be the chevron only). Folder rows are focusable, and Enter or Space toggles them. Collapsed folders are stored by state id, so they stay collapsed across edits while the component stays mounted.
- **Read-only.** A single click on a leaf does nothing, and there's no selection or editing.
- **Double-clicking any row jumps to that state in the Visual diagram** (user request, 2026-12-23). This replaces the earlier "clicking does nothing for now" decision. The tree sets `useEditorStore.focusTarget` (project rule 5.3: no second navigation mechanism). `TwoTabLayout` switches to the Visual tab whenever `focusTarget` is set. The diagram drills down to the state's level and highlights it, the same as a validation-error click.
  - A parallel region has no diagram node: its contents are registered as the parallel's own children and drawn in a column (`state-registry.ts`). So for a region the tree sends `fallbackEnterStateId` = its parallel's id, and the diagram opens that parallel to show the region columns. The regions of the hidden `__root_parallel` send `null`, which means the top level. An empty region *is* a node, so it resolves and gets highlighted normally (`focusTargetFor` in `state-tree-view.tsx`).
  - On a folder, the double-click's two single clicks toggle it twice, so the folder ends up as it was.
  - A double-click on a compound state highlights it on its parent's level. It doesn't open it, which matches validation focus. Double-click it in the diagram to go inside.
- The scroll area uses the shared `scrollbar-thin` utility (`globals.css`), so the scrollbar follows the light/dark theme instead of the browser's default grey bar (user request, 2026-12).
- If the SCXML can't be parsed, a message tells the user to fix the errors in the Code Editor.
- Validation panel on this tab: it uses the same handler as the Visual tab. Clicking a state error switches to the diagram and highlights the state; an error that has only a line/column opens the Code tab at that line. This used to be impossible, because the diagram's `focusTarget` effect dropped the request on a fresh mount, before its async parse had produced nodes. Since 2026-12-23 the effect waits for `hasParsedOnceRef` and re-runs when `parsedData.nodes` changes.
- The side panels (GitHub, Config, …) open over the tree the same way they open over the diagram (`TreeViewPane` reuses `SidePanels`). In the read-only viewer they don't open: `SidePanels` hides itself there.

## What the tree contains (scope decision)

States (`<state>`, `<parallel>`, `<final>`) plus their Initial status, as the user decided. History states, transitions and actions are left out.

The tree follows the **SCXML nesting**, not the diagram's levels: `buildStateTree` walks with `getChildEntries` plus `<final>` children (`parallel-structure.ts`).
- **Regions of a `<parallel>` are shown as their own folders** (`isRegion: true`, tooltip "Parallel region…", never Initial). The diagram draws regions as columns and shows their states in their place (`getDisplayChildEntries`). The first version of the tree copied that, and the user reported (2026-12) that "we can not identify which state is in which region", because a tree has no columns. Do not switch back to `getDisplayChildEntries`.
- The only thing hidden is the editor-inserted transparent wrapper (`__root_parallel` / `{id}__parallel`). Its regions are listed directly under the state that holds it, the same way the Initial-state logic counts them.
- So a tree level can contain more than the diagram shows at that level (the region folders in between). The tree is a structural view, not a mirror of the drill-down.

Initial status comes from `isMarkedInitial` (the same rule the State Actions Initial toggle uses), so it matches the diagram's badge.

## Relevant files

- `src/lib/utils/state-tree.ts`: `buildStateTree(doc)` and `collectFolderIds(nodes)`, pure functions.
- `src/components/layout/state-tree-view.tsx`: the view. It parses `scxmlContent` itself with `SCXMLParser` (memoized on the content string), so it doesn't depend on the diagram having been mounted.
- `src/app/_components/tree-view-pane.tsx`: tree view plus the `SidePanels` overlay.
- `src/components/layout/two-tab-layout.tsx`: `TabType` now includes `"tree"`, the toolbar button, the content slot, and `handleTreeErrorClick`.
- `src/components/layout/tips-popover.tsx`: `Tip.tab` and `filterTipsForTab` accept `'tree'`. `'both'` tips show on every tab.

## Not changed

- The Host API has no way to switch tabs (`setActiveTab` was removed on 2026-12-22). The editor always opens on the Visual tab.

Levels are counted the same way as the Visual diagram's breadcrumb badge (Layers icon + number, `currentPath.length + 1` in `two-tab-layout.tsx`): the top-level view is level 1, and each state you navigate into adds one. Parallel regions add **no** level, because the diagram draws them as columns on the parallel's level. So the header total is the deepest level the breadcrumb badge can reach that still has states in it. The user asked for this on 2026-12-23 ("same as this count"), replacing an earlier version that counted regions as levels to match the tree's indentation. With the user's furnace machine that version gave 4 levels where the diagram gives 3. Don't switch it back.

## Tests

`src/lib/utils/state-tree.test.ts` (nesting, both initial forms, regions shown as folders under a user `<parallel>` and under a hidden `__root_parallel`, finals kept inside their region (the user-reported document), history excluded), `src/components/layout/state-tree-view.test.tsx` (badges, whole-row click and Enter/Space toggle, collapse/expand all, a single leaf click does nothing, double-click → `onOpenState` for a leaf, a folder (left expanded), a region (fallback to its parallel) and a root-parallel region (fallback `null`), header icon key, parse-error message).

## Related features

- `hierarchy-navigation.md`: the drill-down view this complements.
- `parallel-state-auto-grouping.md`: what the `__root_parallel` / `{id}__parallel` wrapper (hidden here) and the `{id}_region` regions (shown as folders here) are.
- `initial-state-groups.md`: the Initial rule.
