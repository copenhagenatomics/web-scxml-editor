import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { CommandConfirmationDialog } from './command-confirmation-dialog';
import type { ValidationError } from '@/types/common';

const warnings: ValidationError[] = [
  { message: 'unreachable state', severity: 'warning' },
  { message: 'unmapped channel', severity: 'warning' },
];

function renderDialog(overrides: Partial<Parameters<typeof CommandConfirmationDialog>[0]> = {}) {
  const props = {
    label: 'Apply',
    warnings,
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<CommandConfirmationDialog {...props} />);
  return props;
}

describe('CommandConfirmationDialog', () => {
  it('asks whether to run the command despite the warnings, and lists them', () => {
    renderDialog();
    const dialog = screen.getByRole('alertdialog', { name: '2 warnings found' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText('Apply anyway?')).toBeInTheDocument();
    const items = within(screen.getByRole('list', { name: 'Warnings' })).getAllByRole('listitem');
    expect(items.map(li => li.textContent)).toEqual(['unreachable state', 'unmapped channel']);
  });

  it('reports the answer', () => {
    const { onConfirm, onCancel } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Apply anyway' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('focuses Cancel, so Enter does not run the command by accident', () => {
    renderDialog();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('cancels on Escape and on a backdrop click, not on a click inside the dialog', () => {
    const { onCancel } = renderDialog();
    const dialog = screen.getByRole('alertdialog');

    fireEvent.mouseDown(dialog);
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.mouseDown(dialog.parentElement!);
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('keeps keystrokes inside the dialog from reaching window shortcuts', () => {
    const windowKey = vi.fn();
    window.addEventListener('keydown', windowKey);
    renderDialog();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Delete' });
    window.removeEventListener('keydown', windowKey);
    expect(windowKey).not.toHaveBeenCalled();
  });

  it('follows the live warning count when the user fixes warnings meanwhile', () => {
    renderDialog({ warnings: [] });
    expect(screen.getByRole('alertdialog', { name: 'No warnings left' })).toBeInTheDocument();
    expect(screen.getByText('Apply now?')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Warnings' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
  });
});
