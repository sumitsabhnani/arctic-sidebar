import type { SpaceItem, TabBinding } from '../../types';

export const SIDEBAR_BOOTSTRAP_STORAGE_KEY = 'arctic_sidebar_bootstrap_v1';
const MAX_BOOTSTRAP_TABS = 150;
const MAX_INLINE_FAVICON_URL_LEN = 2048;
const BOOTSTRAP_BOOKMARKS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const BOOTSTRAP_TABS_MAX_AGE_MS = 30 * 60 * 1000;

export interface SidebarBootstrapCollapsedSections {
  quickAccess: boolean;
  workspace: boolean;
  workspaceBySpaceId?: Record<string, boolean>;
  todayTabs: boolean;
}

export interface SidebarBootstrapSnapshot {
  updatedAt: number;
  tabsUpdatedAt?: number;
  spaces?: SpaceItem[];
  activeSpaceId?: string;
  activeFolderIds?: {
    quickAccessId: string | null;
    workspaceId: string | null;
    defaultRootId: string | null;
  };
  quickAccessNode?: chrome.bookmarks.BookmarkTreeNode | null;
  workspaceNode?: chrome.bookmarks.BookmarkTreeNode | null;
  collapsedFolderIds?: Record<string, boolean>;
  collapsedSections?: SidebarBootstrapCollapsedSections;
  quickAccessDensity?: 'relaxed' | 'compact';
  tabsDensity?: 'relaxed' | 'compact';
  showMemorySaverBar?: boolean;
  edgeTriggerEnabled?: boolean;
  sidebarDockSide?: 'left' | 'right';
  hasDismissedLeftSideTip?: boolean;
  whatsNewUnreadVersion?: string | null;
  windowId?: number | null;
  activeTabId?: number | null;
  windowTabs?: chrome.tabs.Tab[];
  bindingsByBookmarkId?: Record<string, TabBinding>;
  bookmarkIdByTabId?: Record<number, string>;
  tabSpaceByTabId?: Record<number, string>;
  customTabTitles?: Record<number, string>;
}

let memorySnapshot: SidebarBootstrapSnapshot | null | undefined = undefined;

function sanitizeTabForBootstrap(tab: chrome.tabs.Tab): chrome.tabs.Tab {
  const favIconUrl =
    typeof tab.favIconUrl === 'string' && tab.favIconUrl.length <= MAX_INLINE_FAVICON_URL_LEN
      ? tab.favIconUrl
      : undefined;

  return {
    id: tab.id,
    index: tab.index,
    windowId: tab.windowId,
    highlighted: Boolean(tab.highlighted),
    active: Boolean(tab.active),
    pinned: Boolean(tab.pinned),
    incognito: Boolean(tab.incognito),
    selected: Boolean(tab.selected),
    discarded: Boolean(tab.discarded),
    autoDiscardable: tab.autoDiscardable !== false,
    groupId: typeof tab.groupId === 'number' ? tab.groupId : -1,
    url: tab.url,
    pendingUrl: tab.pendingUrl,
    title: tab.title,
    status: tab.status,
    audible: Boolean(tab.audible),
    ...(favIconUrl ? { favIconUrl } : {}),
    ...(tab.mutedInfo ? { mutedInfo: { muted: Boolean(tab.mutedInfo.muted) } } : {})
  } as chrome.tabs.Tab;
}

export function sanitizeTabsForBootstrap(tabs: chrome.tabs.Tab[]): chrome.tabs.Tab[] {
  return tabs.slice(0, MAX_BOOTSTRAP_TABS).map(sanitizeTabForBootstrap);
}

/**
 * Synchronously reads the last warm sidebar UI snapshot from `localStorage` (cached in memory
 * after first read) so reopening `sidepanel.html` from minimized renders Frame 0 completely
 * hydrated without loading spinners, Quick Access height pop-in, or wrong-space flashes.
 */
export function readSidebarBootstrap(): SidebarBootstrapSnapshot | null {
  if (memorySnapshot !== undefined) {
    return memorySnapshot;
  }

  if (typeof window === 'undefined' || !window.localStorage) {
    memorySnapshot = null;
    return null;
  }

  try {
    const raw = window.localStorage.getItem(SIDEBAR_BOOTSTRAP_STORAGE_KEY);
    if (!raw) {
      memorySnapshot = null;
      return null;
    }

    const parsed = JSON.parse(raw) as SidebarBootstrapSnapshot | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.updatedAt !== 'number') {
      memorySnapshot = null;
      return null;
    }

    const now = Date.now();
    if (now - parsed.updatedAt > BOOTSTRAP_BOOKMARKS_MAX_AGE_MS) {
      memorySnapshot = null;
      return null;
    }

    // Expire transient tab list quicker than bookmark/layout structure
    const tabsAge = now - (typeof parsed.tabsUpdatedAt === 'number' ? parsed.tabsUpdatedAt : parsed.updatedAt);
    if (tabsAge > BOOTSTRAP_TABS_MAX_AGE_MS) {
      const {
        windowTabs: _wt,
        activeTabId: _at,
        bindingsByBookmarkId: _bb,
        bookmarkIdByTabId: _bt,
        ...rest
      } = parsed;
      memorySnapshot = rest;
      return memorySnapshot;
    }

    memorySnapshot = parsed;
    return memorySnapshot;
  } catch {
    memorySnapshot = null;
    return null;
  }
}

export function persistSidebarBootstrap(
  patch: Partial<Omit<SidebarBootstrapSnapshot, 'updatedAt'>>
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;

  try {
    const now = Date.now();
    const base = readSidebarBootstrap();
    const hasTabsPatch =
      patch.windowTabs !== undefined ||
      patch.activeTabId !== undefined ||
      patch.bindingsByBookmarkId !== undefined;

    const next: SidebarBootstrapSnapshot = {
      ...(base || { updatedAt: now }),
      ...patch,
      ...(patch.windowTabs ? { windowTabs: sanitizeTabsForBootstrap(patch.windowTabs) } : {}),
      updatedAt: now,
      tabsUpdatedAt: hasTabsPatch ? now : base?.tabsUpdatedAt ?? now
    };

    memorySnapshot = next;
    window.localStorage.setItem(SIDEBAR_BOOTSTRAP_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota or restricted localStorage errors
  }
}

export function clearSidebarBootstrap(): void {
  memorySnapshot = null;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(SIDEBAR_BOOTSTRAP_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function resetSidebarBootstrapForTests(): void {
  clearSidebarBootstrap();
  memorySnapshot = undefined;
}
