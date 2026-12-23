import { describe, it, expect } from 'vitest';
import { getTransitionActions } from './transition-details';

const SCXML = `<?xml version="1.0" encoding="UTF-8"?>
<scxml xmlns="http://www.w3.org/2005/07/scxml" version="1.0" initial="Idle">
  <state id="Idle">
    <transition event="start" target="Running">
      <log label="starting" expr="count"/>
      <assign location="count" expr="count + 1"/>
      <send event="tick" delay="2s"/>
      <cancel sendid="old"/>
      <raise event="go"/>
    </transition>
    <transition cond="x &gt; 1" target="Done"/>
    <state id="Inner">
      <transition event="nested" target="Idle"><assign location="n" expr="1"/></transition>
    </state>
  </state>
  <state id="Running">
    <transition event="stop" target="Idle">
      <send event="ping" delayexpr="t * 1000"/>
      <if cond="x == 1"><assign location="y" expr="2"/></if>
    </transition>
  </state>
  <final id="Done"/>
</scxml>`;

describe('getTransitionActions', () => {
  it('lists the actions of the indexed transition in document order', () => {
    expect(getTransitionActions(SCXML, 'Idle', 0)).toEqual([
      { kind: 'log', text: 'starting: count' },
      { kind: 'assign', text: 'count = count + 1' },
      { kind: 'send', text: 'tick (after 2s)' },
      { kind: 'cancel', text: 'old' },
      { kind: 'raise', text: 'go' },
    ]);
  });

  it('returns an empty list for a transition with no actions', () => {
    expect(getTransitionActions(SCXML, 'Idle', 1)).toEqual([]);
  });

  it('counts only direct <transition> children, not a nested state’s', () => {
    expect(getTransitionActions(SCXML, 'Idle', 2)).toBeNull();
    expect(getTransitionActions(SCXML, 'Inner', 0)).toEqual([{ kind: 'assign', text: 'n = 1' }]);
  });

  it('shows delayexpr sends as "after X" and names other elements by tag', () => {
    expect(getTransitionActions(SCXML, 'Running', 0)).toEqual([
      { kind: 'send', text: 'ping (after t s)' },
      { kind: 'if', text: 'x == 1' },
    ]);
  });

  it('returns null for an unknown state, a missing index, or unparseable content', () => {
    expect(getTransitionActions(SCXML, 'Nope', 0)).toBeNull();
    expect(getTransitionActions(SCXML, 'Idle', undefined)).toBeNull();
    expect(getTransitionActions('<scxml><state id="A">', 'A', 0)).toBeNull();
    expect(getTransitionActions('', 'A', 0)).toBeNull();
  });
});
