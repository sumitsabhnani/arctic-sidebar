import type { LocalSettings, SpaceItem, SyncedSpaceItem } from '../../types';

export function inferSpaceIcon(name: string): string {
  const lower = name.trim().toLowerCase();
  if (lower === 'home') return 'home';
  if (lower === 'work' || lower.includes('work')) return 'briefcase';
  if (lower === 'personal' || lower.includes('personal')) return 'user';
  if (
    lower.includes('learn') ||
    lower.includes('study') ||
    lower.includes('read') ||
    lower.includes('book') ||
    lower.includes('course')
  ) {
    return 'book';
  }
  if (lower.includes('dev') || lower.includes('code') || lower.includes('tech')) {
    return 'code';
  }
  return 'folder';
}

export function toSyncedSpaces(
  spaces: SpaceItem[],
  prevNamesById?: Record<string, string>
): SyncedSpaceItem[] {
  return spaces.map((s) => {
    const prevName = prevNamesById?.[s.id]?.trim();
    const trimmedName = s.name.trim() || (s.id === 'home' ? 'Home' : s.name);
    return {
      id: s.id,
      name: trimmedName,
      ...(s.icon ? { icon: s.icon } : {}),
      ...(prevName && prevName !== trimmedName ? { prevName } : {})
    };
  });
}

export function parseSyncedSpaces(raw: unknown): SyncedSpaceItem[] {
  if (!Array.isArray(raw)) return [];
  const parsed: SyncedSpaceItem[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!rawId || !rawName || seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    const icon = typeof obj.icon === 'string' && obj.icon.trim() ? obj.icon.trim() : undefined;
    const prevName =
      typeof obj.prevName === 'string' && obj.prevName.trim() ? obj.prevName.trim() : undefined;
    parsed.push({
      id: rawId,
      name: rawName,
      ...(icon ? { icon } : {}),
      ...(prevName ? { prevName } : {})
    });
  }

  return parsed;
}

export function areSyncedSpacesEqual(
  a: SyncedSpaceItem[] | undefined,
  b: SyncedSpaceItem[]
): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const sa = a[i];
    const sb = b[i];
    if (
      sa.id !== sb.id ||
      sa.name.trim() !== sb.name.trim() ||
      (sa.icon || '') !== (sb.icon || '')
    ) {
      return false;
    }
  }
  return true;
}

export function nextMonotonicSpacesTimestamp(prevLocal?: number, prevSync?: number): number {
  const localTs = typeof prevLocal === 'number' && Number.isFinite(prevLocal) ? prevLocal : 0;
  const syncTs = typeof prevSync === 'number' && Number.isFinite(prevSync) ? prevSync : 0;
  return Math.max(Date.now(), localTs + 1, syncTs + 1);
}

export interface MergedRemoteSpacesResult {
  mergedSpaces: SpaceItem[];
  idRedirects: Record<string, string>;
  prevNameBySpaceId: Record<string, string>;
  renamedLocalFolders: Array<{ folderId: string; newTitle: string }>;
  allMatchedWithFolderIds: boolean;
}

/**
 * Merges machine-independent synced Space metadata (`id`, `name`, `icon`, `prevName`) into
 * device-local `SpaceItem[]`, strictly preserving local `folderId` and `quickAccessFolderId`
 * values (since Chrome bookmark node IDs are per-device and never portable across machines).
 */
export function mergeRemoteSyncedSpaces(params: {
  localSpaces: SpaceItem[];
  remoteSpaces: SyncedSpaceItem[];
}): MergedRemoteSpacesResult {
  const { localSpaces, remoteSpaces } = params;
  const usedLocalIndices = new Set<number>();
  const idRedirects: Record<string, string> = {};
  const prevNameBySpaceId: Record<string, string> = {};
  const renamedLocalFolders: Array<{ folderId: string; newTitle: string }> = [];
  const mergedSpaces: SpaceItem[] = [];
  let allMatchedWithFolderIds = remoteSpaces.length > 0;

  const isLocalHomeEntry = (s: SpaceItem): boolean => {
    const lower = s.name.trim().toLowerCase();
    return s.id === 'home' || lower === 'home' || lower === 'workspace';
  };

  for (const rs of remoteSpaces) {
    const trimmedName = rs.name.trim();
    if (rs.prevName?.trim()) {
      prevNameBySpaceId[rs.id] = rs.prevName.trim();
    }

    if (rs.id === 'home') {
      const homeIdx = localSpaces.findIndex(
        (s, idx) => !usedLocalIndices.has(idx) && isLocalHomeEntry(s)
      );
      if (homeIdx !== -1) {
        usedLocalIndices.add(homeIdx);
        const localHome = localSpaces[homeIdx];
        if (localHome.id !== 'home') {
          idRedirects[localHome.id] = 'home';
        }
        if (localHome.folderId && localHome.name.trim() !== trimmedName) {
          renamedLocalFolders.push({ folderId: localHome.folderId, newTitle: trimmedName });
        }
        if (!localHome.folderId) {
          allMatchedWithFolderIds = false;
        }
        mergedSpaces.push({
          ...localHome,
          id: 'home',
          name: trimmedName,
          icon: rs.icon || localHome.icon || 'home'
        });
      } else {
        allMatchedWithFolderIds = false;
        mergedSpaces.push({
          id: 'home',
          name: trimmedName,
          folderId: '',
          icon: rs.icon || 'home'
        });
      }
      continue;
    }

    // Match non-Home space by: 1) exact ID, 2) prevName (case-insensitive), 3) current name (case-insensitive)
    let matchIdx = localSpaces.findIndex(
      (s, idx) => !usedLocalIndices.has(idx) && s.id !== 'home' && s.id === rs.id
    );
    if (matchIdx === -1 && rs.prevName?.trim()) {
      const prevLower = rs.prevName.trim().toLowerCase();
      matchIdx = localSpaces.findIndex(
        (s, idx) =>
          !usedLocalIndices.has(idx) &&
          s.id !== 'home' &&
          s.name.trim().toLowerCase() === prevLower
      );
    }
    if (matchIdx === -1) {
      const targetLower = trimmedName.toLowerCase();
      matchIdx = localSpaces.findIndex(
        (s, idx) =>
          !usedLocalIndices.has(idx) &&
          s.id !== 'home' &&
          s.name.trim().toLowerCase() === targetLower
      );
    }

    if (matchIdx !== -1) {
      usedLocalIndices.add(matchIdx);
      const localMatch = localSpaces[matchIdx];
      if (localMatch.id !== rs.id) {
        idRedirects[localMatch.id] = rs.id;
      }
      if (localMatch.folderId && localMatch.name.trim() !== trimmedName) {
        renamedLocalFolders.push({ folderId: localMatch.folderId, newTitle: trimmedName });
      }
      if (!localMatch.folderId) {
        allMatchedWithFolderIds = false;
      }
      mergedSpaces.push({
        ...localMatch,
        id: rs.id,
        name: trimmedName,
        icon: rs.icon || localMatch.icon || inferSpaceIcon(trimmedName)
      });
    } else {
      allMatchedWithFolderIds = false;
      mergedSpaces.push({
        id: rs.id,
        name: trimmedName,
        folderId: '',
        icon: rs.icon || inferSpaceIcon(trimmedName)
      });
    }
  }

  return {
    mergedSpaces,
    idRedirects,
    prevNameBySpaceId,
    renamedLocalFolders,
    allMatchedWithFolderIds
  };
}

/**
 * Lightweight background reconciliation used when `sidepanel.html` is closed so the minimized
 * Edge Rail and New Tab / Command page reflect remote `chrome.storage.sync` space renames immediately.
 */
export async function reconcileSyncedSpacesInBackground(): Promise<boolean> {
  if (!chrome.storage?.local?.get || !chrome.storage?.local?.set || !chrome.storage?.sync?.get) {
    return false;
  }

  try {
    const [localRaw, syncRaw] = await Promise.all([
      chrome.storage.local.get([
        'spaces',
        'spacesUpdatedAt',
        'activeSpaceId',
        'tabSpaceByTabId'
      ]) as Promise<LocalSettings>,
      chrome.storage.sync.get(['spaces', 'spacesUpdatedAt'])
    ]);

    const localSpaces = Array.isArray(localRaw.spaces) ? localRaw.spaces : [];
    const remoteSpaces = parseSyncedSpaces(syncRaw.spaces);
    const localUpdatedAt =
      typeof localRaw.spacesUpdatedAt === 'number' ? localRaw.spacesUpdatedAt : 0;
    const remoteUpdatedAt =
      typeof syncRaw.spacesUpdatedAt === 'number' ? syncRaw.spacesUpdatedAt : 0;

    if (localSpaces.length === 0 || remoteSpaces.length === 0 || remoteUpdatedAt <= localUpdatedAt) {
      return false;
    }

    const merged = mergeRemoteSyncedSpaces({ localSpaces, remoteSpaces });

    // Update any matched Arctic-owned bookmark folder titles locally (skip external folders outside Arctic)
    if (merged.renamedLocalFolders.length > 0 && chrome.bookmarks?.getSubTree && chrome.bookmarks?.update) {
      for (const { folderId, newTitle } of merged.renamedLocalFolders) {
        try {
          const [folderSub] = await chrome.bookmarks.getSubTree(folderId);
          if (!folderSub || folderSub.url || !folderSub.parentId) continue;
          if (folderSub.parentId === '0' || folderSub.parentId === '1' || folderSub.parentId === '2') {
            continue;
          }
          const [parentSub] = await chrome.bookmarks.getSubTree(folderSub.parentId);
          if (parentSub && !parentSub.url && parentSub.title === 'Arctic' && folderSub.title !== newTitle) {
            await chrome.bookmarks.update(folderId, { title: newTitle });
          }
        } catch {
          // ignore missing or read-only folder
        }
      }
    }

    // Only write spaces with valid local folderIds; if a brand-new space still needs folder
    // discovery/creation, keep spacesUpdatedAt unadvanced so useBookmarks materializes it on open.
    const nextLocalSpaces = merged.allMatchedWithFolderIds
      ? merged.mergedSpaces
      : merged.mergedSpaces.filter((s) => Boolean(s.folderId));

    if (nextLocalSpaces.length === 0) {
      return false;
    }

    const localPayload: Record<string, unknown> = {
      spaces: nextLocalSpaces
    };
    if (merged.allMatchedWithFolderIds) {
      localPayload.spacesUpdatedAt = remoteUpdatedAt;
    }

    if (localRaw.activeSpaceId && merged.idRedirects[localRaw.activeSpaceId]) {
      localPayload.activeSpaceId = merged.idRedirects[localRaw.activeSpaceId];
    }

    if (Object.keys(merged.idRedirects).length > 0 && localRaw.tabSpaceByTabId) {
      const updatedTabSpaces = { ...localRaw.tabSpaceByTabId };
      let changedTabSpaces = false;
      for (const [tabIdKey, spId] of Object.entries(updatedTabSpaces)) {
        if (merged.idRedirects[spId]) {
          updatedTabSpaces[Number(tabIdKey)] = merged.idRedirects[spId];
          changedTabSpaces = true;
        }
      }
      if (changedTabSpaces) {
        localPayload.tabSpaceByTabId = updatedTabSpaces;
      }
    }

    await chrome.storage.local.set(localPayload);
    return true;
  } catch {
    return false;
  }
}
