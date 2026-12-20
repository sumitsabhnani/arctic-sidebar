import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { TabReminder } from '../../types';
import {
  doesTabUrlMatchBookmark,
  getEffectiveTabUrl,
  normalizeUrl
} from '../utils/url';
import {
  areReminderListsEqual,
  getStoredReminders,
  sanitizeReminders,
  saveStoredReminders,
  updateBadgeCount,
  REMINDERS_STORAGE_KEY
} from '../utils/reminderStorage';

const MAX_TIMEOUT_MS = 2147483647;

export function useReminders() {
  const [reminders, setReminders] = useState<TabReminder[]>([]);
  const [loading, setLoading] = useState(true);
  const mutationLockRef = useRef<Promise<void>>(Promise.resolve());
  const reconcileRequestedForRef = useRef<string>('');

  const withMutationLock = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = mutationLockRef.current.then(fn, fn);
    mutationLockRef.current = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }, []);

  // Initial load from storage
  useEffect(() => {
    let isMounted = true;
    getStoredReminders().then((list) => {
      if (isMounted) {
        setReminders(list);
        setLoading(false);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // Listen for storage changes across windows and background
  useEffect(() => {
    if (!chrome.storage || !chrome.storage.onChanged) return;

    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName === 'sync' || areaName === 'local') {
        if (changes[REMINDERS_STORAGE_KEY]) {
          const newList = sanitizeReminders(changes[REMINDERS_STORAGE_KEY].newValue);
          setReminders((prev) => (areReminderListsEqual(prev, newList) ? prev : newList));
        }
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChange);
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange);
    };
  }, []);

  // Exact next-trigger timer (0 idle re-renders when no scheduled reminders are pending)
  const [now, setNow] = useState(() => Date.now());

  const hasScheduledReminders = useMemo(
    () => reminders.some((r) => r.status === 'scheduled'),
    [reminders]
  );

  const nextScheduledTriggerAt = useMemo(() => {
    let earliest: number | null = null;
    for (const r of reminders) {
      if (r.status === 'scheduled' && r.triggerAt > now) {
        if (earliest === null || r.triggerAt < earliest) {
          earliest = r.triggerAt;
        }
      }
    }
    return earliest;
  }, [reminders, now]);

  useEffect(() => {
    if (nextScheduledTriggerAt === null) return;
    const delay = Math.min(Math.max(10, nextScheduledTriggerAt - Date.now() + 25), MAX_TIMEOUT_MS);
    const timer = setTimeout(() => {
      setNow(Date.now());
    }, delay);
    return () => clearTimeout(timer);
  }, [nextScheduledTriggerAt]);

  useEffect(() => {
    if (!hasScheduledReminders || typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setNow(Date.now());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [hasScheduledReminders]);

  // When reminders become overdue while sidebar is open, ask background worker to reconcile
  // (serialized under alarmLock + triggers native OS notification)
  useEffect(() => {
    const overdueScheduled = reminders.filter(
      (r) => r.status === 'scheduled' && r.triggerAt <= now
    );
    if (overdueScheduled.length === 0) {
      reconcileRequestedForRef.current = '';
      return;
    }

    const requestKey = overdueScheduled.map((r) => `${r.id}:${r.triggerAt}`).join(',');
    if (reconcileRequestedForRef.current === requestKey) return;
    reconcileRequestedForRef.current = requestKey;

    const fallbackLocalReconcile = () => {
      void withMutationLock(async () => {
        const currentList = await getStoredReminders();
        let changed = false;
        const ts = Date.now();
        for (const item of currentList) {
          if (item.status === 'scheduled' && item.triggerAt <= ts) {
            item.status = 'fired';
            changed = true;
          }
        }
        if (changed) {
          await saveStoredReminders(currentList);
          await updateBadgeCount(currentList);
          setReminders([...currentList]);
        }
      });
    };

    if (chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
      try {
        Promise.resolve(chrome.runtime.sendMessage({ type: 'RECONCILE_DUE_REMINDERS' })).catch(
          () => {
            fallbackLocalReconcile();
          }
        );
      } catch {
        fallbackLocalReconcile();
      }
    } else {
      fallbackLocalReconcile();
    }
  }, [reminders, now, withMutationLock]);

  const firedReminders = useMemo(() => {
    return reminders.filter(
      (r) => r.status === 'fired' || (r.status === 'scheduled' && r.triggerAt <= now)
    );
  }, [reminders, now]);

  const scheduledReminders = useMemo(() => {
    return reminders.filter(
      (r) => r.status === 'scheduled' && r.triggerAt > now
    );
  }, [reminders, now]);

  // Memoized O(1) lookup indices
  const reminderIndices = useMemo(() => {
    const byBookmarkId = new Map<string, TabReminder>();
    const byTabId = new Map<number, TabReminder>();
    const byNormalizedUrl = new Map<string, TabReminder>();

    for (const r of reminders) {
      if (r.bookmarkId && !byBookmarkId.has(r.bookmarkId)) {
        byBookmarkId.set(r.bookmarkId, r);
      }
      if (typeof r.tabId === 'number' && !byTabId.has(r.tabId)) {
        byTabId.set(r.tabId, r);
      }
      const norm = r.url ? normalizeUrl(r.url) : '';
      if (norm && !byNormalizedUrl.has(norm)) {
        byNormalizedUrl.set(norm, r);
      }
    }

    return { byBookmarkId, byTabId, byNormalizedUrl };
  }, [reminders]);

  /**
   * Find reminder attached to a bookmark node
   */
  const getReminderForBookmark = useCallback(
    (bookmarkId: string): TabReminder | undefined => {
      return reminderIndices.byBookmarkId.get(bookmarkId);
    },
    [reminderIndices]
  );

  /**
   * Find reminder attached to an open tab (matching URL-verified tabId or normalized URL)
   */
  const getReminderForTab = useCallback(
    (tabId: number, url?: string): TabReminder | undefined => {
      if (reminders.length === 0) return undefined;

      const normalizedUrl = url ? normalizeUrl(url) : '';
      const byTab = reminderIndices.byTabId.get(tabId);
      if (byTab) {
        if (
          !url ||
          !byTab.url ||
          normalizeUrl(byTab.url) === normalizedUrl ||
          doesTabUrlMatchBookmark(url, byTab.url)
        ) {
          return byTab;
        }
      }

      if (normalizedUrl) {
        const exact = reminderIndices.byNormalizedUrl.get(normalizedUrl);
        if (exact) return exact;
        return reminders.find((r) => Boolean(r.url) && doesTabUrlMatchBookmark(url!, r.url));
      }

      return undefined;
    },
    [reminders, reminderIndices]
  );

  /**
   * Create or update a tab reminder and schedule its Chrome alarm
   */
  const createOrUpdateReminder = useCallback(
    (params: {
      targetType: 'bookmark' | 'tab';
      bookmarkId?: string;
      tabId?: number;
      url: string;
      title: string;
      note: string;
      triggerAt: number;
      reminderId?: string;
    }): Promise<TabReminder> =>
      withMutationLock(async () => {
        const currentList = await getStoredReminders();
        const existingId = params.reminderId;

        let targetReminder: TabReminder;
        let matchIndex = existingId
          ? currentList.findIndex((r) => r.id === existingId)
          : currentList.findIndex(
              (r) =>
                (params.targetType === 'bookmark' &&
                  Boolean(params.bookmarkId) &&
                  r.bookmarkId === params.bookmarkId) ||
                (params.targetType === 'tab' &&
                  typeof params.tabId === 'number' &&
                  r.tabId === params.tabId)
            );

        if (matchIndex !== -1) {
          targetReminder = {
            ...currentList[matchIndex],
            targetType: params.targetType,
            bookmarkId: params.bookmarkId ?? currentList[matchIndex].bookmarkId,
            tabId: params.tabId ?? currentList[matchIndex].tabId,
            note: params.note,
            triggerAt: params.triggerAt,
            status: 'scheduled',
            url: params.url || currentList[matchIndex].url,
            title: params.title || currentList[matchIndex].title
          };
          currentList[matchIndex] = targetReminder;
        } else {
          targetReminder = {
            id: existingId || `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            targetType: params.targetType,
            bookmarkId: params.bookmarkId,
            tabId: params.tabId,
            url: params.url,
            title: params.title,
            note: params.note,
            triggerAt: params.triggerAt,
            status: 'scheduled',
            createdAt: Date.now()
          };
          currentList.push(targetReminder);
        }

        // Clear any stale OS notification if rescheduling an existing/fired reminder
        if (chrome.notifications && chrome.notifications.clear) {
          try {
            await chrome.notifications.clear(`notif:${targetReminder.id}`);
          } catch {
            // ignore
          }
        }

        // Schedule Chrome alarm
        if (chrome.alarms && chrome.alarms.create) {
          await chrome.alarms.create(`reminder:${targetReminder.id}`, {
            when: targetReminder.triggerAt
          });
        }

        await saveStoredReminders(currentList);
        await updateBadgeCount(currentList);
        setNow(Date.now());
        setReminders([...currentList]);

        return targetReminder;
      }),
    [withMutationLock]
  );

  /**
   * Delete reminder: clear alarm, clear notification, update storage & badge
   */
  const deleteReminder = useCallback(
    (id: string): Promise<void> =>
      withMutationLock(async () => {
        // Clear alarm
        if (chrome.alarms && chrome.alarms.clear) {
          try {
            await chrome.alarms.clear(`reminder:${id}`);
          } catch {
            // ignore
          }
        }

        // Clear notification if any
        if (chrome.notifications && chrome.notifications.clear) {
          try {
            await chrome.notifications.clear(`notif:${id}`);
          } catch {
            // ignore
          }
        }

        const currentList = await getStoredReminders();
        const filtered = currentList.filter((r) => r.id !== id);

        await saveStoredReminders(filtered);
        await updateBadgeCount(filtered);
        setReminders(filtered);
      }),
    [withMutationLock]
  );

  /**
   * Snooze reminder by N minutes (defaults to 15m)
   */
  const snoozeReminder = useCallback(
    (id: string, minutes = 15): Promise<void> =>
      withMutationLock(async () => {
        const currentList = await getStoredReminders();
        const index = currentList.findIndex((r) => r.id === id);
        if (index === -1) return;

        const newTriggerAt = Date.now() + minutes * 60 * 1000;
        currentList[index] = {
          ...currentList[index],
          triggerAt: newTriggerAt,
          status: 'scheduled'
        };

        // Clear any existing notification
        if (chrome.notifications && chrome.notifications.clear) {
          try {
            await chrome.notifications.clear(`notif:${id}`);
          } catch {
            // ignore
          }
        }

        // Reschedule Chrome alarm
        if (chrome.alarms && chrome.alarms.create) {
          await chrome.alarms.create(`reminder:${id}`, {
            when: newTriggerAt
          });
        }

        await saveStoredReminders(currentList);
        await updateBadgeCount(currentList);
        setNow(Date.now());
        setReminders([...currentList]);
      }),
    [withMutationLock]
  );

  /**
   * Dismiss reminder without opening
   */
  const dismissReminder = useCallback(
    async (id: string): Promise<void> => {
      await deleteReminder(id);
    },
    [deleteReminder]
  );

  /**
   * Open tab associated with reminder and dismiss reminder
   */
  const openAndDismissReminder = useCallback(
    async (reminder: TabReminder): Promise<void> => {
      let opened = false;
      try {
        const tabs = await chrome.tabs.query({});
        const targetNormalized = normalizeUrl(reminder.url);

        const matchesUrl = (t: chrome.tabs.Tab): boolean => {
          const effectiveUrl = getEffectiveTabUrl(t);
          if (!effectiveUrl || !reminder.url) return false;
          return (
            normalizeUrl(effectiveUrl) === targetNormalized ||
            doesTabUrlMatchBookmark(effectiveUrl, reminder.url)
          );
        };

        // Priority 1: matching tabId whose URL is still compatible (or empty while loading)
        let matchingTab = tabs.find((t) => {
          if (typeof reminder.tabId !== 'number' || t.id !== reminder.tabId) return false;
          const effectiveUrl = getEffectiveTabUrl(t);
          return !effectiveUrl || matchesUrl(t);
        });

        // Priority 2: any open tab matching the reminder's URL (including sleeping/redirected tabs)
        if (!matchingTab) {
          matchingTab = tabs.find((t) => matchesUrl(t));
        }

        if (matchingTab && typeof matchingTab.id === 'number') {
          if (typeof matchingTab.windowId === 'number') {
            try {
              await chrome.windows.update(matchingTab.windowId, { focused: true });
            } catch {
              // ignore
            }
          }
          try {
            await chrome.tabs.update(matchingTab.id, { active: true });
            opened = true;
          } catch {
            if (reminder.url) {
              await chrome.tabs.create({ url: reminder.url, active: true });
              opened = true;
            }
          }
        } else if (reminder.url) {
          await chrome.tabs.create({ url: reminder.url, active: true });
          opened = true;
        } else {
          opened = true;
        }
      } catch (err) {
        console.warn('[useReminders] Could not focus/open tab:', err);
      }

      if (opened) {
        await deleteReminder(reminder.id);
      }
    },
    [deleteReminder]
  );

  return {
    reminders,
    firedReminders,
    scheduledReminders,
    loading,
    getReminderForBookmark,
    getReminderForTab,
    createOrUpdateReminder,
    deleteReminder,
    snoozeReminder,
    dismissReminder,
    openAndDismissReminder
  };
}
