import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ReminderBanner } from './ReminderBanner';
import type { TabReminder } from '../../types';

function makeReminder(id: string, overrides: Partial<TabReminder> = {}): TabReminder {
  return {
    id,
    targetType: 'bookmark',
    bookmarkId: `bm-${id}`,
    url: `https://example.com/${id}`,
    title: `Page ${id}`,
    note: `Follow up on ${id}`,
    triggerAt: Date.now() - 1000,
    status: 'fired',
    createdAt: Date.now() - 60000,
    ...overrides
  };
}

describe('ReminderBanner component', () => {
  it('renders nothing when there are no due reminders', () => {
    const { container } = render(
      <ReminderBanner reminders={[]} onOpenAndDismiss={vi.fn()} onDismiss={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders a single reminder card that can minimize into a slim top strip and expand back', () => {
    const onOpenAndDismiss = vi.fn();
    const onDismiss = vi.fn();
    const reminder = makeReminder('1', { title: 'Quarterly Budget', note: 'Send approval' });

    render(
      <ReminderBanner
        reminders={[reminder]}
        onOpenAndDismiss={onOpenAndDismiss}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByTestId('reminder-banner-single')).toBeInTheDocument();
    expect(screen.getByText('Send approval')).toBeInTheDocument();

    // Minimize collapses note & buttons into slim strip
    fireEvent.click(screen.getByRole('button', { name: 'Minimize reminder' }));
    expect(screen.queryByTestId('reminder-banner-single')).not.toBeInTheDocument();
    expect(screen.queryByText('Send approval')).not.toBeInTheDocument();

    const strip = screen.getByTestId('reminder-banner-minimized');
    expect(strip).toBeInTheDocument();
    expect(strip).toHaveTextContent('Reminder Due');
    expect(strip).toHaveTextContent('Quarterly Budget');

    // Clicking the strip expands the reminder back
    fireEvent.click(strip);
    expect(screen.getByTestId('reminder-banner-single')).toBeInTheDocument();
    expect(screen.getByText('Send approval')).toBeInTheDocument();

    // Action buttons still work
    fireEvent.click(screen.getByRole('button', { name: 'Open Tab' }));
    expect(onOpenAndDismiss).toHaveBeenCalledWith(reminder);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledWith('1');
  });

  it('groups multiple reminders into one unified card, supports minimizing to a top strip, and auto-expands when a new reminder fires', () => {
    const r1 = makeReminder('1', { title: 'Design Review', note: 'Leave feedback' });
    const r2 = makeReminder('2', { title: 'Release Checklist', note: 'Verify staging' });
    const r3 = makeReminder('3', { title: 'Standup Notes', note: 'Add blockers' });
    const onOpenAndDismiss = vi.fn();
    const onDismiss = vi.fn();

    const { rerender } = render(
      <ReminderBanner
        reminders={[r1, r2]}
        onOpenAndDismiss={onOpenAndDismiss}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByTestId('reminder-banner-grouped')).toBeInTheDocument();
    expect(screen.getByText('2 Reminders Due')).toBeInTheDocument();
    expect(screen.getByText('Design Review')).toBeInTheDocument();
    expect(screen.getByText('Release Checklist')).toBeInTheDocument();

    // Minimize hides individual reminder details and shows compact top strip
    fireEvent.click(screen.getByRole('button', { name: 'Minimize reminders' }));
    expect(screen.queryByTestId('reminder-banner-grouped')).not.toBeInTheDocument();
    expect(screen.queryByText('Leave feedback')).not.toBeInTheDocument();

    const strip = screen.getByTestId('reminder-banner-minimized');
    expect(strip).toHaveTextContent('2 Reminders Due');
    expect(strip).toHaveTextContent('Design Review +1');

    // Re-rendering with the same reminder IDs keeps it minimized
    rerender(
      <ReminderBanner
        reminders={[r1, r2]}
        onOpenAndDismiss={onOpenAndDismiss}
        onDismiss={onDismiss}
      />
    );
    expect(screen.getByTestId('reminder-banner-minimized')).toBeInTheDocument();

    // A brand-new reminder firing automatically expands the grouped banner so it isn't missed
    rerender(
      <ReminderBanner
        reminders={[r1, r2, r3]}
        onOpenAndDismiss={onOpenAndDismiss}
        onDismiss={onDismiss}
      />
    );
    expect(screen.getByTestId('reminder-banner-grouped')).toBeInTheDocument();
    expect(screen.getByText('3 Reminders Due')).toBeInTheDocument();
    expect(screen.getByText('Standup Notes')).toBeInTheDocument();
  });
});
