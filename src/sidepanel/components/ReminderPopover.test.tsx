import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ReminderPopover } from './ReminderPopover';
import type { TabReminder } from '../../types';

describe('ReminderPopover component', () => {
  const target = {
    type: 'bookmark' as const,
    bookmarkId: 'bm_1',
    url: 'https://github.com',
    title: 'GitHub'
  };

  const defaultProps = {
    target,
    onSave: vi.fn(),
    onDelete: vi.fn(),
    onSnooze: vi.fn(),
    onClose: vi.fn()
  };

  it('renders creation form with quick presets and allows submitting a reminder', () => {
    render(<ReminderPopover {...defaultProps} />);

    expect(screen.getByText('Set Tab Reminder')).toBeInTheDocument();
    expect(screen.getByText('GitHub')).toBeInTheDocument();

    // Preset chips
    expect(screen.getByText('In 15m')).toBeInTheDocument();
    expect(screen.getByText('In 1h')).toBeInTheDocument();
    expect(screen.getByText('In 3h')).toBeInTheDocument();
    expect(screen.getByText('Tomorrow 9 AM')).toBeInTheDocument();

    const noteInput = screen.getByPlaceholderText(/What do you want to remember/i);
    expect(noteInput).toBeInTheDocument();

    // Type note and click preset
    fireEvent.change(noteInput, { target: { value: 'Review pull request' } });
    fireEvent.click(screen.getByText('In 1h'));

    // Submit form
    const submitBtn = screen.getByText('Set Reminder');
    fireEvent.click(submitBtn);

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        note: 'Review pull request'
      })
    );
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('renders active reminder details with Snooze and Delete buttons', () => {
    const activeReminder: TabReminder = {
      id: 'rem_123',
      targetType: 'bookmark',
      bookmarkId: 'bm_1',
      url: 'https://github.com',
      title: 'GitHub',
      note: 'Existing active reminder note',
      triggerAt: Date.now() + 60000,
      status: 'scheduled',
      createdAt: Date.now()
    };

    render(<ReminderPopover {...defaultProps} activeReminder={activeReminder} />);

    expect(screen.getByText('Active Reminder')).toBeInTheDocument();
    expect(screen.getByText('Existing active reminder note')).toBeInTheDocument();

    // Snooze button
    const snoozeBtn = screen.getByText('+15m Snooze');
    fireEvent.click(snoozeBtn);
    expect(defaultProps.onSnooze).toHaveBeenCalledWith('rem_123', 15);
    expect(defaultProps.onClose).toHaveBeenCalled();

    // Delete button
    const deleteBtn = screen.getByTitle('Delete Reminder');
    fireEvent.click(deleteBtn);
    expect(defaultProps.onDelete).toHaveBeenCalledWith('rem_123');
  });

  it('closes when Escape key is pressed and stops propagation', () => {
    const bubbleSpy = vi.fn();
    window.addEventListener('keydown', bubbleSpy);

    render(<ReminderPopover {...defaultProps} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(defaultProps.onClose).toHaveBeenCalled();
    expect(bubbleSpy).not.toHaveBeenCalled();

    window.removeEventListener('keydown', bubbleSpy);
  });

  it('clamps popover horizontally inside narrow side panels when anchored near the left edge', () => {
    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 320, configurable: true });

    const leftTileRect = {
      top: 40,
      bottom: 80,
      left: 12,
      right: 80,
      width: 68,
      height: 40,
      x: 12,
      y: 40,
      toJSON: () => ({})
    } as DOMRect;

    const { container } = render(<ReminderPopover {...defaultProps} anchorRect={leftTileRect} />);
    const popover = container.querySelector('.arctic-reminder-popover') as HTMLElement;
    expect(popover).not.toBeNull();

    // width=280, viewport=320, margin=8 -> maxRight is 32px so left edge stays >= 8px
    expect(parseFloat(popover.style.width)).toBe(280);
    expect(parseFloat(popover.style.right)).toBeLessThanOrEqual(32);

    Object.defineProperty(window, 'innerWidth', { value: origInnerWidth, configurable: true });
  });

  it('rejects past custom timestamps and defaults overdue reminder edits to a future time', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const overdueReminder: TabReminder = {
      id: 'rem_overdue',
      targetType: 'bookmark',
      bookmarkId: 'bm_1',
      url: 'https://github.com',
      title: 'GitHub',
      note: 'Old note',
      triggerAt: Date.now() - 2 * 60 * 60 * 1000,
      status: 'fired',
      createdAt: Date.now() - 3 * 60 * 60 * 1000
    };

    const { container } = render(
      <ReminderPopover
        {...defaultProps}
        activeReminder={overdueReminder}
        onSave={onSave}
        onClose={onClose}
      />
    );

    // Enter edit mode on overdue reminder -> defaults to a future time so Save Changes works
    fireEvent.click(screen.getByText('Edit'));
    const saveBtn = screen.getByText('Save Changes').closest('button')!;
    expect(saveBtn).not.toBeDisabled();

    // Selecting a past date disables submission and shows inline validation alert
    const dateInput = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: '2020-01-01T09:00' } });

    expect(screen.getByRole('alert')).toHaveTextContent(/future time/i);
    expect(saveBtn).toBeDisabled();
    fireEvent.submit(dateInput.closest('form')!);
    expect(onSave).not.toHaveBeenCalled();
  });
});
