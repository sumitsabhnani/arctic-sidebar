import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useReminders } from './useReminders';
import type { TabReminder } from '../../types';

describe('useReminders hook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a new reminder, schedules Chrome alarm, and updates badge', async () => {
    const { result } = renderHook(() => useReminders());

    let created: TabReminder | undefined;
    await act(async () => {
      created = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_123',
        url: 'https://example.com/docs',
        title: 'Project Docs',
        note: 'Review deployment checklist',
        triggerAt: Date.now() + 30 * 60 * 1000
      });
    });

    expect(created).toBeDefined();
    expect(created?.id).toMatch(/^rem_/);
    expect(created?.status).toBe('scheduled');
    expect(created?.note).toBe('Review deployment checklist');

    // Chrome alarm was registered
    expect(chrome.alarms.create).toHaveBeenCalledWith(
      `reminder:${created?.id}`,
      expect.objectContaining({
        when: created?.triggerAt
      })
    );

    // Stored in storage.sync
    expect(chrome.storage.sync.set).toHaveBeenCalled();

    // Hook state updated
    expect(result.current.reminders.length).toBe(1);
    expect(result.current.getReminderForBookmark('bm_123')).toBeDefined();
  });

  it('snoozes a reminder by 15 minutes and reschedules alarm', async () => {
    const { result } = renderHook(() => useReminders());

    let created: TabReminder | undefined;
    await act(async () => {
      created = await result.current.createOrUpdateReminder({
        targetType: 'tab',
        tabId: 42,
        url: 'https://example.com',
        title: 'Tab 42',
        note: 'Check analytics',
        triggerAt: Date.now() + 5000
      });
    });

    const oldTrigger = created!.triggerAt;

    await act(async () => {
      await result.current.snoozeReminder(created!.id, 15);
    });

    const snoozed = result.current.getReminderForTab(42);
    expect(snoozed).toBeDefined();
    expect(snoozed!.status).toBe('scheduled');
    expect(snoozed!.triggerAt).toBeGreaterThan(oldTrigger);

    // Alarm recreated with new trigger time
    expect(chrome.alarms.create).toHaveBeenCalledWith(
      `reminder:${created!.id}`,
      expect.objectContaining({
        when: snoozed!.triggerAt
      })
    );
  });

  it('deletes a reminder, clearing alarm and notification', async () => {
    const { result } = renderHook(() => useReminders());

    let created: TabReminder | undefined;
    await act(async () => {
      created = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_456',
        url: 'https://example.com/test',
        title: 'Test',
        note: 'Note',
        triggerAt: Date.now() + 10000
      });
    });

    expect(result.current.reminders.length).toBe(1);

    await act(async () => {
      await result.current.deleteReminder(created!.id);
    });

    expect(result.current.reminders.length).toBe(0);
    expect(chrome.alarms.clear).toHaveBeenCalledWith(`reminder:${created!.id}`);
    expect(chrome.notifications.clear).toHaveBeenCalledWith(`notif:${created!.id}`);
  });

  it('filters fired overdue reminders correctly', async () => {
    const { result } = renderHook(() => useReminders());

    await act(async () => {
      await result.current.createOrUpdateReminder({
        targetType: 'tab',
        tabId: 10,
        url: 'https://github.com',
        title: 'GitHub',
        note: 'Pull Request Review',
        triggerAt: Date.now() + 5000
      });
    });

    expect(result.current.firedReminders.length).toBe(0);
    expect(result.current.scheduledReminders.length).toBe(1);
  });

  it('serializes rapid concurrent deleteReminder calls without resurrecting dismissed reminders', async () => {
    const { result } = renderHook(() => useReminders());

    let r1: TabReminder | undefined;
    let r2: TabReminder | undefined;
    await act(async () => {
      r1 = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_a',
        url: 'https://a.com',
        title: 'A',
        note: 'First',
        triggerAt: Date.now() + 60000
      });
      r2 = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_b',
        url: 'https://b.com',
        title: 'B',
        note: 'Second',
        triggerAt: Date.now() + 60000
      });
    });

    await act(async () => {
      await Promise.all([
        result.current.deleteReminder(r1!.id),
        result.current.deleteReminder(r2!.id)
      ]);
    });

    expect(result.current.reminders).toEqual([]);
  });

  it('clears active OS notification when rescheduling and deduplicates reminders per target', async () => {
    const { result } = renderHook(() => useReminders());

    let first: TabReminder | undefined;
    await act(async () => {
      first = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_dup',
        url: 'https://example.com/doc',
        title: 'Doc',
        note: 'Initial note',
        triggerAt: Date.now() + 60000
      });
    });

    vi.clearAllMocks();

    // Calling without reminderId for the same bookmarkId updates in place and clears any notification
    let updated: TabReminder | undefined;
    await act(async () => {
      updated = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_dup',
        url: 'https://example.com/doc',
        title: 'Doc',
        note: 'Updated note',
        triggerAt: Date.now() + 120000
      });
    });

    expect(updated?.id).toBe(first?.id);
    expect(result.current.reminders.length).toBe(1);
    expect(result.current.reminders[0].note).toBe('Updated note');
    expect(chrome.notifications.clear).toHaveBeenCalledWith(`notif:${first?.id}`);
  });

  it('ignores stale tabId collisions when tab URL is on an unrelated site', async () => {
    const { result } = renderHook(() => useReminders());

    await act(async () => {
      await result.current.createOrUpdateReminder({
        targetType: 'tab',
        tabId: 5,
        url: 'https://linear.app/issue/123',
        title: 'Linear Issue',
        note: 'Follow up',
        triggerAt: Date.now() + 60000
      });
    });

    // Unrelated site sharing reused tabId 5 must not match
    expect(result.current.getReminderForTab(5, 'https://youtube.com/watch?v=abc')).toBeUndefined();
    // Same URL or omitted URL still matches
    expect(result.current.getReminderForTab(5, 'https://linear.app/issue/123')).toBeDefined();
    expect(result.current.getReminderForTab(5)).toBeDefined();
  });

  it('openAndDismissReminder matches sleeping tabs via pendingUrl and falls back to tabs.create on update failure', async () => {
    const { result } = renderHook(() => useReminders());

    let created: TabReminder | undefined;
    await act(async () => {
      created = await result.current.createOrUpdateReminder({
        targetType: 'bookmark',
        bookmarkId: 'bm_gmail',
        url: 'https://gmail.com',
        title: 'Gmail',
        note: 'Reply',
        triggerAt: Date.now() + 60000
      });
    });

    vi.spyOn(chrome.tabs, 'query').mockResolvedValueOnce([
      {
        id: 77,
        windowId: 10,
        url: '',
        pendingUrl: 'https://mail.google.com/mail/u/0/#inbox',
        discarded: true,
        active: false
      } as chrome.tabs.Tab
    ]);
    vi.spyOn(chrome.tabs, 'update').mockRejectedValueOnce(new Error('No tab with id: 77'));

    await act(async () => {
      await result.current.openAndDismissReminder(created!);
    });

    expect(chrome.tabs.update).toHaveBeenCalledWith(77, { active: true });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'https://gmail.com', active: true });
    expect(result.current.reminders).toEqual([]);
  });
});
