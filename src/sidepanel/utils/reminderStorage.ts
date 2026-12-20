import type { TabReminder } from '../../types';

export const REMINDERS_STORAGE_KEY = 'tab_reminders';
export const REMINDERS_LOCAL_NEWER_KEY = 'tab_reminders_local_newer';

/**
 * Validate and sanitize raw reminder payloads from chrome.storage or storage.onChanged
 */
export function sanitizeReminders(raw: unknown): TabReminder[] {
  if (!Array.isArray(raw)) return [];
  const result: TabReminder[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.id !== 'string' ||
      !rec.id ||
      (rec.targetType !== 'bookmark' && rec.targetType !== 'tab') ||
      typeof rec.url !== 'string' ||
      typeof rec.triggerAt !== 'number' ||
      !Number.isFinite(rec.triggerAt) ||
      (rec.status !== 'scheduled' && rec.status !== 'fired')
    ) {
      continue;
    }
    result.push({
      id: rec.id,
      targetType: rec.targetType,
      ...(typeof rec.bookmarkId === 'string' && rec.bookmarkId
        ? { bookmarkId: rec.bookmarkId }
        : {}),
      ...(typeof rec.tabId === 'number' && Number.isFinite(rec.tabId) ? { tabId: rec.tabId } : {}),
      url: rec.url,
      title: typeof rec.title === 'string' ? rec.title : '',
      note: typeof rec.note === 'string' ? rec.note : '',
      triggerAt: rec.triggerAt,
      status: rec.status,
      createdAt:
        typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
          ? rec.createdAt
          : rec.triggerAt
    });
  }
  return result;
}

/**
 * Check whether two reminder arrays are equivalent to avoid duplicate state/badge updates
 */
export function areReminderListsEqual(a: TabReminder[], b: TabReminder[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.targetType !== y.targetType ||
      x.bookmarkId !== y.bookmarkId ||
      x.tabId !== y.tabId ||
      x.url !== y.url ||
      x.title !== y.title ||
      x.note !== y.note ||
      x.triggerAt !== y.triggerAt ||
      x.status !== y.status ||
      x.createdAt !== y.createdAt
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Read all reminders from chrome.storage.sync (with automatic fallback to chrome.storage.local).
 * If a prior sync write failed (e.g. quota exceeded), prefer the newer local backup so stale
 * sync data never shadows local mutations.
 */
export async function getStoredReminders(): Promise<TabReminder[]> {
  let localReminders: TabReminder[] | null = null;
  let localIsNewer = false;

  try {
    if (chrome.storage && chrome.storage.local) {
      const localData = await chrome.storage.local.get([
        REMINDERS_STORAGE_KEY,
        REMINDERS_LOCAL_NEWER_KEY
      ]);
      if (Array.isArray(localData[REMINDERS_STORAGE_KEY])) {
        localReminders = sanitizeReminders(localData[REMINDERS_STORAGE_KEY]);
      }
      localIsNewer = localData[REMINDERS_LOCAL_NEWER_KEY] === true;
    }
  } catch (err) {
    console.error('[Arctic Reminders] Error reading from storage.local:', err);
  }

  if (localIsNewer && localReminders !== null) {
    return localReminders;
  }

  try {
    if (chrome.storage && chrome.storage.sync) {
      const syncData = await chrome.storage.sync.get(REMINDERS_STORAGE_KEY);
      if (Array.isArray(syncData[REMINDERS_STORAGE_KEY])) {
        return sanitizeReminders(syncData[REMINDERS_STORAGE_KEY]);
      }
    }
  } catch (err) {
    console.warn('[Arctic Reminders] Could not read from storage.sync, trying local:', err);
  }

  if (localReminders !== null) {
    return localReminders;
  }

  return [];
}

/**
 * Save reminders to chrome.storage.sync (with automatic fallback and local backup)
 */
export async function saveStoredReminders(reminders: TabReminder[]): Promise<void> {
  let syncSuccess = false;

  try {
    if (chrome.storage && chrome.storage.sync) {
      await chrome.storage.sync.set({ [REMINDERS_STORAGE_KEY]: reminders });
      syncSuccess = true;
    }
  } catch (err) {
    console.warn('[Arctic Reminders] Failed to save to storage.sync, falling back to local:', err);
  }

  try {
    if (chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({
        [REMINDERS_STORAGE_KEY]: reminders,
        [REMINDERS_LOCAL_NEWER_KEY]: !syncSuccess
      });
    }
  } catch (err) {
    if (!syncSuccess) {
      console.error('[Arctic Reminders] Failed to save to storage.local as well:', err);
    }
  }
}

/**
 * Update the extension toolbar badge to reflect overdue ('fired') reminders
 */
export async function updateBadgeCount(reminders?: TabReminder[]): Promise<number> {
  try {
    const list = reminders !== undefined ? sanitizeReminders(reminders) : await getStoredReminders();
    const firedCount = list.filter((r) => r.status === 'fired').length;

    if (chrome.action && chrome.action.setBadgeText) {
      await chrome.action.setBadgeText({
        text: firedCount > 0 ? String(firedCount) : ''
      });
      if (chrome.action.setBadgeBackgroundColor) {
        await chrome.action.setBadgeBackgroundColor({ color: '#EF4444' });
      }
    }
    return firedCount;
  } catch (err) {
    console.warn('[Arctic Reminders] Could not update badge count:', err);
    return 0;
  }
}
