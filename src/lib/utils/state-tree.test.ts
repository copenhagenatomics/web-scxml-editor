import { describe, it, expect } from 'vitest';
import { SCXMLParser } from '@/lib/parsers/scxml-parser';
import { buildStateTree, collectFolderIds, countLevels, type StateTreeNode } from './state-tree';

function treeOf(xml: string): StateTreeNode[] {
  const result = new SCXMLParser().parse(xml);
  if (!result.success || !result.data) throw new Error('fixture failed to parse');
  return buildStateTree(result.data);
}

/** Compact "id[kind][*initial]" outline, children indented, for readable assertions. */
function outline(nodes: StateTreeNode[], depth = 0): string[] {
  return nodes.flatMap((n) => [
    `${'  '.repeat(depth)}${n.id}${n.kind === 'state' ? '' : ` (${n.kind})`}${n.isInitial ? ' *' : ''}`,
    ...outline(n.children, depth + 1),
  ]);
}

const NS = 'xmlns="http://www.w3.org/2005/07/scxml" version="1.0"';

describe('buildStateTree', () => {
  it('nests compound states and marks initial children (attribute form)', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="Idle">
        <state id="Idle"/>
        <state id="Running" initial="Heating">
          <state id="Heating" initial="RampUp">
            <state id="RampUp"/>
            <state id="Hold"/>
          </state>
          <state id="Cooling"/>
        </state>
        <final id="Done"/>
      </scxml>`);
    expect(outline(tree)).toEqual([
      'Idle *',
      'Running',
      '  Heating *',
      '    RampUp *',
      '    Hold',
      '  Cooling',
      'Done (final)',
    ]);
  });

  it('reads the <initial> element form', () => {
    const tree = treeOf(`
      <scxml ${NS}>
        <state id="Outer">
          <initial><transition target="B"/></initial>
          <state id="A"/>
          <state id="B"/>
        </state>
      </scxml>`);
    expect(outline(tree)).toEqual(['Outer', '  B *', '  A']);
  });

  it('lists the Initial state first in each folder, the rest in document order', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="Last">
        <state id="First"/>
        <state id="Middle" initial="c4">
          <state id="c0"/>
          <state id="c1"/>
          <state id="c4"/>
          <state id="end"/>
        </state>
        <state id="Last"/>
      </scxml>`);
    expect(outline(tree)).toEqual([
      'Last *',
      'First',
      'Middle',
      '  c4 *',
      '  c0',
      '  c1',
      '  end',
    ]);
  });

  it('shows each region of a <parallel> as its own folder, never Initial', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="P">
        <parallel id="P">
          <state id="R1" initial="a"><state id="a"/><state id="b"/></state>
          <state id="R2"/>
        </parallel>
      </scxml>`);
    expect(outline(tree)).toEqual(['P (parallel) *', '  R1', '    a *', '    b', '  R2']);
    const [r1, r2] = tree[0].children;
    expect(r1.isRegion).toBe(true);
    expect(r2.isRegion).toBe(true);
    expect(tree[0].isRegion).toBe(false);
  });

  it('keeps finals inside their region (user-reported document)', () => {
    const tree = treeOf(`
      <scxml ${NS} name="main">
        <state id="state_7" initial="main_region">
          <parallel id="main_region">
            <state id="state_1_region" initial="state_1">
              <state id="state_1"/><state id="state_3"/><final id="state_5"/>
            </state>
            <state id="state_2_region" initial="state_2">
              <state id="state_2"/><state id="state_4"/><final id="state_6"/>
            </state>
          </parallel>
        </state>
      </scxml>`);
    expect(outline(tree)).toEqual([
      'state_7',
      '  main_region (parallel) *',
      '    state_1_region',
      '      state_1 *',
      '      state_3',
      '      state_5 (final)',
      '    state_2_region',
      '      state_2 *',
      '      state_4',
      '      state_6 (final)',
    ]);
  });

  it('hides the editor-inserted __root_parallel but shows its regions as folders', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="__root_parallel">
        <parallel id="__root_parallel">
          <state id="A_region" initial="A"><state id="A"/><state id="A2"/></state>
          <state id="B_region" initial="B"><state id="B"/></state>
        </parallel>
        <state id="Loose"/>
      </scxml>`);
    expect(outline(tree)).toEqual([
      'Loose',
      'A_region',
      '  A *',
      '  A2',
      'B_region',
      '  B *',
    ]);
  });

  it('leaves out history states', () => {
    const tree = treeOf(`
      <scxml ${NS}>
        <state id="S" initial="x">
          <history id="H"><transition target="x"/></history>
          <state id="x"/>
        </state>
      </scxml>`);
    expect(outline(tree)).toEqual(['S', '  x *']);
  });

  it('returns an empty tree for a document with no states', () => {
    expect(treeOf(`<scxml ${NS}></scxml>`)).toEqual([]);
  });
});

describe('collectFolderIds', () => {
  it('lists only nodes that have children, at every depth', () => {
    const tree = treeOf(`
      <scxml ${NS}>
        <state id="A"><state id="B"><state id="C"/></state></state>
        <state id="D"/>
      </scxml>`);
    expect(collectFolderIds(tree)).toEqual(['A', 'B']);
  });
});

describe('countLevels', () => {
  it('returns the deepest branch, top-level states being level 1', () => {
    const tree = treeOf(`
      <scxml ${NS}>
        <state id="A"><state id="B"><state id="C"/></state></state>
        <state id="D"/>
      </scxml>`);
    expect(countLevels(tree)).toBe(3);
  });

  it('does not count parallel regions, matching the diagram breadcrumb', () => {
    // The user's machine: init > heating (P) > temp (R) > t1. The diagram shows
    // temp/monitor as columns on heating's level, so the deepest level is 3.
    const tree = treeOf(`
      <scxml ${NS} initial="init">
        <state id="init" initial="idle">
          <state id="idle"/>
          <parallel id="heating">
            <state id="temp" initial="t1"><state id="t1"/><final id="final_2"/></state>
            <state id="monitor" initial="m1"><state id="m1"/></state>
          </parallel>
        </state>
      </scxml>`);
    expect(countLevels(tree)).toBe(3);
  });

  it('counts a compound state inside a region as a further level', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="P">
        <parallel id="P">
          <state id="R1" initial="a"><state id="a" initial="a1"><state id="a1"/></state></state>
        </parallel>
      </scxml>`);
    expect(countLevels(tree)).toBe(3); // P > (R1) a > a1
  });

  it('does not count the regions of a hidden root parallel', () => {
    const tree = treeOf(`
      <scxml ${NS}>
        <parallel id="__root_parallel">
          <state id="A_region" initial="A"><state id="A"/></state>
        </parallel>
      </scxml>`);
    expect(countLevels(tree)).toBe(1);
  });

  it('is 0 for a document with no states', () => {
    expect(countLevels(treeOf(`<scxml ${NS}></scxml>`))).toBe(0);
  });
});
