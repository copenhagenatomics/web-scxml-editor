# Feature: State Tree View (the "Tree" tab)

## Purpose

Show the whole state hierarchy at once, like a file explorer, because the diagram only ever shows one level at a time (`hierarchy-navigation.md`). Added from a user request (2026-12): "a third icon, between the Visual and Code icons, to see the tree structure of all the hierarchy levels".

## User behavior

- Third toolbar view button (`FolderTree` icon, tooltip "State Tree"), between Visual Diagram and Code Editor. It replaces the main view like the other two; it is not a side panel.
- Header: "State hierarchy", the number of states, and Expand all / Collapse all buttons.
- Top row: Home icon plus the `<scxml name>` (or "Root" if no name is set).
- Compound states are folders (Folder/FolderOpen icon), parallel states show a Layers icon, final states show `◉`, and leaf states show a small circle. Initial states get a green "Initial" badge (shared `Badge`, `status='success'`).
- In each folder the Initial state(s) are listed first (user request, 2026-12). Everything else, including several Initial states among themselves, keeps document order (a stable sort in `buildStateTree`).
- Everything starts expanded. Only the chevrons expand or collapse a folder. Collapsed folders are stored by state id, so they stay collapsed across edits while the component stays mounted.
- **Read-only, and clicking a state does nothing**: the user decided this (2026-12) "for now". There is no selection, navigation or editing.
- If the SCXML can't be parsed, a message tells the user to fix the errors in the Code Editor.
- Validation panel on this tab: clicking an error that has a line/column switches to the Code tab and jumps there. State-only errors are not clickable here (`supportsStateHighlight={false}`), because `visual-diagram.tsx`'s `focusTarget` effect clears the target if the diagram has no nodes yet, which is the case on a fresh mount.
- The side panels (GitHub, Config, …) open over the tree the same way they open over the diagram (`TreeViewPane` reuses `SidePanels`).

## What the tree contains (scope decision)

States (`<state>`, `<parallel>`, `<final>`) plus their Initial status, as the user decided. History states, transitions and actions are left out.

Each level holds **exactly what the diagram draws when you navigate into that state**: `buildStateTree` walks with `getDisplayChildEntries` (`parallel-structure.ts`). So the editor-inserted `__root_parallel` / `{id}__parallel` and their `{id}_region` regions are hidden, and region contents appear in the region's place, the same way the diagram draws regions as columns. Initial status comes from `isMarkedInitial` (the same rule the State Actions Initial toggle uses), so it matches the diagram's badge.

## Relevant files

- `src/lib/utils/state-tree.ts`: `buildStateTree(doc)` and `collectFolderIds(nodes)`, pure functions.
- `src/components/layout/state-tree-view.tsx`: the view. It parses `scxmlContent` itself with `SCXMLParser` (memoized on the content string), so it doesn't depend on the diagram having been mounted.
- `src/app/_components/tree-view-pane.tsx`: tree view plus the `SidePanels` overlay.
- `src/components/layout/two-tab-layout.tsx`: `TabType` now includes `"tree"`, the toolbar button, the content slot, and `handleTreeErrorClick`.
- `src/components/layout/tips-popover.tsx`: `Tip.tab` and `filterTipsForTab` accept `'tree'`. `'both'` tips show on every tab.

## Not changed

- The Host API's `setActiveTab` / `requestedTab` still only accept `'code' | 'visual'`. A host can't open the tree tab directly. Extending that is a public-API change and wasn't requested.

## Tests

`src/lib/utils/state-tree.test.ts` (nesting, both initial forms, user `<parallel>`, hidden `__root_parallel`/`_region`, history excluded), `src/components/layout/state-tree-view.test.tsx` (badges, chevron toggle, collapse/expand all, a name click does nothing, parse-error message).

## Related features

- `hierarchy-navigation.md`: the drill-down view this complements.
- `parallel-state-auto-grouping.md`: why the region and transparent-parallel wrappers are hidden.
- `initial-state-groups.md`: the Initial rule.
