import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { StateTreeView } from './state-tree-view';

const NS = 'xmlns="http://www.w3.org/2005/07/scxml" version="1.0"';
const DOC = `
  <scxml ${NS} name="Furnace" initial="Idle">
    <state id="Idle"/>
    <state id="Running" initial="Heating">
      <state id="Heating"/>
      <state id="Cooling"/>
    </state>
  </scxml>`;

function row(name: string) {
  return screen.getByText(name, { selector: 'span' }).closest('li')!;
}

describe('StateTreeView', () => {
  it('shows the machine name, every state expanded, and Initial badges', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    expect(screen.getByText('Furnace')).toBeTruthy();
    expect(screen.getByText('4 states · 2 levels')).toBeTruthy();
    expect(within(row('Idle')).getByText('Initial')).toBeTruthy();
    expect(within(row('Heating')).getByText('Initial')).toBeTruthy();
    expect(within(row('Cooling')).queryByText('Initial')).toBeNull();
    expect(row('Running').getAttribute('aria-expanded')).toBe('true');
  });

  it('collapses and expands a folder by clicking anywhere on its row', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    fireEvent.click(screen.getByLabelText('Collapse Running'));
    expect(screen.queryByText('Heating')).toBeNull();
    expect(row('Running').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByText('Running'));
    expect(screen.getByText('Heating')).toBeTruthy();
  });

  it('toggles a folder with Enter and Space', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    fireEvent.keyDown(screen.getByLabelText('Collapse Running'), { key: 'Enter' });
    expect(screen.queryByText('Heating')).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('Expand Running'), { key: ' ' });
    expect(screen.getByText('Heating')).toBeTruthy();
  });

  it('collapse all / expand all', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    fireEvent.click(screen.getByTitle('Collapse all'));
    expect(screen.queryByText('Cooling')).toBeNull();
    fireEvent.click(screen.getByTitle('Expand all'));
    expect(screen.getByText('Cooling')).toBeTruthy();
  });

  it('clicking a leaf state does nothing (read-only)', () => {
    const { container } = render(<StateTreeView scxmlContent={DOC} />);
    const before = container.innerHTML;
    fireEvent.click(screen.getByText('Heating'));
    expect(container.innerHTML).toBe(before);
  });

  it('marks leaf states with S and final states with F', () => {
    render(
      <StateTreeView
        scxmlContent={`<scxml ${NS} initial="A"><state id="A"/><final id="Done"/></scxml>`}
      />
    );
    expect(within(row('A')).getByLabelText('State').textContent).toBe('S');
    expect(within(row('Done')).getByLabelText('Final state').textContent).toBe('F');
  });

  it('marks a parallel state with P and its regions with R; compound states stay folders', () => {
    render(
      <StateTreeView
        scxmlContent={`<scxml ${NS} initial="Outer">
          <state id="Outer" initial="Par">
            <parallel id="Par">
              <state id="R1" initial="a"><state id="a"/></state>
              <state id="R2"/>
            </parallel>
          </state>
        </scxml>`}
      />
    );
    expect(within(row('Par')).getAllByLabelText('Parallel state')[0].textContent).toBe('P');
    expect(row('R1').querySelector('[aria-label^="Parallel region"]')?.textContent).toBe('R');
    // An empty region is still R, not S.
    expect(row('R2').querySelector('[aria-label^="Parallel region"]')?.textContent).toBe('R');
    expect(within(row('Outer')).getAllByTitle('Compound state').length).toBeGreaterThan(0);
  });

  it('double-clicking a leaf asks to open that state in the diagram', () => {
    const onOpenState = vi.fn();
    render(<StateTreeView scxmlContent={DOC} onOpenState={onOpenState} />);
    fireEvent.doubleClick(screen.getByText('Heating'));
    expect(onOpenState).toHaveBeenCalledWith({ stateId: 'Heating' });
  });

  it('double-clicking a folder opens it and leaves it expanded', () => {
    const onOpenState = vi.fn();
    render(<StateTreeView scxmlContent={DOC} onOpenState={onOpenState} />);
    // A real double-click is click, click, dblclick: the two clicks toggle twice.
    const name = screen.getByText('Running');
    fireEvent.click(name);
    fireEvent.click(name);
    fireEvent.doubleClick(name);
    expect(onOpenState).toHaveBeenCalledWith({ stateId: 'Running' });
    expect(row('Running').getAttribute('aria-expanded')).toBe('true');
  });

  it('double-clicking a region falls back to opening its parallel', () => {
    const onOpenState = vi.fn();
    render(
      <StateTreeView
        onOpenState={onOpenState}
        scxmlContent={`<scxml ${NS} initial="Par">
          <parallel id="Par">
            <state id="R1" initial="a"><state id="a"/></state>
            <state id="R2"/>
          </parallel>
        </scxml>`}
      />
    );
    fireEvent.doubleClick(screen.getByText('R1'));
    expect(onOpenState).toHaveBeenLastCalledWith({ stateId: 'R1', fallbackEnterStateId: 'Par' });
    fireEvent.doubleClick(screen.getByText('a'));
    expect(onOpenState).toHaveBeenLastCalledWith({ stateId: 'a' });
  });

  it('regions of a hidden root parallel fall back to the top level', () => {
    const onOpenState = vi.fn();
    render(
      <StateTreeView
        onOpenState={onOpenState}
        scxmlContent={`<scxml ${NS}>
          <parallel id="__root_parallel">
            <state id="A_region" initial="A"><state id="A"/></state>
          </parallel>
        </scxml>`}
      />
    );
    fireEvent.doubleClick(screen.getByText('A_region'));
    expect(onOpenState).toHaveBeenCalledWith({ stateId: 'A_region', fallbackEnterStateId: null });
  });

  it('shows an icon key in the header', () => {
    render(<StateTreeView scxmlContent={`<scxml ${NS} initial="A"><state id="A"/></scxml>`} />);
    const legend = screen.getByRole('list', { name: 'Icon legend' });
    for (const text of ['Compound state', 'Parallel state', 'Region of a parallel state', 'State', 'Final state']) {
      expect(within(legend).getByText(text)).toBeTruthy();
    }
    // Legend tiles are unlabelled, so label lookups still find only the tree's own tiles.
    expect(screen.getAllByLabelText('State')).toHaveLength(1);
  });

  it('explains when the SCXML cannot be parsed', () => {
    render(<StateTreeView scxmlContent={`<scxml ${NS}><state id="A"></scxml>`} />);
    expect(screen.getByText(/can't be read/)).toBeTruthy();
    expect(screen.queryByRole('tree')).toBeNull();
  });
});
