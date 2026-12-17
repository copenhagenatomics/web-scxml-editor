import { describe, it, expect } from 'vitest';
import { SCXMLParser } from '@/lib/parsers/scxml-parser';
import { buildStateTree, collectFolderIds, type StateTreeNode } from './state-tree';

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

  it('shows a user-written <parallel> with its region contents, like the diagram', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="P">
        <parallel id="P">
          <state id="R1" initial="a"><state id="a"/><state id="b"/></state>
          <state id="R2"/>
        </parallel>
      </scxml>`);
    // R1 is drawn as a column (its contents shown in its place); R2 has no
    // children, so it is drawn as a node itself.
    expect(outline(tree)).toEqual(['P (parallel) *', '  a *', '  b', '  R2']);
  });

  it('hides the editor-inserted __root_parallel and its _region wrappers', () => {
    const tree = treeOf(`
      <scxml ${NS} initial="__root_parallel">
        <parallel id="__root_parallel">
          <state id="A_region" initial="A"><state id="A"/><state id="A2"/></state>
          <state id="B_region" initial="B"><state id="B"/></state>
        </parallel>
        <state id="Loose"/>
      </scxml>`);
    // Initial states first (A, B), then the rest in document order.
    expect(outline(tree)).toEqual(['A *', 'B *', 'Loose', 'A2']);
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
