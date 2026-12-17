import { describe, it, expect } from 'vitest';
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
    expect(screen.getByText('4 states')).toBeTruthy();
    expect(within(row('Idle')).getByText('Initial')).toBeTruthy();
    expect(within(row('Heating')).getByText('Initial')).toBeTruthy();
    expect(within(row('Cooling')).queryByText('Initial')).toBeNull();
    expect(row('Running').getAttribute('aria-expanded')).toBe('true');
  });

  it('collapses and expands a compound state with its chevron', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    fireEvent.click(screen.getByTitle('Collapse Running'));
    expect(screen.queryByText('Heating')).toBeNull();
    expect(row('Running').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByTitle('Expand Running'));
    expect(screen.getByText('Heating')).toBeTruthy();
  });

  it('collapse all / expand all', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    fireEvent.click(screen.getByTitle('Collapse all'));
    expect(screen.queryByText('Cooling')).toBeNull();
    fireEvent.click(screen.getByTitle('Expand all'));
    expect(screen.getByText('Cooling')).toBeTruthy();
  });

  it('clicking a state name does nothing (read-only)', () => {
    render(<StateTreeView scxmlContent={DOC} />);
    fireEvent.click(screen.getByText('Running'));
    expect(screen.getByText('Heating')).toBeTruthy();
  });

  it('explains when the SCXML cannot be parsed', () => {
    render(<StateTreeView scxmlContent={`<scxml ${NS}><state id="A"></scxml>`} />);
    expect(screen.getByText(/can't be read/)).toBeTruthy();
    expect(screen.queryByRole('tree')).toBeNull();
  });
});
