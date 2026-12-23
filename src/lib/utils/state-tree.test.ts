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
      </scxml>`);
    expect(outline(tree)).toEqual([
      'Idle *',
      'Running',
      '  Heating *',
      '    RampUp *',
      '    Hold',
      '  Cooling',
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

  it('is 0 for a document with no states', () => {
    expect(countLevels(treeOf(`<scxml ${NS}></scxml>`))).toBe(0);
  });
});
