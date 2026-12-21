import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import type { TabBinding, LocalSettings, TabWithFaviconMeta } from '../../types';
import {
  doesTabUrlMatchBookmark,
  getEffectiveTabUrl,
  isAutoRenameableDocumentUrl,
  isFileUrl,
  isUntitledOrPlaceholderDocumentTitle,
  isUrlNavigatedAway,
  normalizeNavigationInput,
  normalizeUrl,
  resolveDotNewRedirect,
  resolveUntitledDocumentTitleUpdate
} from '../utils/url';
import { captureVerifiedTabFavicon } from '../utils/faviconCache';
import {
  blurSidebarActiveElementIfPointer,
  clearKnownTabTerminalState,
  focusActiveMediaOrPageInTab
} from '../utils/tabPageFocus';
import {
  collectBookmarkSubtreeIds,
  hasTextFragment,
  scrollToHighlightInTab
} from '../utils/highlight';
import { findNodeInTrees, markRecentlyMoved } from '../utils/dnd';
import {
  clearAllPersistedBindings,
  findMatchingUnboundTabForBookmark,
  getPersistedBindings,
  isArcticCommandTab,
  reconcileTabsAndBookmarksState,
  removePersistedBindings,
  upsertPersistedBindings
} from '../utils/reconcileBindings';
import {
  persistSidebarBootstrap,
  readSidebarBootstrap
} from '../utils/sidebarBootstrap';

export { isArcticCommandTab };

const TAB_RESET_DEDUPE_WINDOW_MS = 500;

/**
 * Returns true for expected, recoverable Chrome tab navigation rejections
 * (e.g. user canceled a `beforeunload` dialog, superseded double-click navigation,
 * tab closed mid-action, tab-strip drag lock, or empty history back navigation)
 * so we handle them gracefully without polluting `chrome://extensions` with warnings.
 */
export function isExpectedTabNavigationError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /navigation rejected|no tab with id|tab .* not found|cannot be edited right now|cannot find a (?:next|previous) page/i.test(
    msg
  );
}

/**
 * @chrome-workaround(newtab-omnibox-focus): Clean up unfocused command.html / newtab.html tabs spawned by the focus.js redirect workaround.
 * Closes any unfocused empty Arctic Command / New Tab tabs in the given window
 * when focus switches to another tab (e.g. pressing Cmd+T repeatedly or clicking another tab).
 */
export async function closeInactiveArcticCommandTabs(
  windowId: number,
  activeTabId: number,
  boundTabIds?: Record<number, string>
): Promise<number[]> {
  if (!chrome?.tabs?.query || !chrome?.tabs?.remove) return [];

  try {
    const tabs = await chrome.tabs.query({ windowId });
    if (tabs.length <= 1) return [];

    const currentActiveTab = tabs.find((t) => t.active);
    const effectiveActiveTab =
      tabs.find((t) => t.id === activeTabId) || currentActiveTab;

    // Check if the currently active (or activated) tab is the transient newtab.html redirect stub (focus.js),
    // which spawns command.html with a higher tab ID
    const isRedirectStubTab = (tab?: chrome.tabs.Tab) => {
      const rawUrl = (tab?.url || tab?.pendingUrl || '').trim().toLowerCase();
      return (
        rawUrl.startsWith('chrome://newtab') ||
        rawUrl.startsWith('edge://newtab') ||
        rawUrl === 'about:newtab' ||
        rawUrl.includes('/newtab.html')
      );
    };
    const redirectAnchorTabId = isRedirectStubTab(currentActiveTab)
      ? (currentActiveTab?.id ?? activeTabId)
      : isRedirectStubTab(effectiveActiveTab)
      ? activeTabId
      : null;

    let bookmarkIdByTabId = boundTabIds;
    if (!bookmarkIdByTabId && chrome?.storage?.session?.get) {
      try {
        const session = await chrome.storage.session.get(['bookmarkIdByTabId']);
        bookmarkIdByTabId = (session.bookmarkIdByTabId as Record<number, string>) || {};
      } catch {
        bookmarkIdByTabId = {};
      }
    }

    const candidates = tabs.filter((t) => {
      if (typeof t.id !== 'number') return false;
      if (t.id === activeTabId || t.id === currentActiveTab?.id || t.active) {
        return false;
      }
      if (t.pinned || bookmarkIdByTabId?.[t.id]) {
        return false;
      }
      if (redirectAnchorTabId !== null && t.id > redirectAnchorTabId) {
        return false;
      }
      return isArcticCommandTab(t);
    });

    if (candidates.length === 0) return [];

    // Always keep at least 1 tab open in the window
    const maxToClose = Math.max(0, tabs.length - 1);
    const tabIdsToClose = candidates
      .slice(0, maxToClose)
      .map((t) => t.id as number);

    if (tabIdsToClose.length > 0) {
      await Promise.allSettled(
        tabIdsToClose.map((id) =>
          Promise.resolve(chrome.tabs.remove(id)).catch(() => {})
        )
      );
    }

    return tabIdsToClose;
  } catch {
    return [];
  }
}

function areBindingsEqual(
  a: Record<string, TabBinding> | undefined,
  b: Record<string, TabBinding> | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    const x = a[k];
    const y = b[k];
    if (
      !y ||
      x.tabId !== y.tabId ||
      x.windowId !== y.windowId ||
      x.originalUrl !== y.originalUrl ||
      x.currentUrl !== y.currentUrl ||
      x.currentTitle !== y.currentTitle ||
      x.isNavigatedAway !== y.isNavigatedAway
    ) {
      return false;
    }
  }
  return true;
}

function areNumberStringMapsEqual(
  a: Record<number, string> | undefined,
  b: Record<number, string> | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    const num = Number(k);
    if (a[num] !== b[num]) return false;
  }
  return true;
}

export interface UseTabBindingsOptions {
  enableBootstrap?: boolean;
}

export function useTabBindings(
  activeSpaceId: string = 'home',
  hookOptions?: UseTabBindingsOptions
) {
  const enableBootstrap = hookOptions?.enableBootstrap === true;
  const initialBootstrap = enableBootstrap ? readSidebarBootstrap() : null;
  const hasWarmTabsBootstrap = Boolean(
    initialBootstrap &&
      Array.isArray(initialBootstrap.windowTabs) &&
      initialBootstrap.windowTabs.length > 0
  );
  const isBootstrapBindingsOnlyRef = useRef<boolean>(hasWarmTabsBootstrap);
  const isBootstrapTabSpacesOnlyRef = useRef<boolean>(hasWarmTabsBootstrap);
  const isBootstrapActiveTabOnlyRef = useRef<boolean>(hasWarmTabsBootstrap);
  const hasCompletedLiveInitRef = useRef<boolean>(false);

  const [bindingsByBookmarkId, setBindingsByBookmarkId] = useState<Record<string, TabBinding>>(
    () => (hasWarmTabsBootstrap && initialBootstrap?.bindingsByBookmarkId ? initialBootstrap.bindingsByBookmarkId : {})
  );
  const [bookmarkIdByTabId, setBookmarkIdByTabId] = useState<Record<number, string>>(
    () => (hasWarmTabsBootstrap && initialBootstrap?.bookmarkIdByTabId ? initialBootstrap.bookmarkIdByTabId : {})
  );
  const bindingsByBookmarkIdRef = useRef<Record<string, TabBinding>>(bindingsByBookmarkId);
  bindingsByBookmarkIdRef.current = bindingsByBookmarkId;
  const bookmarkIdByTabIdRef = useRef<Record<number, string>>(bookmarkIdByTabId);
  bookmarkIdByTabIdRef.current = bookmarkIdByTabId;
  const unpinnedTabIdsRef = useRef<Set<number>>(new Set());
  const unpinnedBookmarkIdsRef = useRef<Set<string>>(new Set());
  const [activeTabId, setActiveTabIdState] = useState<number | null>(() =>
    hasWarmTabsBootstrap && typeof initialBootstrap?.activeTabId === 'number'
      ? initialBootstrap.activeTabId
      : null
  );
  const activeTabIdRef = useRef<number | null>(activeTabId);
  activeTabIdRef.current = activeTabId;
  const [suppressActiveTabAutoScroll, setSuppressActiveTabAutoScroll] = useState<boolean>(false);
  const closingActiveTabSuppressUntilRef = useRef<number>(0);
  const suppressedCloseTargetTabIdRef = useRef<number | null>(null);
  const [windowTabs, setWindowTabs] = useState<chrome.tabs.Tab[]>(() =>
    hasWarmTabsBootstrap && initialBootstrap?.windowTabs ? initialBootstrap.windowTabs : []
  );
  const windowTabsRef = useRef<chrome.tabs.Tab[]>(windowTabs);
  windowTabsRef.current = windowTabs;
  const [isInitialTabsLoaded, setIsInitialTabsLoaded] = useState<boolean>(() => hasWarmTabsBootstrap);
  const [tabSpaceByTabId, setTabSpaceByTabId] = useState<Record<number, string>>(() =>
    hasWarmTabsBootstrap && initialBootstrap?.tabSpaceByTabId ? initialBootstrap.tabSpaceByTabId : {}
  );
  const tabSpaceByTabIdRef = useRef<Record<number, string>>(tabSpaceByTabId);
  tabSpaceByTabIdRef.current = tabSpaceByTabId;
  const [customTabTitles, setCustomTabTitles] = useState<Record<number, string>>(() =>
    hasWarmTabsBootstrap && initialBootstrap?.customTabTitles ? initialBootstrap.customTabTitles : {}
  );
  const customTabTitlesRef = useRef<Record<number, string>>(customTabTitles);
  customTabTitlesRef.current = customTabTitles;
  const [autoArchiveInterval, setAutoArchiveIntervalState] = useState<'never' | '12h' | '24h' | '7d'>('24h');
  const currentWindowIdRef = useRef<number | null>(null);
  const currentActiveSpaceIdRef = useRef<string>(activeSpaceId);
  currentActiveSpaceIdRef.current = activeSpaceId;
  const latestBookmarkNodesRef = useRef<chrome.bookmarks.BookmarkTreeNode[]>([]);
  const hasReconciledBookmarksRef = useRef<boolean>(false);
  const reconcileLockRef = useRef<Promise<void>>(Promise.resolve());
  const reconcileQueuedRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const creatingManualTabCountRef = useRef<number>(0);
  const tabsAwaitingRestoreUrlRef = useRef<Set<number>>(new Set());
  const closingTabIdsRef = useRef<Set<number>>(new Set());
  const checkedUntitledDocBookmarksRef = useRef<Set<string>>(new Set());
  const faviconRevByTabIdRef = useRef<Record<number, number>>({});
  const tabOpenedAtRef = useRef<Record<number, number>>({});
  const tabLastActivatedAtRef = useRef<Record<number, number>>({});
  const lastActivationSeqRef = useRef<number>(0);
  const lastRecordedActiveTabIdRef = useRef<number | null>(null);
  const recentTabResetRef = useRef<Map<number, { url: string; at: number }>>(new Map());
  const pendingSelfBindingSnapshotsRef = useRef<
    Array<{
      hasBindings: boolean;
      bindings?: Record<string, TabBinding>;
      hasByTab: boolean;
      byTab?: Record<number, string>;
    }>
  >([]);
  const pendingRowClicksByBookmarkIdRef = useRef<Map<string, Promise<void>>>(new Map());
  const refreshTabsSeqRef = useRef<number>(0);
  const [fileAccessNoticeVisible, setFileAccessNoticeVisible] = useState<boolean>(false);

  const setActiveTabId = useCallback(
    (
      next: number | null | ((prev: number | null) => number | null),
      options?: { explicitUserSwitch?: boolean }
    ) => {
      const prev = activeTabIdRef.current;
      const resolved = typeof next === 'function' ? next(prev) : next;
      if (options?.explicitUserSwitch) {
        closingActiveTabSuppressUntilRef.current = 0;
        suppressedCloseTargetTabIdRef.current = null;
        setSuppressActiveTabAutoScroll(false);
      } else if (resolved !== prev) {
        const now = Date.now();
        const withinCloseWindow =
          now < closingActiveTabSuppressUntilRef.current ||
          closingTabIdsRef.current.size > 0;
        if (withinCloseWindow) {
          suppressedCloseTargetTabIdRef.current = resolved;
          if (closingTabIdsRef.current.size === 0) {
            closingActiveTabSuppressUntilRef.current = 0;
          }
          setSuppressActiveTabAutoScroll(true);
        } else if (resolved !== suppressedCloseTargetTabIdRef.current) {
          suppressedCloseTargetTabIdRef.current = null;
          setSuppressActiveTabAutoScroll(false);
        }
      }
      isBootstrapActiveTabOnlyRef.current = false;
      activeTabIdRef.current = resolved;
      setActiveTabIdState(resolved);
    },
    []
  );

  const commitWindowTabs = useCallback(
    (nextOrUpdater: chrome.tabs.Tab[] | ((prev: chrome.tabs.Tab[]) => chrome.tabs.Tab[])) => {
      if (typeof nextOrUpdater === 'function') {
        setWindowTabs((prev) => {
          const next = nextOrUpdater(prev);
          windowTabsRef.current = next;
          return next;
        });
      } else {
        windowTabsRef.current = nextOrUpdater;
        setWindowTabs(nextOrUpdater);
      }
    },
    []
  );

  const commitTabSpaces = useCallback(
    (
      updater: (prev: Record<number, string>) => Record<number, string>,
      persist = true
    ) => {
      const prev = tabSpaceByTabIdRef.current;
      const next = updater(prev);
      if (next === prev || areNumberStringMapsEqual(prev, next)) return;
      isBootstrapTabSpacesOnlyRef.current = false;
      tabSpaceByTabIdRef.current = next;
      setTabSpaceByTabId(next);
      if (persist && chrome?.storage?.local?.set) {
        void Promise.resolve(chrome.storage.local.set({ tabSpaceByTabId: next })).catch(() => {});
      }
    },
    []
  );

  const writeSessionBindingsPayload = useCallback(
    async (payload: {
      bindingsByBookmarkId?: Record<string, TabBinding>;
      bookmarkIdByTabId?: Record<number, string>;
    }) => {
      if (!chrome?.storage?.session?.set) return;
      const hasBindings = payload.bindingsByBookmarkId !== undefined;
      const hasByTab = payload.bookmarkIdByTabId !== undefined;
      if (!hasBindings && !hasByTab) return;
      isBootstrapBindingsOnlyRef.current = false;

      const entry = {
        hasBindings,
        bindings: payload.bindingsByBookmarkId,
        hasByTab,
        byTab: payload.bookmarkIdByTabId
      };
      pendingSelfBindingSnapshotsRef.current.push(entry);
      if (pendingSelfBindingSnapshotsRef.current.length > 24) {
        pendingSelfBindingSnapshotsRef.current.shift();
      }

      try {
        await chrome.storage.session.set({
          ...(hasBindings ? { bindingsByBookmarkId: payload.bindingsByBookmarkId } : {}),
          ...(hasByTab ? { bookmarkIdByTabId: payload.bookmarkIdByTabId } : {})
        });
      } catch (err) {
        const idx = pendingSelfBindingSnapshotsRef.current.indexOf(entry);
        if (idx !== -1) {
          pendingSelfBindingSnapshotsRef.current.splice(idx, 1);
        }
        throw err;
      }
    },
    []
  );

  const recordTabActivation = useCallback((tabId: number) => {
    if (
      lastRecordedActiveTabIdRef.current === tabId &&
      tabLastActivatedAtRef.current[tabId] !== undefined
    ) {
      return;
    }
    lastRecordedActiveTabIdRef.current = tabId;
    const now = Date.now();
    const stamped = now > lastActivationSeqRef.current ? now : lastActivationSeqRef.current + 1;
    lastActivationSeqRef.current = stamped;
    tabLastActivatedAtRef.current[tabId] = stamped;
    if (chrome?.storage?.session?.set) {
      void Promise.resolve(
        chrome.storage.session.set({
          tabLastActivatedAt: { ...tabLastActivatedAtRef.current }
        })
      ).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (typeof activeTabId === 'number' && !isBootstrapActiveTabOnlyRef.current) {
      recordTabActivation(activeTabId);
    }
  }, [activeTabId, recordTabActivation]);

  const markRecentTabReset = useCallback((tabId: number, url: string) => {
    const now = Date.now();
    recentTabResetRef.current.set(tabId, { url, at: now });
    if (recentTabResetRef.current.size > 32) {
      for (const [id, entry] of recentTabResetRef.current.entries()) {
        if (now - entry.at > TAB_RESET_DEDUPE_WINDOW_MS * 2) {
          recentTabResetRef.current.delete(id);
        }
      }
    }
  }, []);

  const hasRecentTabReset = useCallback((tabId: number, url: string): boolean => {
    const entry = recentTabResetRef.current.get(tabId);
    if (!entry) return false;
    if (Date.now() - entry.at > TAB_RESET_DEDUPE_WINDOW_MS) {
      recentTabResetRef.current.delete(tabId);
      return false;
    }
    return entry.url === url;
  }, []);

  const dismissFileAccessNotice = useCallback(() => {
    setFileAccessNoticeVisible(false);
  }, []);

  const checkAndNotifyFileAccessNeeded = useCallback(async (err?: unknown): Promise<boolean> => {
    const msg = err instanceof Error ? err.message : String(err || '');
    const looksLikeFileAccessError =
      /file url|local file|not allowed to load local resource|cannot access/i.test(msg);

    let isAllowed: boolean | null = null;
    if (
      typeof chrome !== 'undefined' &&
      typeof chrome.extension?.isAllowedFileSchemeAccess === 'function'
    ) {
      try {
        isAllowed = await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (val: boolean) => {
            if (!settled) {
              settled = true;
              resolve(Boolean(val));
            }
          };
          const maybePromise = chrome.extension.isAllowedFileSchemeAccess(
            finish
          ) as unknown as Promise<boolean> | undefined;
          if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(finish, () => finish(false));
          }
        });
      } catch {
        isAllowed = null;
      }
    }

    if (isAllowed === false || looksLikeFileAccessError) {
      setFileAccessNoticeVisible(true);
      return true;
    }
    return false;
  }, []);

  /**
   * Synchronously prune closed tab ID(s) from windowTabs and invalidate any in-flight
   * refreshWindowTabs() query so a closing bound tab never transiently leaks into unpinnedTabs.
   */
  const pruneClosedTabsFromWindow = useCallback((tabIds: number[]) => {
    if (tabIds.length === 0) return;
    const removedSet = new Set(tabIds);
    refreshTabsSeqRef.current += 1;
    setWindowTabs((prev) => {
      if (!prev.some((t) => typeof t.id === 'number' && removedSet.has(t.id))) {
        return prev;
      }
      const next = prev.filter((t) => typeof t.id !== 'number' || !removedSet.has(t.id));
      windowTabsRef.current = next;
      return next;
    });
  }, []);

  /**
   * Refresh all tabs in the current window
   */
  const refreshWindowTabs = useCallback(async () => {
    const reqSeq = ++refreshTabsSeqRef.current;
    try {
      const currentWin = await chrome.windows.getCurrent();
      if (reqSeq !== refreshTabsSeqRef.current || !isMountedRef.current) return;
      if (currentWin.id) {
        currentWindowIdRef.current = currentWin.id;
        const rawTabs = await chrome.tabs.query({ windowId: currentWin.id });
        if (reqSeq !== refreshTabsSeqRef.current || !isMountedRef.current) return;
        const tabs =
          closingTabIdsRef.current.size > 0
            ? rawTabs.filter((t) => typeof t.id !== 'number' || !closingTabIdsRef.current.has(t.id))
            : rawTabs;
        const tabsWithCustom: TabWithFaviconMeta[] = tabs.map((t) => {
          if (typeof t.id !== 'number') return t;
          const customTitle = customTabTitlesRef.current[t.id];
          const favRev = faviconRevByTabIdRef.current[t.id];
          if (customTitle || favRev) {
            return {
              ...t,
              ...(customTitle ? { title: customTitle } : {}),
              ...(favRev ? { _faviconRev: favRev } : {})
            };
          }
          return t;
        });
        windowTabsRef.current = tabsWithCustom;
        setWindowTabs(tabsWithCustom);

        const active = tabs.find((t) => t.active);
        if (active?.id) {
          setActiveTabId(active.id);
        } else if (isBootstrapActiveTabOnlyRef.current) {
          setActiveTabId(null);
        }
      }
    } catch (err) {
      console.warn('[Arctic] Could not query window tabs:', err);
    }
  }, []);

  const syncUnpinnedTabIdsSession = useCallback(async () => {
    if (!chrome?.storage?.session?.set) return;
    try {
      await chrome.storage.session.set({
        unpinnedTabIds: Array.from(unpinnedTabIdsRef.current)
      });
    } catch {
      // ignore
    }
  }, []);

  /**
   * Read current session state and local settings
   */
  const loadSessionState = useCallback(async () => {
    try {
      const [sessionData, localData] = await Promise.all([
        chrome.storage.session.get([
          'bindingsByBookmarkId',
          'bookmarkIdByTabId',
          'customTabTitles',
          'unpinnedTabIds',
          'tabLastActivatedAt'
        ]),
        chrome.storage.local.get(['autoArchiveInterval', 'tabOpenedAt', 'tabSpaceByTabId'])
      ]);

      if (sessionData.customTabTitles) {
        const storedCustomTitles = sessionData.customTabTitles as Record<number, string>;
        customTabTitlesRef.current = storedCustomTitles;
        setCustomTabTitles(storedCustomTitles);
      }

      const bindings: Record<string, TabBinding> =
        (sessionData.bindingsByBookmarkId as Record<string, TabBinding>) || {};
      const byTab: Record<number, string> =
        (sessionData.bookmarkIdByTabId as Record<number, string>) || {};

      if (localData.autoArchiveInterval) {
        setAutoArchiveIntervalState(localData.autoArchiveInterval as 'never' | '12h' | '24h' | '7d');
      }

      // Verify open tabs to prune any dead bindings while preserving any bindings reconciled in parallel
      const allTabs = await chrome.tabs.query({});
      const openTabIdSet = new Set(
        allTabs.map((t) => t.id).filter((id): id is number => typeof id === 'number')
      );

      if (Array.isArray(sessionData.unpinnedTabIds)) {
        for (const rawId of sessionData.unpinnedTabIds) {
          if (typeof rawId === 'number' && openTabIdSet.has(rawId)) {
            unpinnedTabIdsRef.current.add(rawId);
          }
        }
      }
      let unpinnedPruned = false;
      for (const uid of Array.from(unpinnedTabIdsRef.current)) {
        if (!openTabIdSet.has(uid)) {
          unpinnedTabIdsRef.current.delete(uid);
          unpinnedPruned = true;
        }
      }
      if (unpinnedPruned) {
        void syncUnpinnedTabIdsSession();
      }

      // Hydrate & prune per-tab last-activated timestamps from session storage
      const storedActivated =
        (sessionData.tabLastActivatedAt as Record<string, number> | undefined) || {};
      const mergedActivated: Record<number, number> = {};
      let activatedDirty = false;
      for (const [tIdStr, ts] of Object.entries(storedActivated)) {
        const tId = Number(tIdStr);
        if (openTabIdSet.has(tId) && typeof ts === 'number' && Number.isFinite(ts)) {
          mergedActivated[tId] = ts;
        } else {
          activatedDirty = true;
        }
      }
      for (const [tIdStr, ts] of Object.entries(tabLastActivatedAtRef.current)) {
        const tId = Number(tIdStr);
        if (openTabIdSet.has(tId) && typeof ts === 'number' && Number.isFinite(ts)) {
          mergedActivated[tId] = Math.max(mergedActivated[tId] || 0, ts);
        } else {
          activatedDirty = true;
        }
      }
      let maxActivatedTs = lastActivationSeqRef.current;
      for (const ts of Object.values(mergedActivated)) {
        if (ts > maxActivatedTs) maxActivatedTs = ts;
      }
      lastActivationSeqRef.current = maxActivatedTs;
      tabLastActivatedAtRef.current = mergedActivated;
      if (activatedDirty && chrome?.storage?.session?.set) {
        void Promise.resolve(
          chrome.storage.session.set({ tabLastActivatedAt: { ...mergedActivated } })
        ).catch(() => {});
      }

      // Re-merge with latest in-memory refs only when a live mutation occurred in this session
      // (never overlay stale pre-mount bootstrap bindings onto authoritative storage.session)
      const useSessionDirectly = isBootstrapBindingsOnlyRef.current;
      isBootstrapBindingsOnlyRef.current = false;
      const mergedBindings: Record<string, TabBinding> = useSessionDirectly
        ? { ...bindings }
        : {
            ...bindings,
            ...bindingsByBookmarkIdRef.current
          };
      const mergedByTab: Record<number, string> = useSessionDirectly
        ? { ...byTab }
        : {
            ...byTab,
            ...bookmarkIdByTabIdRef.current
          };

      let dirty = false;
      const cleanBindings: Record<string, TabBinding> = {};
      const cleanByTab: Record<number, string> = {};

      for (const [bId, binding] of Object.entries(mergedBindings)) {
        if (
          binding &&
          typeof binding.tabId === 'number' &&
          openTabIdSet.has(binding.tabId) &&
          !closingTabIdsRef.current.has(binding.tabId) &&
          !unpinnedBookmarkIdsRef.current.has(bId) &&
          !unpinnedTabIdsRef.current.has(binding.tabId) &&
          cleanByTab[binding.tabId] === undefined
        ) {
          cleanBindings[bId] = binding;
          cleanByTab[binding.tabId] = bId;
        } else {
          dirty = true;
        }
      }

      if (
        !dirty &&
        Object.keys(mergedByTab).some(
          (tIdStr) => mergedByTab[Number(tIdStr)] !== cleanByTab[Number(tIdStr)]
        )
      ) {
        dirty = true;
      }

      bindingsByBookmarkIdRef.current = cleanBindings;
      bookmarkIdByTabIdRef.current = cleanByTab;
      setBindingsByBookmarkId(cleanBindings);
      setBookmarkIdByTabId(cleanByTab);

      if (dirty) {
        await writeSessionBindingsPayload({
          bindingsByBookmarkId: cleanBindings,
          bookmarkIdByTabId: cleanByTab
        });
      }

      // Prune dead tab spaces while preserving concurrent in-memory assignments
      const useLocalTabSpacesDirectly = isBootstrapTabSpacesOnlyRef.current;
      isBootstrapTabSpacesOnlyRef.current = false;
      const existingSpaces: Record<number, string> = useLocalTabSpacesDirectly
        ? { ...((localData.tabSpaceByTabId as Record<number, string>) || {}) }
        : {
            ...((localData.tabSpaceByTabId as Record<number, string>) || {}),
            ...tabSpaceByTabIdRef.current
          };
      const liveInWindowSet = new Set(
        windowTabsRef.current
          .map((t) => t.id)
          .filter((id): id is number => typeof id === 'number')
      );
      let spacesUpdated = false;
      const cleanSpaces: Record<number, string> = {};
      for (const [tIdStr, spId] of Object.entries(existingSpaces)) {
        const tId = Number(tIdStr);
        if (
          (openTabIdSet.has(tId) || liveInWindowSet.has(tId)) &&
          !closingTabIdsRef.current.has(tId)
        ) {
          cleanSpaces[tId] = spId;
        } else {
          spacesUpdated = true;
        }
      }
      tabSpaceByTabIdRef.current = cleanSpaces;
      setTabSpaceByTabId(cleanSpaces);
      if (spacesUpdated) {
        await chrome.storage.local.set({ tabSpaceByTabId: cleanSpaces });
      }

      // Track tab creation timestamps for auto-archive
      const now = Date.now();
      const existingTimestamps: Record<number, number> = {
        ...((localData.tabOpenedAt as Record<number, number>) || {}),
        ...tabOpenedAtRef.current
      };
      let timestampsUpdated = false;

      for (const tab of allTabs) {
        if (typeof tab.id === 'number' && !existingTimestamps[tab.id]) {
          existingTimestamps[tab.id] = now;
          timestampsUpdated = true;
        }
      }

      // Remove timestamps of closed tabs
      for (const tIdStr of Object.keys(existingTimestamps)) {
        const tId = Number(tIdStr);
        if (!openTabIdSet.has(tId)) {
          delete existingTimestamps[tId];
          timestampsUpdated = true;
        }
      }

      tabOpenedAtRef.current = existingTimestamps;
      if (timestampsUpdated) {
        await chrome.storage.local.set({ tabOpenedAt: existingTimestamps });
      }

      // Perform auto-archive check ONLY after bookmark reconciliation has run so pinned tabs are never closed prematurely
      const intervalSetting = localData.autoArchiveInterval || '24h';
      if (intervalSetting !== 'never' && hasReconciledBookmarksRef.current) {
        const thresholdMs =
          intervalSetting === '12h'
            ? 12 * 60 * 60 * 1000
            : intervalSetting === '24h'
            ? 24 * 60 * 60 * 1000
            : 7 * 24 * 60 * 60 * 1000;

        // Track total tabs per window so auto-archive never closes the last tab in any window
        const remainingTabsByWin = new Map<number, number>();
        for (const tab of allTabs) {
          const wId = typeof tab.windowId === 'number' ? tab.windowId : -1;
          remainingTabsByWin.set(wId, (remainingTabsByWin.get(wId) || 0) + 1);
        }

        const tabsToClose: number[] = [];

        for (const tab of allTabs) {
          if (
            typeof tab.id === 'number' &&
            !cleanByTab[tab.id] &&
            !tab.active &&
            !tab.pinned &&
            !tab.audible &&
            !isArcticCommandTab(tab)
          ) {
            const wId = typeof tab.windowId === 'number' ? tab.windowId : -1;
            const remainingInWin = remainingTabsByWin.get(wId) || 1;
            if (remainingInWin <= 1) continue;

            const openedAt = existingTimestamps[tab.id];
            if (openedAt && now - openedAt > thresholdMs) {
              tabsToClose.push(tab.id);
              remainingTabsByWin.set(wId, remainingInWin - 1);
            }
          }
        }

        if (tabsToClose.length > 0) {
          try {
            await chrome.tabs.remove(tabsToClose);
          } catch {
            await Promise.allSettled(
              tabsToClose.map((id) => Promise.resolve(chrome.tabs.remove(id)).catch(() => {}))
            );
          }
        }
      }
    } catch (err) {
      console.warn('[Arctic] Failed to read session/local storage:', err);
    }
  }, [setActiveTabId, syncUnpinnedTabIdsSession, writeSessionBindingsPayload]);

  /**
   * Helper to write state to chrome.storage.session and persist last-known bindings locally
   */
  const persistSession = useCallback(
    async (
      newBindings: Record<string, TabBinding>,
      newByTab: Record<number, string>
    ) => {
      bindingsByBookmarkIdRef.current = newBindings;
      bookmarkIdByTabIdRef.current = newByTab;
      setBindingsByBookmarkId(newBindings);
      setBookmarkIdByTabId(newByTab);
      try {
        await writeSessionBindingsPayload({
          bindingsByBookmarkId: newBindings,
          bookmarkIdByTabId: newByTab
        });
        await upsertPersistedBindings(newBindings);
      } catch (err) {
        console.error('[Arctic] Error persisting session state:', err);
      }
    },
    [writeSessionBindingsPayload]
  );

  /**
   * Migrate all state/bindings when Chrome replaces a sleeping/discarded/prerendered tab ID
   */
  const migrateReplacedTabId = useCallback(
    (addedTabId: number, removedTabId: number) => {
      if (addedTabId === removedTabId) return;

      if (unpinnedTabIdsRef.current.has(removedTabId)) {
        unpinnedTabIdsRef.current.delete(removedTabId);
        unpinnedTabIdsRef.current.add(addedTabId);
        void syncUnpinnedTabIdsSession();
      }

      if (tabsAwaitingRestoreUrlRef.current.has(removedTabId)) {
        tabsAwaitingRestoreUrlRef.current.delete(removedTabId);
        tabsAwaitingRestoreUrlRef.current.add(addedTabId);
      }

      if (faviconRevByTabIdRef.current[removedTabId] !== undefined) {
        faviconRevByTabIdRef.current[addedTabId] = faviconRevByTabIdRef.current[removedTabId];
        delete faviconRevByTabIdRef.current[removedTabId];
      }

      if (tabOpenedAtRef.current[removedTabId] !== undefined) {
        tabOpenedAtRef.current[addedTabId] = tabOpenedAtRef.current[removedTabId];
        delete tabOpenedAtRef.current[removedTabId];
        chrome.storage.local.set({ tabOpenedAt: { ...tabOpenedAtRef.current } });
      }

      if (tabLastActivatedAtRef.current[removedTabId] !== undefined) {
        tabLastActivatedAtRef.current[addedTabId] = tabLastActivatedAtRef.current[removedTabId];
        delete tabLastActivatedAtRef.current[removedTabId];
        if (lastRecordedActiveTabIdRef.current === removedTabId) {
          lastRecordedActiveTabIdRef.current = addedTabId;
        }
        if (chrome?.storage?.session?.set) {
          void Promise.resolve(
            chrome.storage.session.set({
              tabLastActivatedAt: { ...tabLastActivatedAtRef.current }
            })
          ).catch(() => {});
        }
      }

      setActiveTabId((prev) => (prev === removedTabId ? addedTabId : prev));

      commitTabSpaces((prev) => {
        if (!prev[removedTabId]) return prev;
        const next = { ...prev, [addedTabId]: prev[removedTabId] };
        delete next[removedTabId];
        return next;
      });

      setCustomTabTitles((prev) => {
        if (!prev[removedTabId]) return prev;
        const next = { ...prev, [addedTabId]: prev[removedTabId] };
        delete next[removedTabId];
        customTabTitlesRef.current = next;
        chrome.storage.session.set({ customTabTitles: next });
        return next;
      });

      const bookmarkId = bookmarkIdByTabIdRef.current[removedTabId];
      if (bookmarkId) {
        const nextByTab = { ...bookmarkIdByTabIdRef.current };
        delete nextByTab[removedTabId];
        nextByTab[addedTabId] = bookmarkId;

        const nextBindings = { ...bindingsByBookmarkIdRef.current };
        if (nextBindings[bookmarkId]) {
          nextBindings[bookmarkId] = {
            ...nextBindings[bookmarkId],
            tabId: addedTabId
          };
        }

        bookmarkIdByTabIdRef.current = nextByTab;
        bindingsByBookmarkIdRef.current = nextBindings;
        setBookmarkIdByTabId(nextByTab);
        setBindingsByBookmarkId(nextBindings);
        void writeSessionBindingsPayload({
          bindingsByBookmarkId: nextBindings,
          bookmarkIdByTabId: nextByTab
        }).catch(() => {});
      }
    },
    [commitTabSpaces, setActiveTabId, syncUnpinnedTabIdsSession, writeSessionBindingsPayload]
  );

  /**
   * Reconciles open/sleeping browser tabs with saved bookmarks across all Spaces on startup/reload.
   * Handles exact URL matches, deterministic canonical redirects, sleeping/pendingUrl tabs,
   * and persisted navigated-away bindings across browser restarts & extension updates.
   */
  const reconcileTabsWithBookmarks = useCallback(
    async (bookmarkNodes: chrome.bookmarks.BookmarkTreeNode[]) => {
      latestBookmarkNodesRef.current = bookmarkNodes;

      const runReconcile = async () => {
        try {
          if (currentWindowIdRef.current === null && chrome.windows?.getCurrent) {
            try {
              const win = await chrome.windows.getCurrent();
              if (typeof win?.id === 'number') {
                currentWindowIdRef.current = win.id;
              }
            } catch {
              // ignore
            }
          }

          const [rawAllOpenTabs, session, persistedBindings] = await Promise.all([
            chrome.tabs.query({}),
            chrome.storage.session.get([
              'bindingsByBookmarkId',
              'bookmarkIdByTabId',
              'unpinnedTabIds'
            ]),
            getPersistedBindings()
          ]);
          const allOpenTabs =
            closingTabIdsRef.current.size > 0
              ? rawAllOpenTabs.filter(
                  (t) => typeof t.id !== 'number' || !closingTabIdsRef.current.has(t.id)
                )
              : rawAllOpenTabs;

          if (Array.isArray(session.unpinnedTabIds)) {
            const liveTabIds = new Set(
              allOpenTabs
                .map((t) => t.id)
                .filter((id): id is number => typeof id === 'number')
            );
            for (const rawId of session.unpinnedTabIds) {
              if (typeof rawId === 'number' && liveTabIds.has(rawId)) {
                unpinnedTabIdsRef.current.add(rawId);
              }
            }
          }

          // Track any session-restoring tabs that do not have their URL populated yet
          for (const tab of allOpenTabs) {
            if (
              typeof tab.id === 'number' &&
              !bookmarkIdByTabIdRef.current[tab.id] &&
              !unpinnedTabIdsRef.current.has(tab.id) &&
              tab.openerTabId === undefined &&
              !isArcticCommandTab(tab)
            ) {
              const effUrl = getEffectiveTabUrl(tab);
              if (!effUrl || effUrl.toLowerCase() === 'about:blank') {
                tabsAwaitingRestoreUrlRef.current.add(tab.id);
              }
            }
          }

          const sessionBindings =
            (session.bindingsByBookmarkId as Record<string, TabBinding>) || {};
          const sessionByTab =
            (session.bookmarkIdByTabId as Record<number, string>) || {};

          const currentBindings: Record<string, TabBinding> = isBootstrapBindingsOnlyRef.current
            ? { ...sessionBindings }
            : {
                ...sessionBindings,
                ...bindingsByBookmarkIdRef.current
              };
          const currentByTab: Record<number, string> = isBootstrapBindingsOnlyRef.current
            ? { ...sessionByTab }
            : {
                ...sessionByTab,
                ...bookmarkIdByTabIdRef.current
              };

          const result = reconcileTabsAndBookmarksState({
            bookmarkNodes,
            allOpenTabs,
            preferredWindowId: currentWindowIdRef.current,
            currentBindings,
            currentByTab,
            persistedBindings,
            excludedTabIds: unpinnedTabIdsRef.current,
            excludedBookmarkIds: unpinnedBookmarkIdsRef.current
          });

          hasReconciledBookmarksRef.current = true;

          // Clear restore-tracking for any tab now bound
          for (const tIdStr of Object.keys(result.bookmarkIdByTabId)) {
            tabsAwaitingRestoreUrlRef.current.delete(Number(tIdStr));
          }

          if (result.changed && isMountedRef.current) {
            await persistSession(result.bindingsByBookmarkId, result.bookmarkIdByTabId);
            await refreshWindowTabs();
          }
        } catch (err) {
          console.warn('[Arctic] Could not reconcile tabs with bookmarks:', err);
        }
      };

      const next = reconcileLockRef.current.then(runReconcile, runReconcile);
      reconcileLockRef.current = next.then(
        () => undefined,
        () => undefined
      );

      await next;
    },
    [persistSession, refreshWindowTabs]
  );

  const scheduleReconcile = useCallback(() => {
    if (reconcileQueuedRef.current || latestBookmarkNodesRef.current.length === 0) {
      return;
    }
    reconcileQueuedRef.current = true;
    Promise.resolve().then(() => {
      reconcileQueuedRef.current = false;
      if (isMountedRef.current && latestBookmarkNodesRef.current.length > 0) {
        void reconcileTabsWithBookmarks(latestBookmarkNodesRef.current);
      }
    });
  }, [reconcileTabsWithBookmarks]);

  // Initialize and register event listeners
  useEffect(() => {
    isMountedRef.current = true;
    Promise.all([refreshWindowTabs(), loadSessionState()]).finally(() => {
      hasCompletedLiveInitRef.current = true;
      if (isMountedRef.current) {
        setIsInitialTabsLoaded(true);
      }
    });

    // Listen to tab activation
    const handleActivated: Parameters<typeof chrome.tabs.onActivated.addListener>[0] = (activeInfo) => {
      chrome.windows.getCurrent(async (currentWin) => {
        if (currentWin.id === activeInfo.windowId) {
          recordTabActivation(activeInfo.tabId);
          setActiveTabId(activeInfo.tabId);
          currentWindowIdRef.current = activeInfo.windowId;
          await closeInactiveArcticCommandTabs(
            activeInfo.windowId,
            activeInfo.tabId,
            bookmarkIdByTabIdRef.current
          );
          await refreshWindowTabs();
        }
      });
    };

    // Listen to tab creation (e.g. Ctrl+T, link clicked, or browser session restore)
    const handleCreated = (tab: chrome.tabs.Tab) => {
      if (
        typeof tab.id === 'number' &&
        creatingManualTabCountRef.current === 0 &&
        !bookmarkIdByTabIdRef.current[tab.id] &&
        !unpinnedTabIdsRef.current.has(tab.id) &&
        tab.openerTabId === undefined &&
        !isArcticCommandTab(tab)
      ) {
        const effUrl = getEffectiveTabUrl(tab);
        if (!effUrl || effUrl.toLowerCase() === 'about:blank') {
          tabsAwaitingRestoreUrlRef.current.add(tab.id);
        } else if (latestBookmarkNodesRef.current.length > 0) {
          scheduleReconcile();
        }
      }

      chrome.windows.getCurrent(async (currentWin) => {
        if (currentWin.id === tab.windowId) {
          if (typeof tab.id === 'number') {
            const currentSpace = currentActiveSpaceIdRef.current || 'home';
            commitTabSpaces((prev) => {
              if (prev[tab.id!]) return prev;
              return { ...prev, [tab.id!]: currentSpace };
            });
            // Record timestamp for new tab without racing concurrent tab creations
            tabOpenedAtRef.current[tab.id] = Date.now();
            chrome.storage.local.set({ tabOpenedAt: { ...tabOpenedAtRef.current } });
            if (tab.active && typeof tab.windowId === 'number') {
              await closeInactiveArcticCommandTabs(
                tab.windowId,
                tab.id,
                bookmarkIdByTabIdRef.current
              );
            }
          }
          await refreshWindowTabs();
        }
      });
    };

    // Listen to tab removal
    const handleRemoved = (tabId: number, removeInfo?: chrome.tabs.TabRemoveInfo) => {
      if (activeTabIdRef.current === tabId && !removeInfo?.isWindowClosing) {
        closingActiveTabSuppressUntilRef.current = Date.now() + 900;
      }
      closingTabIdsRef.current.delete(tabId);
      tabsAwaitingRestoreUrlRef.current.delete(tabId);
      recentTabResetRef.current.delete(tabId);
      clearKnownTabTerminalState(tabId);
      if (lastRecordedActiveTabIdRef.current === tabId) {
        lastRecordedActiveTabIdRef.current = null;
      }
      if (tabLastActivatedAtRef.current[tabId] !== undefined) {
        delete tabLastActivatedAtRef.current[tabId];
        if (!removeInfo?.isWindowClosing && chrome?.storage?.session?.set) {
          void Promise.resolve(
            chrome.storage.session.set({
              tabLastActivatedAt: { ...tabLastActivatedAtRef.current }
            })
          ).catch(() => {});
        }
      }
      if (unpinnedTabIdsRef.current.delete(tabId)) {
        void syncUnpinnedTabIdsSession();
      }
      delete faviconRevByTabIdRef.current[tabId];
      pruneClosedTabsFromWindow([tabId]);
      void refreshWindowTabs();

      if (!removeInfo?.isWindowClosing) {
        if (tabOpenedAtRef.current[tabId] !== undefined) {
          delete tabOpenedAtRef.current[tabId];
          chrome.storage.local.set({ tabOpenedAt: { ...tabOpenedAtRef.current } });
        }
        commitTabSpaces((prev) => {
          if (!prev[tabId]) return prev;
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
      }

      setCustomTabTitles((prev) => {
        if (!prev[tabId]) return prev;
        const next = { ...prev };
        delete next[tabId];
        customTabTitlesRef.current = next;
        chrome.storage.session.set({ customTabTitles: next });
        return next;
      });

      const knownBookmarkId = bookmarkIdByTabIdRef.current[tabId];
      if (knownBookmarkId && !removeInfo?.isWindowClosing) {
        void removePersistedBindings([knownBookmarkId]);
      }

      setBookmarkIdByTabId((prevByTab) => {
        const bookmarkId = prevByTab[tabId];
        if (!bookmarkId) return prevByTab;

        if (!removeInfo?.isWindowClosing && bookmarkId !== knownBookmarkId) {
          void removePersistedBindings([bookmarkId]);
        }

        const nextByTab = { ...prevByTab };
        delete nextByTab[tabId];
        bookmarkIdByTabIdRef.current = nextByTab;

        setBindingsByBookmarkId((prevBindings) => {
          const nextBindings = { ...prevBindings };
          delete nextBindings[bookmarkId];
          bindingsByBookmarkIdRef.current = nextBindings;
          void writeSessionBindingsPayload({
            bindingsByBookmarkId: nextBindings,
            bookmarkIdByTabId: nextByTab
          }).catch(() => {});
          return nextBindings;
        });

        return nextByTab;
      });
    };

    // Listen to tab updates (URL change, navigation away, favicon, title, muted, audible)
    const handleUpdated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (
      tabId,
      changeInfo,
      tab
    ) => {
      if (closingTabIdsRef.current.has(tabId)) return;
      const shouldBumpFaviconRev =
        changeInfo.favIconUrl !== undefined ||
        changeInfo.status === 'loading' ||
        changeInfo.status === 'complete' ||
        changeInfo.url !== undefined;
      if (shouldBumpFaviconRev) {
        faviconRevByTabIdRef.current[tabId] = (faviconRevByTabIdRef.current[tabId] || 0) + 1;
      }
      const nextFavRev = faviconRevByTabIdRef.current[tabId];

      const candidateFavIconUrl =
        changeInfo.favIconUrl !== undefined ? changeInfo.favIconUrl : tab.favIconUrl;
      if (
        candidateFavIconUrl &&
        (changeInfo.favIconUrl !== undefined || changeInfo.status === 'complete')
      ) {
        const boundBmId = bookmarkIdByTabIdRef.current[tabId];
        const boundOriginalUrl = boundBmId
          ? bindingsByBookmarkIdRef.current[boundBmId]?.originalUrl
          : undefined;
        void captureVerifiedTabFavicon(
          {
            ...tab,
            ...(changeInfo.url ? { url: changeInfo.url } : {}),
            favIconUrl: candidateFavIconUrl
          },
          boundOriginalUrl
        );
      }

      // Update in-place to avoid expensive query on every micro status event
      commitWindowTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tabId) return t;
          const resolvedFavIconUrl =
            changeInfo.favIconUrl !== undefined
              ? changeInfo.favIconUrl
              : 'favIconUrl' in tab
              ? tab.favIconUrl
              : changeInfo.status === 'complete' || Boolean(changeInfo.url)
              ? undefined
              : t.favIconUrl;
          const merged: TabWithFaviconMeta = {
            ...t,
            ...tab,
            ...changeInfo,
            favIconUrl: resolvedFavIconUrl,
            pendingUrl: changeInfo.url ? undefined : tab.pendingUrl,
            ...(nextFavRev ? { _faviconRev: nextFavRev } : {})
          };
          const rawCandidateTitle = changeInfo.title || tab.title || t.title;
          const cleanTitle =
            !isArcticCommandTab(merged) && rawCandidateTitle === 'Arctic Command'
              ? changeInfo.url || tab.url || 'Loading...'
              : rawCandidateTitle;
          return {
            ...merged,
            title: customTabTitlesRef.current[tabId] || cleanTitle
          };
        })
      );

      // If a session-restored or sleeping tab just received its URL after initial load, reconcile it
      if (
        !bookmarkIdByTabIdRef.current[tabId] &&
        !unpinnedTabIdsRef.current.has(tabId) &&
        (tabsAwaitingRestoreUrlRef.current.has(tabId) || Boolean(tab.discarded))
      ) {
        const effectiveUnboundUrl = changeInfo.url || getEffectiveTabUrl(tab);
        if (
          effectiveUnboundUrl &&
          effectiveUnboundUrl.toLowerCase() !== 'about:blank' &&
          !isArcticCommandTab({ ...tab, ...(changeInfo.url ? { url: changeInfo.url } : {}) })
        ) {
          tabsAwaitingRestoreUrlRef.current.delete(tabId);
          scheduleReconcile();
        }
      }

      if (!changeInfo.url && changeInfo.status !== 'complete' && !changeInfo.title) {
        return;
      }

      setBookmarkIdByTabId((prevByTab) => {
        const bookmarkId = prevByTab[tabId];
        if (!bookmarkId) return prevByTab;

        setBindingsByBookmarkId((prevBindings) => {
          const existing = prevBindings[bookmarkId];
          if (!existing) return prevBindings;

          const currentUrl = changeInfo.url || getEffectiveTabUrl(tab) || existing.currentUrl;
          const currentTitle = changeInfo.title || tab.title || existing.currentTitle;
          let nextOriginalUrl = existing.originalUrl;
          let isNavAway = isUrlNavigatedAway(currentUrl, nextOriginalUrl);

          // If this was a .new document shortcut and it redirected to the created document, update bookmark URL
          const dotNewRedirect = resolveDotNewRedirect(
            existing.originalUrl,
            currentUrl,
            changeInfo.title || tab.title
          );
          if (dotNewRedirect) {
            nextOriginalUrl = dotNewRedirect.nextOriginalUrl;
            isNavAway = false;
            checkedUntitledDocBookmarksRef.current.delete(`${bookmarkId}:${dotNewRedirect.nextOriginalUrl}`);
            chrome.bookmarks
              .update(bookmarkId, {
                url: dotNewRedirect.nextOriginalUrl,
                ...(dotNewRedirect.bookmarkTitleUpdate
                  ? { title: dotNewRedirect.bookmarkTitleUpdate }
                  : {})
              })
              .catch(() => {});
          } else {
            const incomingTabTitle = changeInfo.title || tab.title;
            const untitledKey = `${bookmarkId}:${nextOriginalUrl}`;
            if (
              incomingTabTitle &&
              !checkedUntitledDocBookmarksRef.current.has(untitledKey) &&
              isAutoRenameableDocumentUrl(nextOriginalUrl) &&
              doesTabUrlMatchBookmark(currentUrl, nextOriginalUrl) &&
              !isUntitledOrPlaceholderDocumentTitle(incomingTabTitle)
            ) {
              const liveBookmarkNode = findNodeInTrees(latestBookmarkNodesRef.current, bookmarkId);
              if (liveBookmarkNode) {
                checkedUntitledDocBookmarksRef.current.add(untitledKey);
                const nextTitle = resolveUntitledDocumentTitleUpdate(
                  liveBookmarkNode.title,
                  nextOriginalUrl,
                  currentUrl,
                  incomingTabTitle
                );
                if (nextTitle) {
                  chrome.bookmarks.update(bookmarkId, { title: nextTitle }).catch(() => {});
                }
              } else if (chrome.bookmarks?.get) {
                checkedUntitledDocBookmarksRef.current.add(untitledKey);
                Promise.resolve(chrome.bookmarks.get(bookmarkId))
                  .then((nodes) => {
                    const bm = Array.isArray(nodes) ? nodes[0] : undefined;
                    if (!bm) return;
                    const nextTitle = resolveUntitledDocumentTitleUpdate(
                      bm.title,
                      nextOriginalUrl,
                      currentUrl,
                      incomingTabTitle
                    );
                    if (nextTitle) {
                      return chrome.bookmarks.update(bookmarkId, { title: nextTitle });
                    }
                  })
                  .catch(() => {});
              }
            }
          }

          if (
            nextOriginalUrl === existing.originalUrl &&
            currentUrl === existing.currentUrl &&
            currentTitle === existing.currentTitle &&
            isNavAway === existing.isNavigatedAway
          ) {
            return prevBindings;
          }

          const updatedBinding: TabBinding = {
            ...existing,
            originalUrl: nextOriginalUrl,
            currentUrl,
            currentTitle,
            isNavigatedAway: isNavAway
          };

          const nextBindings = {
            ...prevBindings,
            [bookmarkId]: updatedBinding
          };
          bindingsByBookmarkIdRef.current = nextBindings;

          void writeSessionBindingsPayload({
            bindingsByBookmarkId: nextBindings,
            bookmarkIdByTabId: prevByTab
          }).catch(() => {});
          void upsertPersistedBindings({ [bookmarkId]: updatedBinding });

          return nextBindings;
        });

        return prevByTab;
      });
    };

    // Listen to sleeping/discarded/prerendered tab ID replacements
    const handleReplaced = (addedTabId: number, removedTabId: number) => {
      migrateReplacedTabId(addedTabId, removedTabId);
      void refreshWindowTabs();
    };

    // Listen to tab moves or attaches
    const handleMoved = () => refreshWindowTabs();
    const handleAttached = () => refreshWindowTabs();
    const handleDetached = () => refreshWindowTabs();

    // Listen to session and local storage changes across contexts/windows
    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName === 'session') {
        const hasBindingsChange = Boolean(changes.bindingsByBookmarkId);
        const hasByTabChange = Boolean(changes.bookmarkIdByTabId);

        if (hasBindingsChange || hasByTabChange) {
          const incomingBindings = hasBindingsChange
            ? ((changes.bindingsByBookmarkId.newValue as Record<string, TabBinding>) || {})
            : undefined;
          const incomingByTab = hasByTabChange
            ? ((changes.bookmarkIdByTabId.newValue as Record<number, string>) || {})
            : undefined;

          // Ignore our own in-flight session.set echoes so older writes never roll back newer local state
          const pendingIdx = pendingSelfBindingSnapshotsRef.current.findIndex(
            (snap) =>
              snap.hasBindings === hasBindingsChange &&
              snap.hasByTab === hasByTabChange &&
              (!hasBindingsChange || areBindingsEqual(snap.bindings, incomingBindings)) &&
              (!hasByTabChange || areNumberStringMapsEqual(snap.byTab, incomingByTab))
          );

          if (pendingIdx !== -1) {
            pendingSelfBindingSnapshotsRef.current.splice(0, pendingIdx + 1);
          } else {
            if (incomingBindings) {
              const sanitizedBindings: Record<string, TabBinding> = {};
              for (const [bId, bVal] of Object.entries(incomingBindings)) {
                if (
                  bVal &&
                  typeof bVal.tabId === 'number' &&
                  !closingTabIdsRef.current.has(bVal.tabId) &&
                  !unpinnedTabIdsRef.current.has(bVal.tabId) &&
                  !unpinnedBookmarkIdsRef.current.has(bId)
                ) {
                  sanitizedBindings[bId] = bVal;
                }
              }
              if (!areBindingsEqual(bindingsByBookmarkIdRef.current, sanitizedBindings)) {
                bindingsByBookmarkIdRef.current = sanitizedBindings;
                setBindingsByBookmarkId(sanitizedBindings);
              }
            }
            if (incomingByTab) {
              const sanitizedByTab: Record<number, string> = {};
              for (const [tIdStr, bId] of Object.entries(incomingByTab)) {
                const tId = Number(tIdStr);
                if (
                  bId &&
                  !closingTabIdsRef.current.has(tId) &&
                  !unpinnedTabIdsRef.current.has(tId) &&
                  !unpinnedBookmarkIdsRef.current.has(bId)
                ) {
                  sanitizedByTab[tId] = bId;
                }
              }
              if (!areNumberStringMapsEqual(bookmarkIdByTabIdRef.current, sanitizedByTab)) {
                bookmarkIdByTabIdRef.current = sanitizedByTab;
                setBookmarkIdByTabId(sanitizedByTab);
              }
            }
          }
        }

        if (changes.unpinnedTabIds && Array.isArray(changes.unpinnedTabIds.newValue)) {
          unpinnedTabIdsRef.current = new Set(
            (changes.unpinnedTabIds.newValue as unknown[]).filter(
              (id): id is number => typeof id === 'number'
            )
          );
        }

        if (changes.customTabTitles) {
          const nextTitles =
            (changes.customTabTitles.newValue as Record<number, string>) || {};
          if (!areNumberStringMapsEqual(customTabTitlesRef.current, nextTitles)) {
            customTabTitlesRef.current = nextTitles;
            setCustomTabTitles(nextTitles);
          }
        }

        if (changes.tabLastActivatedAt && changes.tabLastActivatedAt.newValue) {
          const incomingActivated = changes.tabLastActivatedAt.newValue as Record<string, number>;
          for (const [tIdStr, ts] of Object.entries(incomingActivated)) {
            const tId = Number(tIdStr);
            if (
              !closingTabIdsRef.current.has(tId) &&
              typeof ts === 'number' &&
              Number.isFinite(ts)
            ) {
              if ((tabLastActivatedAtRef.current[tId] || 0) < ts) {
                tabLastActivatedAtRef.current[tId] = ts;
              }
              if (ts > lastActivationSeqRef.current) {
                lastActivationSeqRef.current = ts;
              }
            }
          }
        }
      } else if (areaName === 'local') {
        if (changes.tabSpaceByTabId) {
          const incomingSpaces =
            (changes.tabSpaceByTabId.newValue as Record<number, string>) || {};
          const filteredSpaces: Record<number, string> = {};
          for (const [tIdStr, spId] of Object.entries(incomingSpaces)) {
            const tId = Number(tIdStr);
            if (!closingTabIdsRef.current.has(tId) && typeof spId === 'string') {
              filteredSpaces[tId] = spId;
            }
          }
          commitTabSpaces(() => filteredSpaces, false);
        }

        if (changes.tabOpenedAt && changes.tabOpenedAt.newValue) {
          const incomingOpened = changes.tabOpenedAt.newValue as Record<string, number>;
          const nextOpened: Record<number, number> = {};
          for (const [tIdStr, ts] of Object.entries(incomingOpened)) {
            const tId = Number(tIdStr);
            if (
              !closingTabIdsRef.current.has(tId) &&
              typeof ts === 'number' &&
              Number.isFinite(ts)
            ) {
              nextOpened[tId] = ts;
            }
          }
          tabOpenedAtRef.current = nextOpened;
        }

        if (changes.autoArchiveInterval && typeof changes.autoArchiveInterval.newValue === 'string') {
          setAutoArchiveIntervalState(
            changes.autoArchiveInterval.newValue as 'never' | '12h' | '24h' | '7d'
          );
        }
      }
    };

    // Listen to window focus
    const handleWindowFocus = (winId: number) => {
      if (winId !== chrome.windows.WINDOW_ID_NONE) {
        refreshWindowTabs();
      }
    };

    // Listen to bookmark changes (e.g. URL replaced or modified)
    const handleBookmarkChanged = (id: string, changeInfo: { title?: string; url?: string }) => {
      if (changeInfo.url) {
        setBindingsByBookmarkId((prevBindings) => {
          const existing = prevBindings[id];
          if (!existing) return prevBindings;

          const isNavAway = isUrlNavigatedAway(existing.currentUrl, changeInfo.url!);
          const updatedBinding: TabBinding = {
            ...existing,
            originalUrl: changeInfo.url!,
            isNavigatedAway: isNavAway
          };

          const next = { ...prevBindings, [id]: updatedBinding };
          bindingsByBookmarkIdRef.current = next;
          void writeSessionBindingsPayload({ bindingsByBookmarkId: next }).catch(() => {});
          void upsertPersistedBindings({ [id]: updatedBinding });
          return next;
        });
      }
    };

    // Listen to bookmark/folder deletions so open tabs bound to deleted bookmarks move cleanly to Today's Tabs
    const handleBookmarkRemoved = (
      id: string,
      removeInfo?: { parentId?: string; index?: number; node?: chrome.bookmarks.BookmarkTreeNode }
    ) => {
      const removedIds = collectBookmarkSubtreeIds(removeInfo?.node, id);
      if (removedIds.length === 0) return;

      void removePersistedBindings(removedIds);

      const removedSet = new Set(removedIds);
      const prevBindings = bindingsByBookmarkIdRef.current;
      const prevByTab = bookmarkIdByTabIdRef.current;

      const hasMatchedBinding = removedIds.some((bId) => Boolean(prevBindings[bId]));
      const hasMatchedTab = Object.values(prevByTab).some((bId) => removedSet.has(bId));
      if (!hasMatchedBinding && !hasMatchedTab) return;

      const nextBindings = { ...prevBindings };
      const nextByTab = { ...prevByTab };
      const freedTabIds: number[] = [];

      for (const bId of removedIds) {
        const bound = nextBindings[bId];
        if (bound && typeof bound.tabId === 'number') {
          freedTabIds.push(bound.tabId);
          delete nextByTab[bound.tabId];
        }
        delete nextBindings[bId];
      }

      for (const [tIdStr, bId] of Object.entries(nextByTab)) {
        if (removedSet.has(bId)) {
          const tId = Number(tIdStr);
          freedTabIds.push(tId);
          delete nextByTab[tId];
        }
      }

      bindingsByBookmarkIdRef.current = nextBindings;
      bookmarkIdByTabIdRef.current = nextByTab;
      setBindingsByBookmarkId(nextBindings);
      setBookmarkIdByTabId(nextByTab);

      if (freedTabIds.length > 0) {
        const fallbackSpace = currentActiveSpaceIdRef.current || 'home';
        commitTabSpaces((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const tId of freedTabIds) {
            if (!next[tId]) {
              next[tId] = fallbackSpace;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      void writeSessionBindingsPayload({
        bindingsByBookmarkId: nextBindings,
        bookmarkIdByTabId: nextByTab
      }).catch(() => {});
    };

    chrome.tabs.onActivated.addListener(handleActivated);
    chrome.tabs.onCreated.addListener(handleCreated);
    chrome.tabs.onRemoved.addListener(handleRemoved);
    chrome.tabs.onUpdated.addListener(handleUpdated);
    if (chrome.tabs.onReplaced) {
      chrome.tabs.onReplaced.addListener(handleReplaced);
    }
    chrome.tabs.onMoved.addListener(handleMoved);
    chrome.tabs.onAttached.addListener(handleAttached);
    chrome.tabs.onDetached.addListener(handleDetached);
    chrome.windows.onFocusChanged.addListener(handleWindowFocus);
    chrome.storage.onChanged.addListener(handleStorageChange);
    if (chrome?.bookmarks?.onChanged) {
      chrome.bookmarks.onChanged.addListener(handleBookmarkChanged);
    }
    if (chrome?.bookmarks?.onRemoved) {
      chrome.bookmarks.onRemoved.addListener(handleBookmarkRemoved);
    }

    const handleRuntimeMessage = (msg: { type?: string }) => {
      if (msg && (msg.type === 'REFRESH_TABS' || msg.type === 'TABS_DISCARDED')) {
        refreshWindowTabs();
      }
    };
    if (chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }

    const cleanupInterval = setInterval(() => {
      loadSessionState();
    }, 5 * 60 * 1000);

    return () => {
      isMountedRef.current = false;
      clearInterval(cleanupInterval);
      chrome.tabs.onActivated.removeListener(handleActivated);
      chrome.tabs.onCreated.removeListener(handleCreated);
      chrome.tabs.onRemoved.removeListener(handleRemoved);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
      if (chrome.tabs.onReplaced) {
        chrome.tabs.onReplaced.removeListener(handleReplaced);
      }
      chrome.tabs.onMoved.removeListener(handleMoved);
      chrome.tabs.onAttached.removeListener(handleAttached);
      chrome.tabs.onDetached.removeListener(handleDetached);
      chrome.windows.onFocusChanged.removeListener(handleWindowFocus);
      chrome.storage.onChanged.removeListener(handleStorageChange);
      if (chrome?.bookmarks?.onChanged) {
        chrome.bookmarks.onChanged.removeListener(handleBookmarkChanged);
      }
      if (chrome?.bookmarks?.onRemoved) {
        chrome.bookmarks.onRemoved.removeListener(handleBookmarkRemoved);
      }
      if (chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
      }
    };
  }, [
    commitTabSpaces,
    commitWindowTabs,
    loadSessionState,
    migrateReplacedTabId,
    pruneClosedTabsFromWindow,
    recordTabActivation,
    refreshWindowTabs,
    scheduleReconcile,
    setActiveTabId,
    syncUnpinnedTabIdsSession,
    writeSessionBindingsPayload
  ]);

  /**
   * Map of all window tabs by tabId for instant lookup (audible, mutedInfo, discarded, etc.)
   */
  const tabsByTabId = useMemo(
    () =>
      windowTabs.reduce<Record<number, chrome.tabs.Tab>>((acc, tab) => {
        if (typeof tab.id === 'number') {
          acc[tab.id] = tab;
        }
        return acc;
      }, {}),
    [windowTabs]
  );

  /**
   * Filter window tabs that are NOT bound to any bookmark (unpinned / temp tabs)
   * and exclude the Arctic Command / New Tab launcher until it navigates to a real page
   */
  const unpinnedTabs = useMemo(
    () =>
      windowTabs.filter(
        (tab) =>
          typeof tab.id === 'number' &&
          !bookmarkIdByTabId[tab.id] &&
          !isArcticCommandTab(tab)
      ),
    [windowTabs, bookmarkIdByTabId]
  );

  /**
   * Create a new tab (e.g. Ctrl+T, '+ New Tab' button, 'Open in New Tab', or 'Duplicate Tab' on an unopened bookmark)
   */
  const createNewTab = useCallback(
    async (url?: string, spaceId?: string, options?: { active?: boolean }) => {
      const makeActive = options?.active ?? true;
      creatingManualTabCountRef.current += 1;
      let newTab: chrome.tabs.Tab;
      try {
        newTab = await chrome.tabs.create({ url, active: makeActive });
      } catch (err) {
        if (url && isFileUrl(url)) {
          await checkAndNotifyFileAccessNeeded(err);
        } else if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not create new tab:', err);
        }
        return undefined;
      } finally {
        creatingManualTabCountRef.current -= 1;
      }
      const targetSpace = spaceId || currentActiveSpaceIdRef.current || 'home';
      if (typeof newTab?.id === 'number') {
        if (url) {
          unpinnedTabIdsRef.current.add(newTab.id);
          tabsAwaitingRestoreUrlRef.current.delete(newTab.id);
          void syncUnpinnedTabIdsSession();
          if (hasTextFragment(url)) {
            void scrollToHighlightInTab(newTab.id, url);
          }
        }
        if (makeActive) {
          setActiveTabId(newTab.id, { explicitUserSwitch: true });
        }
        commitTabSpaces((prev) => ({ ...prev, [newTab.id!]: targetSpace }));
      }
      await refreshWindowTabs();
      if (makeActive && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      return newTab;
    },
    [checkAndNotifyFileAccessNeeded, commitTabSpaces, refreshWindowTabs, setActiveTabId, syncUnpinnedTabIdsSession]
  );

  /**
   * Focus a tab
   */
  const focusTab = useCallback(
    async (tabId: number) => {
      blurSidebarActiveElementIfPointer();
      recordTabActivation(tabId);
      setActiveTabId(tabId, { explicitUserSwitch: true });
      try {
        const updatedTab = await chrome.tabs.update(tabId, { active: true });
        const targetUrl = getEffectiveTabUrl(updatedTab) || updatedTab?.url;
        void focusActiveMediaOrPageInTab(tabId, targetUrl);
      } catch (err) {
        console.warn('[Arctic] Could not activate tab:', err);
      }
    },
    [recordTabActivation]
  );

  /**
   * Resolve the most recently activated open tab in the current window belonging to `spaceId`
   * (either bound to a bookmark in `spaceBookmarkIds` or an unpinned Today's Tab in `spaceId`).
   */
  const getMostRecentTabIdForSpace = useCallback(
    (spaceId: string, spaceBookmarkIds: Set<string>): number | null => {
      let bestTabId: number | null = null;
      let bestActivatedAt = -1;
      let bestOpenedAt = -1;
      let bestIndex = -1;

      for (const tab of windowTabsRef.current) {
        if (typeof tab.id !== 'number') continue;
        if (closingTabIdsRef.current.has(tab.id)) continue;
        if (isArcticCommandTab(tab)) continue;

        const boundBmId = bookmarkIdByTabIdRef.current[tab.id];
        const belongsToSpace = boundBmId
          ? spaceBookmarkIds.has(boundBmId)
          : (tabSpaceByTabIdRef.current[tab.id] || 'home') === spaceId;
        if (!belongsToSpace) continue;

        const activatedAt = Math.max(
          tabLastActivatedAtRef.current[tab.id] || 0,
          typeof tab.lastAccessed === 'number' ? tab.lastAccessed : 0
        );
        const openedAt = tabOpenedAtRef.current[tab.id] || 0;
        const index = typeof tab.index === 'number' ? tab.index : 0;

        if (
          bestTabId === null ||
          activatedAt > bestActivatedAt ||
          (activatedAt === bestActivatedAt && openedAt > bestOpenedAt) ||
          (activatedAt === bestActivatedAt && openedAt === bestOpenedAt && index > bestIndex)
        ) {
          bestTabId = tab.id;
          bestActivatedAt = activatedAt;
          bestOpenedAt = openedAt;
          bestIndex = index;
        }
      }

      return bestTabId;
    },
    []
  );

  const closeTabsCore = useCallback(
    async (tabIds: number[], passArrayToRemove = false) => {
      const uniqueIds = Array.from(
        new Set(tabIds.filter((id): id is number => typeof id === 'number'))
      );
      if (uniqueIds.length === 0) return;

      const closedSet = new Set(uniqueIds);
      const currentKnownTabs = windowTabsRef.current;
      const mightCloseEntireWindow =
        currentKnownTabs.length === 0 ||
        currentKnownTabs.every((t) => typeof t.id === 'number' && closedSet.has(t.id));

      // 1. Synchronously mark tabs as closing, prune windowTabs, and clear bindings at t=0ms
      //    so React commits a single instant frame without waiting on Chrome IPC roundtrips.
      if (
        activeTabIdRef.current !== null &&
        closedSet.has(activeTabIdRef.current)
      ) {
        closingActiveTabSuppressUntilRef.current = Date.now() + 900;
      }
      for (const id of uniqueIds) {
        closingTabIdsRef.current.add(id);
        delete tabLastActivatedAtRef.current[id];
        if (lastRecordedActiveTabIdRef.current === id) {
          lastRecordedActiveTabIdRef.current = null;
        }
      }
      pruneClosedTabsFromWindow(uniqueIds);

      const nextByTab = { ...bookmarkIdByTabIdRef.current };
      const nextBindings = { ...bindingsByBookmarkIdRef.current };
      const unboundBookmarkIds: string[] = [];
      let bindingsChanged = false;

      for (const id of uniqueIds) {
        const bId = nextByTab[id];
        if (bId) {
          unboundBookmarkIds.push(bId);
          delete nextByTab[id];
          delete nextBindings[bId];
          bindingsChanged = true;
        }
      }
      for (const [bId, binding] of Object.entries(nextBindings)) {
        if (closedSet.has(binding.tabId)) {
          unboundBookmarkIds.push(bId);
          delete nextBindings[bId];
          bindingsChanged = true;
        }
      }

      if (bindingsChanged) {
        bindingsByBookmarkIdRef.current = nextBindings;
        bookmarkIdByTabIdRef.current = nextByTab;
        setBindingsByBookmarkId(nextBindings);
        setBookmarkIdByTabId(nextByTab);
      }

      // 2. Execute Chrome tab removal & storage persistence asynchronously while keeping closingTabIdsRef active
      try {
        if (mightCloseEntireWindow) {
          const currentWindowTabs = await chrome.tabs.query({ currentWindow: true });
          const isClosingAllInWindow =
            currentWindowTabs.length > 0 &&
            currentWindowTabs.every((t) => typeof t.id === 'number' && closedSet.has(t.id));
          if (isClosingAllInWindow) {
            creatingManualTabCountRef.current += 1;
            try {
              await chrome.tabs.create({ active: true });
            } finally {
              creatingManualTabCountRef.current -= 1;
            }
          }
        }
        if (uniqueIds.length === 1 && !passArrayToRemove) {
          await chrome.tabs.remove(uniqueIds[0]);
        } else {
          await chrome.tabs.remove(uniqueIds);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        if (!/no tab with id|tab .* not found/i.test(msg)) {
          console.warn('[Arctic] Could not remove tab:', err);
        }
      }

      try {
        if (unboundBookmarkIds.length > 0) {
          await removePersistedBindings(unboundBookmarkIds);
        }
        if (bindingsChanged) {
          const cleanLiveBindings = { ...bindingsByBookmarkIdRef.current };
          const cleanLiveByTab = { ...bookmarkIdByTabIdRef.current };
          for (const id of uniqueIds) {
            delete cleanLiveByTab[id];
          }
          for (const bId of unboundBookmarkIds) {
            delete cleanLiveBindings[bId];
          }
          for (const [bId, binding] of Object.entries(cleanLiveBindings)) {
            if (closedSet.has(binding.tabId)) {
              delete cleanLiveBindings[bId];
            }
          }
          bindingsByBookmarkIdRef.current = cleanLiveBindings;
          bookmarkIdByTabIdRef.current = cleanLiveByTab;

          try {
            await writeSessionBindingsPayload({
              bindingsByBookmarkId: cleanLiveBindings,
              bookmarkIdByTabId: cleanLiveByTab
            });
            await upsertPersistedBindings(cleanLiveBindings);
          } catch (err) {
            console.error('[Arctic] Error persisting session state:', err);
          }
        }
      } finally {
        for (const id of uniqueIds) {
          closingTabIdsRef.current.delete(id);
        }
      }
      await refreshWindowTabs();
    },
    [pruneClosedTabsFromWindow, refreshWindowTabs, writeSessionBindingsPayload]
  );

  /**
   * Close one or more tabs optimistically in a single synchronous UI batch.
   * If closing all tabs in the window, creates a fresh tab first to keep the browser window & sidebar alive.
   */
  const closeMultipleTabs = useCallback(
    async (tabIds: number[]) => {
      await closeTabsCore(tabIds, false);
    },
    [closeTabsCore]
  );

  /**
   * Close a tab (If closing the last tab in the window, create a fresh tab first to keep the browser window & sidebar alive)
   */
  const handleCloseTab = useCallback(
    async (tabId: number, e?: React.MouseEvent) => {
      if (e) {
        e.stopPropagation();
      }
      await closeTabsCore([tabId], false);
    },
    [closeTabsCore]
  );

  /**
   * Close all unpinned tabs in the current window (Clear / Archive action)
   */
  const closeAllUnpinnedTabs = useCallback(async () => {
    const tabIdsToClose = windowTabsRef.current
      .filter(
        (t) =>
          typeof t.id === 'number' &&
          !bookmarkIdByTabIdRef.current[t.id] &&
          !isArcticCommandTab(t)
      )
      .map((t) => t.id as number);

    if (tabIdsToClose.length === 0) return;
    await closeTabsCore(tabIdsToClose, true);
  }, [closeTabsCore]);

  /**
   * Close all active tabs in the current window (Clear All action).
   * Creates a fresh tab first to keep the browser window & sidebar alive, then removes all existing tabs in this window
   * and clears only the bindings belonging to this window's closed tabs.
   */
  const closeAllWindowTabs = useCallback(async () => {
    const tabIdsToClose = windowTabsRef.current
      .map((t) => t.id)
      .filter((id): id is number => typeof id === 'number');

    if (tabIdsToClose.length === 0) return;

    try {
      creatingManualTabCountRef.current += 1;
      try {
        await chrome.tabs.create({ active: true });
      } finally {
        creatingManualTabCountRef.current -= 1;
      }
      await chrome.tabs.remove(tabIdsToClose);
    } catch (err) {
      console.warn('[Arctic] Could not close all window tabs:', err);
    }

    pruneClosedTabsFromWindow(tabIdsToClose);

    const closedTabSet = new Set<number>(tabIdsToClose);
    const nextByTab = { ...bookmarkIdByTabIdRef.current };
    const nextBindings = { ...bindingsByBookmarkIdRef.current };
    const bookmarkIdsToRemove: string[] = [];

    for (const tabId of closedTabSet) {
      const bId = nextByTab[tabId];
      if (bId) {
        bookmarkIdsToRemove.push(bId);
        delete nextBindings[bId];
      }
      delete nextByTab[tabId];
    }

    for (const [bId, binding] of Object.entries(nextBindings)) {
      if (closedTabSet.has(binding.tabId)) {
        bookmarkIdsToRemove.push(bId);
        delete nextBindings[bId];
      }
    }

    if (Object.keys(nextBindings).length === 0) {
      await clearAllPersistedBindings();
    } else if (bookmarkIdsToRemove.length > 0) {
      await removePersistedBindings(bookmarkIdsToRemove);
    }
    await persistSession(nextBindings, nextByTab);
    await refreshWindowTabs();
  }, [persistSession, pruneClosedTabsFromWindow, refreshWindowTabs]);

  /**
   * Close a specific list of unpinned tabs (e.g. from the active space)
   */
  const closeSpaceUnpinnedTabs = useCallback(
    async (tabIdsToClose: number[]) => {
      if (!tabIdsToClose.length) return;
      await closeTabsCore(tabIdsToClose, true);
    },
    [closeTabsCore]
  );

  /**
   * Set space for an individual tab
   */
  const setTabSpace = useCallback(
    async (tabId: number, spaceId: string) => {
      commitTabSpaces((prev) => ({ ...prev, [tabId]: spaceId }));
    },
    [commitTabSpaces]
  );

  /**
   * Move multiple tabs to a space
   */
  const moveTabsToSpace = useCallback(
    async (tabIds: number[], spaceId: string) => {
      commitTabSpaces((prev) => {
        const next = { ...prev };
        for (const id of tabIds) {
          next[id] = spaceId;
        }
        return next;
      });
    },
    [commitTabSpaces]
  );

  /**
   * Pin one or more unpinned tabs to a bookmark folder (Quick Access or Home/Space).
   * If a tab is already bound to a bookmark (e.g. in another space), moves that bookmark instead of duplicating it.
   */
  const pinMultipleTabs = useCallback(
    async (
      tabs: chrome.tabs.Tab[],
      targetFolderId: string,
      targetIndex?: number,
      onBeforeCommit?: (nodes: chrome.bookmarks.BookmarkTreeNode[]) => void
    ): Promise<chrome.bookmarks.BookmarkTreeNode[]> => {
      if (!tabs.length || !targetFolderId) return [];

      let storedBindings: Record<string, TabBinding> = {};
      let storedByTab: Record<number, string> = {};
      try {
        const session = await chrome.storage.session.get(['bindingsByBookmarkId', 'bookmarkIdByTabId']);
        storedBindings = (session.bindingsByBookmarkId as Record<string, TabBinding>) || {};
        storedByTab = (session.bookmarkIdByTabId as Record<number, string>) || {};
      } catch {
        // ignore
      }

      const nextBindings: Record<string, TabBinding> = {
        ...storedBindings,
        ...bindingsByBookmarkIdRef.current
      };
      const nextByTab: Record<number, string> = {
        ...storedByTab,
        ...bookmarkIdByTabIdRef.current
      };

      // Clean out any bookmarks that were previously unpinned/deleted
      for (const bId of unpinnedBookmarkIdsRef.current) {
        delete nextBindings[bId];
      }
      for (const [tIdStr, bId] of Object.entries(nextByTab)) {
        if (unpinnedBookmarkIdsRef.current.has(bId)) {
          delete nextByTab[Number(tIdStr)];
        }
      }

      let childCount: number | null = null;
      const existingChildIds = new Set<string>();
      if (typeof targetIndex === 'number' && chrome?.bookmarks?.getChildren) {
        try {
          const children = await chrome.bookmarks.getChildren(targetFolderId);
          childCount = children.length;
          for (const c of children) {
            existingChildIds.add(c.id);
          }
        } catch {
          childCount = null;
        }
      }

      const createdOrMovedNodes: chrome.bookmarks.BookmarkTreeNode[] = [];
      const upsertedBindings: Record<string, TabBinding> = {};
      const upsertedByTab: Record<number, string> = {};
      const removedDeadBookmarkIds = new Set<string>();
      const removedDeadTabIds = new Set<number>();
      let curIndex = targetIndex;
      let unpinnedChanged = false;
      for (const tab of tabs) {
        const tabUrl = getEffectiveTabUrl(tab);
        if (typeof tab.id !== 'number' || !tabUrl) continue;
        if (unpinnedTabIdsRef.current.delete(tab.id)) {
          unpinnedChanged = true;
        }
        void captureVerifiedTabFavicon(tab, tabUrl);

        const existingBookmarkId = nextByTab[tab.id];
        if (existingBookmarkId) {
          try {
            const shouldPassIndex =
              typeof curIndex === 'number' && (childCount === null || curIndex < childCount);
            const movedNode = await chrome.bookmarks.move(existingBookmarkId, {
              parentId: targetFolderId,
              ...(shouldPassIndex ? { index: Math.max(0, curIndex!) } : {})
            });
            if (movedNode) {
              createdOrMovedNodes.push(movedNode);
            }
            if (!existingChildIds.has(existingBookmarkId) && childCount !== null) {
              childCount += 1;
              existingChildIds.add(existingBookmarkId);
            }
            if (typeof curIndex === 'number') curIndex += 1;
            continue;
          } catch {
            delete nextBindings[existingBookmarkId];
            delete nextByTab[tab.id];
            removedDeadBookmarkIds.add(existingBookmarkId);
            removedDeadTabIds.add(tab.id);
          }
        }

        const title = tab.title || tabUrl || 'Pinned Tab';
        const shouldPassIndex =
          typeof curIndex === 'number' && (childCount === null || curIndex < childCount);
        const newBookmark = await chrome.bookmarks.create({
          parentId: targetFolderId,
          title,
          url: tabUrl,
          ...(shouldPassIndex ? { index: Math.max(0, curIndex!) } : {})
        });
        createdOrMovedNodes.push(newBookmark);
        if (childCount !== null) {
          childCount += 1;
          existingChildIds.add(newBookmark.id);
        }
        if (typeof curIndex === 'number') curIndex += 1;

        const newBinding: TabBinding = {
          bookmarkId: newBookmark.id,
          tabId: tab.id,
          windowId: tab.windowId,
          originalUrl: tabUrl,
          currentUrl: tabUrl,
          currentTitle: title,
          isNavigatedAway: false
        };

        nextBindings[newBookmark.id] = newBinding;
        nextByTab[tab.id] = newBookmark.id;
        upsertedBindings[newBookmark.id] = newBinding;
        upsertedByTab[tab.id] = newBookmark.id;
      }

      if (unpinnedChanged) {
        void syncUnpinnedTabIdsSession();
      }
      if (onBeforeCommit && createdOrMovedNodes.length > 0) {
        onBeforeCommit(createdOrMovedNodes);
      }

      // Merge deltas onto live refs so concurrent tab closures/updates during bookmark IPC are preserved
      const mergedBindings: Record<string, TabBinding> = {
        ...storedBindings,
        ...bindingsByBookmarkIdRef.current,
        ...upsertedBindings
      };
      const mergedByTab: Record<number, string> = {
        ...storedByTab,
        ...bookmarkIdByTabIdRef.current,
        ...upsertedByTab
      };
      for (const bId of unpinnedBookmarkIdsRef.current) {
        delete mergedBindings[bId];
      }
      for (const bId of removedDeadBookmarkIds) {
        delete mergedBindings[bId];
      }
      for (const tId of removedDeadTabIds) {
        if (!upsertedByTab[tId]) {
          delete mergedByTab[tId];
        }
      }
      for (const [tIdStr, bId] of Object.entries(mergedByTab)) {
        const tId = Number(tIdStr);
        if (
          unpinnedBookmarkIdsRef.current.has(bId) ||
          closingTabIdsRef.current.has(tId) ||
          !mergedBindings[bId]
        ) {
          delete mergedByTab[tId];
          delete mergedBindings[bId];
        }
      }

      await persistSession(mergedBindings, mergedByTab);
      await refreshWindowTabs();
      return createdOrMovedNodes;
    },
    [persistSession, refreshWindowTabs, syncUnpinnedTabIdsSession]
  );

  /**
   * Pin an unpinned tab to a bookmark folder (Quick Access or Home/Space)
   */
  const pinTab = useCallback(
    async (
      tab: chrome.tabs.Tab,
      targetFolderId: string,
      targetIndex?: number,
      onBeforeCommit?: (nodes: chrome.bookmarks.BookmarkTreeNode[]) => void
    ) => {
      return pinMultipleTabs([tab], targetFolderId, targetIndex, onBeforeCommit);
    },
    [pinMultipleTabs]
  );

  /**
   * Unpin a bookmark so its open tab (or a newly opened tab if not currently open)
   * moves cleanly into Today's Tabs for the active space and is never auto-rebound.
   */
  const unpinBookmarkTab = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode, spaceId?: string) => {
      const targetSpace = spaceId || currentActiveSpaceIdRef.current || 'home';
      unpinnedBookmarkIdsRef.current.add(bookmark.id);

      const nextBindings = { ...bindingsByBookmarkIdRef.current };
      const nextByTab = { ...bookmarkIdByTabIdRef.current };
      const binding = nextBindings[bookmark.id];
      const targetTabId = binding?.tabId ?? null;

      delete nextBindings[bookmark.id];
      if (typeof targetTabId === 'number') {
        delete nextByTab[targetTabId];
      }
      for (const [tIdStr, bId] of Object.entries(nextByTab)) {
        if (bId === bookmark.id) {
          delete nextByTab[Number(tIdStr)];
        }
      }

      bindingsByBookmarkIdRef.current = nextBindings;
      bookmarkIdByTabIdRef.current = nextByTab;
      setBindingsByBookmarkId(nextBindings);
      setBookmarkIdByTabId(nextByTab);

      if (typeof targetTabId === 'number') {
        unpinnedTabIdsRef.current.add(targetTabId);
        void syncUnpinnedTabIdsSession();
        commitTabSpaces((prev) => ({ ...prev, [targetTabId]: targetSpace }));
      }

      await removePersistedBindings([bookmark.id]);
      await persistSession(nextBindings, nextByTab);

      if (typeof targetTabId !== 'number' && bookmark.url) {
        creatingManualTabCountRef.current += 1;
        let newTab: chrome.tabs.Tab;
        try {
          newTab = await chrome.tabs.create({ url: bookmark.url, active: true });
        } finally {
          creatingManualTabCountRef.current -= 1;
        }
        if (typeof newTab.id === 'number') {
          unpinnedTabIdsRef.current.add(newTab.id);
          tabsAwaitingRestoreUrlRef.current.delete(newTab.id);
          void syncUnpinnedTabIdsSession();
          setActiveTabId(newTab.id, { explicitUserSwitch: true });
          commitTabSpaces((prev) => ({ ...prev, [newTab.id!]: targetSpace }));
        }
      }

      await refreshWindowTabs();
    },
    [commitTabSpaces, persistSession, refreshWindowTabs, setActiveTabId, syncUnpinnedTabIdsSession]
  );

  /**
   * Duplicate a tab into Temporary Tabs without auto-reconciling it to any unopened bookmark
   */
  const duplicateTab = useCallback(
    async (tabId: number) => {
      const targetSpace = currentActiveSpaceIdRef.current || 'home';
      creatingManualTabCountRef.current += 1;
      let duplicatedTab: chrome.tabs.Tab | undefined;
      try {
        duplicatedTab = await chrome.tabs.duplicate(tabId);
      } catch (err) {
        const boundBmId = bookmarkIdByTabIdRef.current[tabId];
        const fallbackBinding = boundBmId ? bindingsByBookmarkIdRef.current[boundBmId] : undefined;
        const fallbackUrl =
          fallbackBinding?.currentUrl ||
          fallbackBinding?.originalUrl ||
          windowTabsRef.current.find((t) => t.id === tabId)?.url;
        if (fallbackUrl) {
          try {
            duplicatedTab = await chrome.tabs.create({ url: fallbackUrl, active: true });
          } catch {
            // ignore
          }
        } else if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not duplicate tab:', err);
        }
      } finally {
        creatingManualTabCountRef.current -= 1;
      }

      if (duplicatedTab && typeof duplicatedTab.id === 'number') {
        const dupId = duplicatedTab.id;
        unpinnedTabIdsRef.current.add(dupId);
        tabsAwaitingRestoreUrlRef.current.delete(dupId);
        void syncUnpinnedTabIdsSession();
        if (duplicatedTab.active) {
          setActiveTabId(dupId, { explicitUserSwitch: true });
        }
        commitTabSpaces((prev) => ({ ...prev, [dupId]: targetSpace }));
      }

      await refreshWindowTabs();
      return duplicatedTab;
    },
    [commitTabSpaces, refreshWindowTabs, setActiveTabId, syncUnpinnedTabIdsSession]
  );

  /**
   * Reload a tab
   */
  const reloadTab = useCallback(
    async (tabId: number, bypassCache: boolean = false) => {
      const targetTab = windowTabsRef.current.find((t) => t.id === tabId);
      const tabUrl = getEffectiveTabUrl(targetTab) || targetTab?.url || '';
      const isLocalFile = isFileUrl(tabUrl);
      const effectiveBypassCache = bypassCache || isLocalFile;

      const nextFavRev = (faviconRevByTabIdRef.current[tabId] || 0) + 1;
      faviconRevByTabIdRef.current[tabId] = nextFavRev;
      commitWindowTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? ({ ...t, status: 'loading', _faviconRev: nextFavRev } as TabWithFaviconMeta)
            : t
        )
      );

      try {
        await chrome.tabs.reload(tabId, { bypassCache: effectiveBypassCache });
      } catch (err) {
        if (isLocalFile && tabUrl) {
          try {
            await chrome.tabs.update(tabId, { url: tabUrl });
            return;
          } catch (fallbackErr) {
            const notified = await checkAndNotifyFileAccessNeeded(fallbackErr);
            if (!notified && !isExpectedTabNavigationError(fallbackErr)) {
              console.warn('[Arctic] Could not reload local file tab:', fallbackErr);
            }
            await refreshWindowTabs();
            return;
          }
        }
        if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not reload tab:', err);
        }
        await refreshWindowTabs();
      }
    },
    [checkAndNotifyFileAccessNeeded, commitWindowTabs, refreshWindowTabs]
  );

  /**
   * Reload currently active tab
   */
  const reloadActiveTab = useCallback(
    async (bypassCache: boolean = false) => {
      let targetTabId = activeTabIdRef.current;
      let targetTab =
        typeof targetTabId === 'number'
          ? windowTabsRef.current.find((t) => t.id === targetTabId)
          : undefined;

      if (typeof targetTabId !== 'number') {
        try {
          const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (currentTab?.id) {
            targetTabId = currentTab.id;
            targetTab = currentTab;
          }
        } catch (err) {
          console.warn('[Arctic] Could not query and reload tab:', err);
          return;
        }
      }

      if (typeof targetTabId !== 'number') return;

      const tabUrl = getEffectiveTabUrl(targetTab) || targetTab?.url || '';
      const isLocalFile = isFileUrl(tabUrl);
      const effectiveBypassCache = bypassCache || isLocalFile;

      try {
        await chrome.tabs.reload(targetTabId, { bypassCache: effectiveBypassCache });
      } catch (err) {
        if (isLocalFile && tabUrl) {
          try {
            await chrome.tabs.update(targetTabId, { url: tabUrl });
            return;
          } catch (fallbackErr) {
            const notified = await checkAndNotifyFileAccessNeeded(fallbackErr);
            if (!notified && !isExpectedTabNavigationError(fallbackErr)) {
              console.warn('[Arctic] Could not reload active local file tab:', fallbackErr);
            }
            return;
          }
        }
        if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not reload active tab:', err);
        }
      }
    },
    [checkAndNotifyFileAccessNeeded]
  );

  /**
   * Stop/cancel loading the currently active tab (mirrors Chrome's Stop X button)
   */
  const stopLoadingActiveTab = useCallback(async () => {
    let targetTabId = activeTabIdRef.current;
    if (typeof targetTabId !== 'number') {
      try {
        const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (currentTab?.id) {
          targetTabId = currentTab.id;
        }
      } catch (err) {
        if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not query active tab to stop loading:', err);
        }
        return;
      }
    }

    if (typeof targetTabId !== 'number') return;

    try {
      if (chrome?.scripting?.executeScript) {
        await chrome.scripting.executeScript({
          target: { tabId: targetTabId },
          injectImmediately: true,
          func: () => {
            window.stop();
          }
        });
        commitWindowTabs((prev) =>
          prev.map((t) =>
            t.id === targetTabId && t.status === 'loading'
              ? { ...t, status: 'complete' }
              : t
          )
        );
      }
    } catch (err) {
      if (!isExpectedTabNavigationError(err)) {
        console.warn('[Arctic] Could not stop loading active tab:', err);
      }
    } finally {
      void refreshWindowTabs();
    }
  }, [commitWindowTabs, refreshWindowTabs]);

  /**
   * Move / reorder one or more open tabs within window using pre-removal visual slot index
   */
  const moveOpenTabs = useCallback(
    async (tabIds: number[], targetSlotIndex: number) => {
      if (!tabIds.length) return;
      const currentTabs = windowTabsRef.current;

      if (currentTabs.length === 0) {
        try {
          for (let i = 0; i < tabIds.length; i++) {
            await chrome.tabs.move(tabIds[i], { index: Math.max(0, targetSlotIndex + i) });
          }
          await refreshWindowTabs();
        } catch (err) {
          console.warn('[Arctic] Could not move tabs:', err);
        }
        return;
      }

      const idSet = new Set(tabIds);
      const orderedIds = currentTabs
        .map((t) => t.id)
        .filter((id): id is number => typeof id === 'number' && idSet.has(id));
      const targetIds = orderedIds.length > 0 ? orderedIds : tabIds;

      const workingTabs = [...currentTabs];
      const movesToExecute: Array<{ tabId: number; postRemovalIndex: number }> = [];
      let curSlot = targetSlotIndex;

      for (const tabId of targetIds) {
        const oldIdx = workingTabs.findIndex((t) => t.id === tabId);
        if (oldIdx === -1) continue;

        const clampedSlot = Math.max(0, Math.min(curSlot, workingTabs.length));
        if (clampedSlot === oldIdx || clampedSlot === oldIdx + 1) {
          curSlot = oldIdx + 1;
          continue;
        }

        const postRemovalIndex = oldIdx < clampedSlot ? clampedSlot - 1 : clampedSlot;
        const [movedTab] = workingTabs.splice(oldIdx, 1);
        workingTabs.splice(postRemovalIndex, 0, movedTab);
        movesToExecute.push({ tabId, postRemovalIndex });
        curSlot = oldIdx < clampedSlot ? clampedSlot : clampedSlot + 1;
      }

      if (movesToExecute.length === 0) return;

      const reindexedTabs = workingTabs.map((t, idx) => ({ ...t, index: idx }));
      commitWindowTabs(reindexedTabs);
      markRecentlyMoved(movesToExecute.map((m) => `tab-${m.tabId}`));

      try {
        for (const step of movesToExecute) {
          await chrome.tabs.move(step.tabId, { index: step.postRemovalIndex });
        }
        await refreshWindowTabs();
      } catch (err) {
        console.warn('[Arctic] Could not move tab:', err);
        await refreshWindowTabs();
      }
    },
    [commitWindowTabs, refreshWindowTabs]
  );

  /**
   * Move / reorder single open tab within window
   */
  const moveOpenTab = useCallback(
    async (tabId: number, targetIndex: number) => {
      await moveOpenTabs([tabId], targetIndex);
    },
    [moveOpenTabs]
  );

  /**
   * Hibernate / Discard a background tab to save memory
   */
  const discardTab = useCallback(
    async (tabId: number) => {
      try {
        const discardedTab = await chrome.tabs.discard(tabId);
        if (discardedTab && typeof discardedTab.id === 'number' && discardedTab.id !== tabId) {
          migrateReplacedTabId(discardedTab.id, tabId);
        }
        await refreshWindowTabs();
      } catch (err) {
        console.warn('[Arctic] Could not discard tab:', err);
      }
    },
    [migrateReplacedTabId, refreshWindowTabs]
  );

  /**
   * Hibernate all background tabs in current window
   */
  const discardAllBackgroundTabs = useCallback(async () => {
    let count = 0;
    try {
      const currentTabs = await chrome.tabs.query({ currentWindow: true });
      for (const tab of currentTabs) {
        if (typeof tab.id === 'number' && !tab.active && !tab.discarded) {
          try {
            const discardedTab = await chrome.tabs.discard(tab.id);
            if (discardedTab && typeof discardedTab.id === 'number' && discardedTab.id !== tab.id) {
              migrateReplacedTabId(discardedTab.id, tab.id);
            }
            count++;
          } catch {
            // ignore tabs that cannot be discarded
          }
        }
      }
    } catch (err) {
      console.warn('[Arctic] Could not query tabs to discard:', err);
    }
    await refreshWindowTabs();
    return count;
  }, [migrateReplacedTabId, refreshWindowTabs]);

  const activeTab = windowTabs.find((t) => t.id === activeTabId);
  const isActiveTabLoading = activeTab?.status === 'loading';
  const activeTabUrl = getEffectiveTabUrl(activeTab) || activeTab?.url || '';
  const activeTabTitle = activeTab?.title || '';

  const navigateActiveTab = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;

      const targetActiveTabId = activeTabIdRef.current;
      const resolvedUrl = normalizeNavigationInput(trimmed);

      if (resolvedUrl) {
        const isLocalFile = isFileUrl(resolvedUrl);
        if (typeof targetActiveTabId === 'number') {
          const currentTab = windowTabsRef.current.find((t) => t.id === targetActiveTabId);
          const currentUrl = getEffectiveTabUrl(currentTab) || currentTab?.url || '';
          const isSameExactUrl = Boolean(currentUrl) && currentUrl === resolvedUrl;

          if (isSameExactUrl) {
            await reloadTab(targetActiveTabId, isLocalFile);
            return;
          }

          try {
            await chrome.tabs.update(targetActiveTabId, { url: resolvedUrl, active: true });
            if (hasTextFragment(resolvedUrl)) {
              void scrollToHighlightInTab(targetActiveTabId, resolvedUrl);
            }
          } catch (err) {
            const notified = isLocalFile ? await checkAndNotifyFileAccessNeeded(err) : false;
            if (!notified && !isExpectedTabNavigationError(err)) {
              console.warn('[Arctic] Could not navigate active tab:', err);
            }
          }
        } else {
          try {
            const created = await chrome.tabs.create({ url: resolvedUrl, active: true });
            if (typeof created?.id === 'number' && hasTextFragment(resolvedUrl)) {
              void scrollToHighlightInTab(created.id, resolvedUrl);
            }
          } catch (err) {
            const notified = isLocalFile ? await checkAndNotifyFileAccessNeeded(err) : false;
            if (!notified && !isExpectedTabNavigationError(err)) {
              console.warn('[Arctic] Could not open URL in new tab:', err);
            }
          }
        }
      } else if (typeof chrome !== 'undefined' && typeof chrome.search?.query === 'function') {
        try {
          if (typeof targetActiveTabId === 'number') {
            await chrome.search.query({ text: trimmed, tabId: targetActiveTabId });
          } else {
            await chrome.search.query({ text: trimmed, disposition: 'NEW_TAB' });
          }
        } catch {
          const fallbackSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
          if (typeof targetActiveTabId === 'number') {
            await chrome.tabs.update(targetActiveTabId, { url: fallbackSearchUrl, active: true });
          } else {
            await chrome.tabs.create({ url: fallbackSearchUrl, active: true });
          }
        }
      } else {
        const fallbackSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
        if (typeof targetActiveTabId === 'number') {
          await chrome.tabs.update(targetActiveTabId, { url: fallbackSearchUrl, active: true });
        } else {
          await chrome.tabs.create({ url: fallbackSearchUrl, active: true });
        }
      }
      await refreshWindowTabs();
    },
    [checkAndNotifyFileAccessNeeded, refreshWindowTabs, reloadTab]
  );

  const navigateTabById = useCallback(
    async (tabId: number, rawInput: string, makeActive = true) => {
      const trimmed = rawInput.trim();
      if (!trimmed || typeof tabId !== 'number') return;

      const resolvedUrl = normalizeNavigationInput(trimmed);
      if (resolvedUrl) {
        const isLocalFile = isFileUrl(resolvedUrl);
        const targetTab = windowTabsRef.current.find((t) => t.id === tabId);
        const currentUrl = getEffectiveTabUrl(targetTab) || targetTab?.url || '';
        const isSameExactUrl = Boolean(currentUrl) && currentUrl === resolvedUrl;

        if (isSameExactUrl) {
          if (makeActive) {
            await Promise.resolve(chrome.tabs.update(tabId, { active: true })).catch(() => {});
          }
          await reloadTab(tabId, isLocalFile);
          return;
        }

        try {
          await chrome.tabs.update(tabId, {
            url: resolvedUrl,
            ...(makeActive ? { active: true } : {})
          });
          if (hasTextFragment(resolvedUrl)) {
            void scrollToHighlightInTab(tabId, resolvedUrl);
          }
        } catch (err) {
          const notified = isLocalFile ? await checkAndNotifyFileAccessNeeded(err) : false;
          if (!notified && !isExpectedTabNavigationError(err)) {
            console.warn('[Arctic] Could not navigate tab:', err);
          }
        }
      } else if (typeof chrome !== 'undefined' && typeof chrome.search?.query === 'function') {
        try {
          await chrome.search.query({ text: trimmed, tabId });
          if (makeActive) {
            await Promise.resolve(chrome.tabs.update(tabId, { active: true })).catch(() => {});
          }
        } catch {
          const fallbackSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
          await Promise.resolve(
            chrome.tabs.update(tabId, {
              url: fallbackSearchUrl,
              ...(makeActive ? { active: true } : {})
            })
          ).catch(() => {});
        }
      } else {
        const fallbackSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
        await Promise.resolve(
          chrome.tabs.update(tabId, {
            url: fallbackSearchUrl,
            ...(makeActive ? { active: true } : {})
          })
        ).catch(() => {});
      }
      await refreshWindowTabs();
    },
    [checkAndNotifyFileAccessNeeded, refreshWindowTabs, reloadTab]
  );

  /**
   * Navigate active tab backward in history
   */
  const goBackActiveTab = useCallback(async () => {
    const targetActiveTabId = activeTabIdRef.current;
    if (typeof targetActiveTabId === 'number') {
      try {
        await chrome.tabs.goBack(targetActiveTabId);
      } catch (err) {
        if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not go back in active tab:', err);
        }
      }
    }
  }, []);

  /**
   * Navigate active tab forward in history
   */
  const goForwardActiveTab = useCallback(async () => {
    const targetActiveTabId = activeTabIdRef.current;
    if (typeof targetActiveTabId === 'number') {
      try {
        await chrome.tabs.goForward(targetActiveTabId);
      } catch (err) {
        if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not go forward in active tab:', err);
        }
      }
    }
  }, []);

  /**
   * Open the active tab's previous history entry in a new duplicated tab (Cmd/Ctrl+Click or Middle-Click on Back)
   */
  const goBackInNewTab = useCallback(async () => {
    const targetActiveTabId = activeTabIdRef.current;
    if (typeof targetActiveTabId !== 'number') return;
    const duplicatedTab = await duplicateTab(targetActiveTabId);
    if (duplicatedTab && typeof duplicatedTab.id === 'number') {
      try {
        await chrome.tabs.goBack(duplicatedTab.id);
      } catch (err) {
        if (!isExpectedTabNavigationError(err)) {
          console.warn('[Arctic] Could not go back in duplicated tab:', err);
        }
      }
      await refreshWindowTabs();
    }
  }, [duplicateTab, refreshWindowTabs]);

  /**
   * Restore most recently closed tab or window session (Cmd/Ctrl+Shift+T)
   */
  const reopenClosedTab = useCallback(async () => {
    if (!chrome?.sessions?.restore) return undefined;
    const targetSpace = currentActiveSpaceIdRef.current || 'home';
    creatingManualTabCountRef.current += 1;
    let restoredSession: chrome.sessions.Session | undefined;
    try {
      restoredSession = await chrome.sessions.restore();
    } catch (err) {
      if (!isExpectedTabNavigationError(err)) {
        console.warn('[Arctic] Could not restore closed session:', err);
      }
    } finally {
      creatingManualTabCountRef.current -= 1;
    }

    const restoredTab = restoredSession?.tab;
    if (restoredTab && typeof restoredTab.id === 'number') {
      const restoredId = restoredTab.id;
      if (!bookmarkIdByTabIdRef.current[restoredId]) {
        unpinnedTabIdsRef.current.add(restoredId);
        void syncUnpinnedTabIdsSession();
      }
      commitTabSpaces((prev) =>
        prev[restoredId] ? prev : { ...prev, [restoredId]: targetSpace }
      );
      if (restoredTab.active) {
        setActiveTabId(restoredId, { explicitUserSwitch: true });
      }
    }

    await refreshWindowTabs();
    return restoredSession;
  }, [commitTabSpaces, refreshWindowTabs, setActiveTabId, syncUnpinnedTabIdsSession]);

  // Map of discarded tabs by tabId
  const discardedTabsByTabId = useMemo(
    () =>
      windowTabs.reduce<Record<number, boolean>>((acc, tab) => {
        if (typeof tab.id === 'number' && tab.discarded) {
          acc[tab.id] = true;
        }
        return acc;
      }, {}),
    [windowTabs]
  );

  /**
   * Toggle audio mute on a tab (by tab object or tabId)
   */
  const toggleMuteTab = useCallback(
    async (tabOrId: chrome.tabs.Tab | number) => {
      try {
        if (typeof tabOrId === 'number') {
          const existing =
            windowTabsRef.current.find((t) => t.id === tabOrId) ||
            (await chrome.tabs.get(tabOrId));
          if (!existing || typeof existing.id !== 'number') return;
          const isMuted = Boolean(existing.mutedInfo?.muted);
          await chrome.tabs.update(existing.id, { muted: !isMuted });
        } else {
          if (typeof tabOrId.id !== 'number') return;
          const isMuted = Boolean(tabOrId.mutedInfo?.muted);
          await chrome.tabs.update(tabOrId.id, { muted: !isMuted });
        }
        await refreshWindowTabs();
      } catch (err) {
        console.warn('[Arctic] Could not toggle mute on tab:', err);
      }
    },
    [refreshWindowTabs]
  );

  /**
   * Update auto-archive interval setting
   */
  const setAutoArchiveInterval = useCallback(
    async (interval: 'never' | '12h' | '24h' | '7d') => {
      setAutoArchiveIntervalState(interval);
      await chrome.storage.local.set({ autoArchiveInterval: interval } as LocalSettings);
    },
    []
  );

  /**
   * Row Body Click Handler for Bookmarks
   */
  const handleRowClick = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode) => {
      if (!bookmark.url) return;
      blurSidebarActiveElementIfPointer();

      const inFlight = pendingRowClicksByBookmarkIdRef.current.get(bookmark.id);
      if (inFlight) {
        await inFlight;
        return;
      }

      const task = (async () => {
        const latestBindings: Record<string, TabBinding> = {
          ...bindingsByBookmarkIdRef.current
        };
        const latestByTab: Record<number, string> = {
          ...bookmarkIdByTabIdRef.current
        };

        if (!latestBindings[bookmark.id] && chrome.storage?.session?.get) {
          try {
            const session = await chrome.storage.session.get([
              'bindingsByBookmarkId',
              'bookmarkIdByTabId'
            ]);
            const sessionBindings =
              (session.bindingsByBookmarkId as Record<string, TabBinding>) || {};
            const sessionByTab =
              (session.bookmarkIdByTabId as Record<number, string>) || {};
            for (const [bId, bVal] of Object.entries(sessionBindings)) {
              if (
                bVal &&
                typeof bVal.tabId === 'number' &&
                !closingTabIdsRef.current.has(bVal.tabId) &&
                !unpinnedBookmarkIdsRef.current.has(bId) &&
                !unpinnedTabIdsRef.current.has(bVal.tabId) &&
                !latestBindings[bId]
              ) {
                latestBindings[bId] = bVal;
              }
            }
            for (const [tIdStr, bId] of Object.entries(sessionByTab)) {
              const tId = Number(tIdStr);
              if (
                !closingTabIdsRef.current.has(tId) &&
                !unpinnedBookmarkIdsRef.current.has(bId) &&
                !unpinnedTabIdsRef.current.has(tId) &&
                !latestByTab[tId]
              ) {
                latestByTab[tId] = bId;
              }
            }
          } catch {
            // ignore
          }
        }

        const existingBinding = latestBindings[bookmark.id];
        let deadTabIdToPrune: number | null = null;

        // If already bound, verify if the tab is still alive
        if (existingBinding) {
          try {
            const tab = await chrome.tabs.get(existingBinding.tabId);
            if (tab) {
              await chrome.tabs.update(existingBinding.tabId, { active: true });
              if (tab.windowId) {
                try {
                  await chrome.windows.update(tab.windowId, { focused: true });
                } catch {
                  // Ignore window focus errors so we never fall through to creating a duplicate tab
                }
              }
              recordTabActivation(existingBinding.tabId);
              setActiveTabId(existingBinding.tabId, { explicitUserSwitch: true });
              void focusActiveMediaOrPageInTab(
                existingBinding.tabId,
                getEffectiveTabUrl(tab) || existingBinding.currentUrl || bookmark.url!
              );
              if (hasTextFragment(bookmark.url!)) {
                void scrollToHighlightInTab(existingBinding.tabId, bookmark.url!);
              }
              return;
            }
          } catch {
            // Tab was closed; clean up dead binding before falling through
            deadTabIdToPrune = existingBinding.tabId;
            delete latestByTab[existingBinding.tabId];
            delete latestBindings[bookmark.id];
          }
        }

        const mergeBindingIntoLiveRefs = (
          tabId: number,
          newBinding: TabBinding,
          extraRemovedBookmarkId?: string
        ): { newBindings: Record<string, TabBinding>; newByTab: Record<number, string> } => {
          const newBindings: Record<string, TabBinding> = {
            ...bindingsByBookmarkIdRef.current
          };
          const newByTab: Record<number, string> = {
            ...bookmarkIdByTabIdRef.current
          };
          if (deadTabIdToPrune !== null && newByTab[deadTabIdToPrune] === bookmark.id) {
            delete newByTab[deadTabIdToPrune];
          }
          if (extraRemovedBookmarkId && extraRemovedBookmarkId !== bookmark.id) {
            delete newBindings[extraRemovedBookmarkId];
          }
          newBindings[bookmark.id] = newBinding;
          newByTab[tabId] = bookmark.id;
          return { newBindings, newByTab };
        };

        // Check open tabs (preferring current window first) for an unbound sleeping/redirected/matching tab
        const [allTabs, persistedBindings] = await Promise.all([
          chrome.tabs.query({}),
          getPersistedBindings()
        ]);

        const liveBoundByTab: Record<number, string> = {
          ...latestByTab,
          ...bookmarkIdByTabIdRef.current
        };
        if (deadTabIdToPrune !== null && liveBoundByTab[deadTabIdToPrune] === bookmark.id) {
          delete liveBoundByTab[deadTabIdToPrune];
        }

        const preferredWinId = currentWindowIdRef.current;
        const orderedTabs =
          typeof preferredWinId === 'number'
            ? [
                ...allTabs.filter((t) => t.windowId === preferredWinId),
                ...allTabs.filter((t) => t.windowId !== preferredWinId)
              ]
            : allTabs;

        const unboundMatch = findMatchingUnboundTabForBookmark({
          bookmark: { id: bookmark.id, url: bookmark.url! },
          tabs: orderedTabs,
          boundTabIds: liveBoundByTab,
          persistedBindings,
          excludedTabIds: unpinnedTabIdsRef.current
        });

        if (unboundMatch && typeof unboundMatch.id === 'number') {
          const tabId = unboundMatch.id;
          unpinnedTabIdsRef.current.delete(tabId);
          unpinnedBookmarkIdsRef.current.delete(bookmark.id);
          const matchUrl = getEffectiveTabUrl(unboundMatch) || bookmark.url!;
          const newBinding: TabBinding = {
            bookmarkId: bookmark.id,
            tabId,
            windowId: unboundMatch.windowId,
            originalUrl: bookmark.url!,
            currentUrl: matchUrl,
            currentTitle: unboundMatch.title || bookmark.title || '',
            isNavigatedAway: isUrlNavigatedAway(matchUrl, bookmark.url!)
          };

          const { newBindings, newByTab } = mergeBindingIntoLiveRefs(tabId, newBinding);

          await persistSession(newBindings, newByTab);
          await chrome.tabs.update(tabId, { active: true });
          if (unboundMatch.windowId) {
            try {
              await chrome.windows.update(unboundMatch.windowId, { focused: true });
            } catch {
              // ignore
            }
          }
          recordTabActivation(tabId);
          setActiveTabId(tabId, { explicitUserSwitch: true });
          void focusActiveMediaOrPageInTab(tabId, matchUrl);
          if (hasTextFragment(bookmark.url!)) {
            void scrollToHighlightInTab(tabId, bookmark.url!);
          }
          await refreshWindowTabs();
          return;
        }

        // If this is a Highlight Bookmark (`#:~:text=...`) and another bookmark on the same base page
        // already has an open tab in the window, reuse that open tab and jump directly to this highlight
        if (hasTextFragment(bookmark.url!)) {
          const sharedPageTab = orderedTabs.find(
            (t) =>
              typeof t.id === 'number' &&
              !closingTabIdsRef.current.has(t.id) &&
              !unpinnedTabIdsRef.current.has(t.id) &&
              !isArcticCommandTab(t) &&
              doesTabUrlMatchBookmark(getEffectiveTabUrl(t), bookmark.url!)
          );
          if (sharedPageTab && typeof sharedPageTab.id === 'number') {
            const tabId = sharedPageTab.id;
            const prevBoundBmId = liveBoundByTab[tabId];
            if (prevBoundBmId && prevBoundBmId !== bookmark.id) {
              await removePersistedBindings([prevBoundBmId]);
            }
            const matchUrl = getEffectiveTabUrl(sharedPageTab) || bookmark.url!;
            const newBinding: TabBinding = {
              bookmarkId: bookmark.id,
              tabId,
              windowId: sharedPageTab.windowId,
              originalUrl: bookmark.url!,
              currentUrl: matchUrl,
              currentTitle: sharedPageTab.title || bookmark.title || '',
              isNavigatedAway: false
            };
            const { newBindings, newByTab } = mergeBindingIntoLiveRefs(
              tabId,
              newBinding,
              prevBoundBmId
            );

            await persistSession(newBindings, newByTab);
            await chrome.tabs.update(tabId, { active: true });
            if (sharedPageTab.windowId) {
              try {
                await chrome.windows.update(sharedPageTab.windowId, { focused: true });
              } catch {
                // ignore
              }
            }
            recordTabActivation(tabId);
            setActiveTabId(tabId, { explicitUserSwitch: true });
            void focusActiveMediaOrPageInTab(tabId, matchUrl);
            void scrollToHighlightInTab(tabId, bookmark.url!);
            await refreshWindowTabs();
            return;
          }
        }

        // Otherwise, open a new tab and bind it
        creatingManualTabCountRef.current += 1;
        let createdTab: chrome.tabs.Tab;
        try {
          createdTab = await chrome.tabs.create({
            url: bookmark.url!,
            active: true
          });
        } catch (err) {
          console.warn('[Arctic] Could not open bookmark URL:', err);
          if (isFileUrl(bookmark.url!)) {
            await checkAndNotifyFileAccessNeeded(err);
          }
          return;
        } finally {
          creatingManualTabCountRef.current -= 1;
        }

        if (typeof createdTab.id === 'number') {
          const tabId = createdTab.id;
          unpinnedTabIdsRef.current.delete(tabId);
          unpinnedBookmarkIdsRef.current.delete(bookmark.id);
          const newBinding: TabBinding = {
            bookmarkId: bookmark.id,
            tabId,
            windowId: createdTab.windowId,
            originalUrl: bookmark.url!,
            currentUrl: bookmark.url!,
            currentTitle: bookmark.title || '',
            isNavigatedAway: false
          };

          const { newBindings, newByTab } = mergeBindingIntoLiveRefs(tabId, newBinding);

          await persistSession(newBindings, newByTab);
          recordTabActivation(tabId);
          setActiveTabId(tabId, { explicitUserSwitch: true });
          void focusActiveMediaOrPageInTab(tabId, bookmark.url!);
          await refreshWindowTabs();
        }
      })();

      pendingRowClicksByBookmarkIdRef.current.set(bookmark.id, task);
      try {
        await task;
      } finally {
        if (pendingRowClicksByBookmarkIdRef.current.get(bookmark.id) === task) {
          pendingRowClicksByBookmarkIdRef.current.delete(bookmark.id);
        }
      }
    },
    [checkAndNotifyFileAccessNeeded, persistSession, recordTabActivation, refreshWindowTabs, setActiveTabId]
  );

  /**
   * Favicon Click Handler for Bookmarks
   */
  const handleFaviconClick = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode, e?: React.MouseEvent) => {
      if (e) {
        e.stopPropagation();
      }
      if (!bookmark.url) return;
      blurSidebarActiveElementIfPointer();

      const existingBinding = bindingsByBookmarkIdRef.current[bookmark.id];

      if (existingBinding) {
        let tab: chrome.tabs.Tab | undefined;
        try {
          tab = await chrome.tabs.get(existingBinding.tabId);
        } catch {
          // Tab dead, fall through to handleRowClick
          tab = undefined;
        }

        if (tab) {
          const liveUrl = getEffectiveTabUrl(tab) || existingBinding.currentUrl || '';
          const isLocalFile = isFileUrl(bookmark.url) || isFileUrl(liveUrl);
          const needsUrlReset =
            existingBinding.isNavigatedAway ||
            isUrlNavigatedAway(liveUrl, bookmark.url) ||
            (isLocalFile && Boolean(liveUrl) && liveUrl !== bookmark.url);

          if (needsUrlReset) {
            if (hasRecentTabReset(existingBinding.tabId, bookmark.url)) {
              return;
            }
            markRecentTabReset(existingBinding.tabId, bookmark.url);
            try {
              await chrome.tabs.update(existingBinding.tabId, {
                url: bookmark.url,
                active: true
              });
              // Hash-only difference on a local file won't re-read from disk on tabs.update
              if (
                isLocalFile &&
                liveUrl !== bookmark.url &&
                normalizeUrl(liveUrl) === normalizeUrl(bookmark.url)
              ) {
                await chrome.tabs.reload(existingBinding.tabId, { bypassCache: true });
              }
            } catch (err) {
              recentTabResetRef.current.delete(existingBinding.tabId);
              const notified = isLocalFile ? await checkAndNotifyFileAccessNeeded(err) : false;
              if (!notified && !isExpectedTabNavigationError(err)) {
                console.warn('[Arctic] Could not reset tab URL:', err);
              }
              try {
                await chrome.tabs.update(existingBinding.tabId, { active: true });
              } catch {
                // ignore
              }
              return;
            }

            if (tab.windowId) {
              try {
                await chrome.windows.update(tab.windowId, { focused: true });
              } catch {
                // ignore
              }
            }

            const updatedBinding: TabBinding = {
              ...existingBinding,
              currentUrl: bookmark.url,
              isNavigatedAway: false
            };
            const nextBindings = {
              ...bindingsByBookmarkIdRef.current,
              [bookmark.id]: updatedBinding
            };
            const nextByTab = {
              ...bookmarkIdByTabIdRef.current
            };
            await persistSession(nextBindings, nextByTab);
            setActiveTabId(existingBinding.tabId, { explicitUserSwitch: true });
            void focusActiveMediaOrPageInTab(existingBinding.tabId, bookmark.url);
            await refreshWindowTabs();
            return;
          }
        }
      }

      await handleRowClick(bookmark);
    },
    [
      checkAndNotifyFileAccessNeeded,
      handleRowClick,
      hasRecentTabReset,
      markRecentTabReset,
      persistSession,
      refreshWindowTabs,
      setActiveTabId
    ]
  );

  /**
   * Quick Access Grid Tile Click
   */
  const handleQuickAccessClick = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode) => {
      if (!bookmark.url) return;
      blurSidebarActiveElementIfPointer();
      const binding = bindingsByBookmarkIdRef.current[bookmark.id];

      if (binding && binding.tabId === activeTabIdRef.current) {
        const liveTab = windowTabsRef.current.find((t) => t.id === binding.tabId);
        const liveUrl = getEffectiveTabUrl(liveTab) || binding.currentUrl || '';
        const isLocalFile = isFileUrl(bookmark.url) || isFileUrl(liveUrl);
        const needsUrlReset =
          binding.isNavigatedAway ||
          isUrlNavigatedAway(liveUrl, bookmark.url) ||
          (isLocalFile && Boolean(liveUrl) && liveUrl !== bookmark.url);

        if (needsUrlReset) {
          if (hasRecentTabReset(binding.tabId, bookmark.url)) {
            return;
          }
          markRecentTabReset(binding.tabId, bookmark.url);
          try {
            await chrome.tabs.update(binding.tabId, { url: bookmark.url, active: true });
            if (
              isLocalFile &&
              liveUrl !== bookmark.url &&
              normalizeUrl(liveUrl) === normalizeUrl(bookmark.url)
            ) {
              await chrome.tabs.reload(binding.tabId, { bypassCache: true });
            }
          } catch (err) {
            recentTabResetRef.current.delete(binding.tabId);
            const notified = isLocalFile ? await checkAndNotifyFileAccessNeeded(err) : false;
            if (!notified && !isExpectedTabNavigationError(err)) {
              console.warn('[Arctic] Could not reset Quick Access tab URL:', err);
            }
            return;
          }
          const updatedBinding: TabBinding = {
            ...binding,
            currentUrl: bookmark.url,
            isNavigatedAway: false
          };
          const nextBindings = {
            ...bindingsByBookmarkIdRef.current,
            [bookmark.id]: updatedBinding
          };
          const nextByTab = {
            ...bookmarkIdByTabIdRef.current
          };
          await persistSession(nextBindings, nextByTab);
          void focusActiveMediaOrPageInTab(binding.tabId, bookmark.url);
          await refreshWindowTabs();
          return;
        }
      }

      await handleRowClick(bookmark);
    },
    [
      checkAndNotifyFileAccessNeeded,
      handleRowClick,
      hasRecentTabReset,
      markRecentTabReset,
      persistSession,
      refreshWindowTabs
    ]
  );

  /**
   * Double click favicon/icon: reload the actual bookmarked page (not current navigated page)
   */
  const handleFaviconDoubleClick = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode, e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (!bookmark.url) return;
      blurSidebarActiveElementIfPointer();

      const existingBinding = bindingsByBookmarkIdRef.current[bookmark.id];
      if (existingBinding) {
        let tab: chrome.tabs.Tab | undefined;
        try {
          tab = await chrome.tabs.get(existingBinding.tabId);
        } catch {
          // Tab dead, fall through to handleRowClick
          tab = undefined;
        }

        if (tab) {
          const liveUrl = getEffectiveTabUrl(tab) || existingBinding.currentUrl || '';
          const isLocalFile = isFileUrl(bookmark.url) || isFileUrl(liveUrl);
          const needsUrlReset =
            existingBinding.isNavigatedAway ||
            isUrlNavigatedAway(liveUrl, bookmark.url) ||
            (isLocalFile && Boolean(liveUrl) && liveUrl !== bookmark.url);

          // If the first click of this double-click just initiated an identical reset navigation,
          // let that navigation finish instead of firing a competing chrome.tabs.update that aborts it.
          if (needsUrlReset && hasRecentTabReset(existingBinding.tabId, bookmark.url)) {
            return;
          }

          // Set optimistic loading state BEFORE awaiting reload/update so fast local HTML files
          // finishing before the promise resolves do not get stuck in 'loading'.
          const nextFavRev = (faviconRevByTabIdRef.current[existingBinding.tabId] || 0) + 1;
          faviconRevByTabIdRef.current[existingBinding.tabId] = nextFavRev;
          commitWindowTabs((prev) =>
            prev.map((t) =>
              t.id === existingBinding.tabId
                ? ({ ...t, status: 'loading', _faviconRev: nextFavRev } as TabWithFaviconMeta)
                : t
            )
          );

          try {
            if (needsUrlReset) {
              markRecentTabReset(existingBinding.tabId, bookmark.url);
              // Force navigate to original bookmark URL
              await chrome.tabs.update(existingBinding.tabId, {
                url: bookmark.url,
                active: true
              });
              if (
                isLocalFile &&
                liveUrl !== bookmark.url &&
                normalizeUrl(liveUrl) === normalizeUrl(bookmark.url)
              ) {
                await chrome.tabs.reload(existingBinding.tabId, { bypassCache: true });
              }
            } else {
              if (!tab.active) {
                await chrome.tabs.update(existingBinding.tabId, { active: true });
              }
              if (isLocalFile) {
                try {
                  await chrome.tabs.reload(existingBinding.tabId, { bypassCache: true });
                } catch (reloadErr) {
                  await chrome.tabs.update(existingBinding.tabId, {
                    url: bookmark.url,
                    active: true
                  });
                  void reloadErr;
                }
              } else {
                await chrome.tabs.reload(existingBinding.tabId);
              }
            }
          } catch (err) {
            if (needsUrlReset) {
              recentTabResetRef.current.delete(existingBinding.tabId);
            }
            await refreshWindowTabs();
            const notified = isLocalFile ? await checkAndNotifyFileAccessNeeded(err) : false;
            if (!notified && !isExpectedTabNavigationError(err)) {
              console.warn('[Arctic] Could not reset/reload bookmark tab:', err);
            }
            return;
          }

          if (tab.windowId) {
            try {
              await chrome.windows.update(tab.windowId, { focused: true });
            } catch {
              // ignore
            }
          }

          const updatedBinding: TabBinding = {
            ...existingBinding,
            currentUrl: bookmark.url,
            currentTitle: bookmark.title || bookmark.url,
            isNavigatedAway: false
          };
          const nextBindings = {
            ...bindingsByBookmarkIdRef.current,
            [bookmark.id]: updatedBinding
          };
          const nextByTab = {
            ...bookmarkIdByTabIdRef.current
          };
          await persistSession(nextBindings, nextByTab);
          setActiveTabId(existingBinding.tabId);
          void focusActiveMediaOrPageInTab(existingBinding.tabId, bookmark.url);
          return;
        }
      }

      await handleRowClick(bookmark);
    },
    [
      checkAndNotifyFileAccessNeeded,
      commitWindowTabs,
      handleRowClick,
      hasRecentTabReset,
      markRecentTabReset,
      persistSession,
      refreshWindowTabs,
      setActiveTabId
    ]
  );

  /**
   * Rename an open tab (sets custom tab title)
   */
  const renameOpenTab = useCallback(
    async (tabId: number, title: string) => {
      setCustomTabTitles((prev) => {
        const next = { ...prev, [tabId]: title };
        customTabTitlesRef.current = next;
        chrome.storage.session.set({ customTabTitles: next });
        return next;
      });

      commitWindowTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, title } : t))
      );
    },
    [commitWindowTabs]
  );

  /**
   * Update the original URL for a bookmark's binding.
   * When `syncCurrentUrl` is true (default), also sets `currentUrl = newUrl` and clears `isNavigatedAway`.
   * When `syncCurrentUrl` is false (e.g. editing saved URL without navigating), preserves `currentUrl`
   * and recalculates `isNavigatedAway`.
   */
  const updateBookmarkBindingUrl = useCallback(
    async (bookmarkId: string, newUrl: string, syncCurrentUrl = true) => {
      setBindingsByBookmarkId((prev) => {
        const existing = prev[bookmarkId];
        if (!existing) return prev;

        const nextCurrentUrl = syncCurrentUrl ? newUrl : existing.currentUrl;
        const updated: TabBinding = {
          ...existing,
          originalUrl: newUrl,
          currentUrl: nextCurrentUrl,
          isNavigatedAway: syncCurrentUrl ? false : isUrlNavigatedAway(nextCurrentUrl, newUrl)
        };

        const next = { ...prev, [bookmarkId]: updated };
        bindingsByBookmarkIdRef.current = next;
        void writeSessionBindingsPayload({ bindingsByBookmarkId: next }).catch(() => {});
        void upsertPersistedBindings({ [bookmarkId]: updated });
        return next;
      });
    },
    [writeSessionBindingsPayload]
  );

  const flushTabBindingsBootstrap = useCallback(() => {
    if (!enableBootstrap) return;
    persistSidebarBootstrap({
      windowId: currentWindowIdRef.current,
      activeTabId: activeTabIdRef.current,
      windowTabs: windowTabsRef.current,
      bindingsByBookmarkId: bindingsByBookmarkIdRef.current,
      bookmarkIdByTabId: bookmarkIdByTabIdRef.current,
      tabSpaceByTabId: tabSpaceByTabIdRef.current,
      customTabTitles: customTabTitlesRef.current
    });
  }, [enableBootstrap]);

  useEffect(() => {
    if (!enableBootstrap || !isInitialTabsLoaded || !hasCompletedLiveInitRef.current) return;
    const timer = setTimeout(() => {
      flushTabBindingsBootstrap();
    }, 150);
    return () => clearTimeout(timer);
  }, [
    enableBootstrap,
    isInitialTabsLoaded,
    activeTabId,
    windowTabs,
    bindingsByBookmarkId,
    bookmarkIdByTabId,
    tabSpaceByTabId,
    customTabTitles,
    flushTabBindingsBootstrap
  ]);

  return {
    flushTabBindingsBootstrap,
    bindingsByBookmarkId,
    bookmarkIdByTabId,
    tabsByTabId,
    activeTabId,
    suppressActiveTabAutoScroll,
    unpinnedTabs,
    isInitialTabsLoaded,
    tabSpaceByTabId,
    setTabSpace,
    moveTabsToSpace,
    closeSpaceUnpinnedTabs,
    reconcileTabsWithBookmarks,
    createNewTab,
    focusTab,
    getMostRecentTabIdForSpace,
    handleRowClick,
    handleFaviconClick,
    handleFaviconDoubleClick,
    handleQuickAccessClick,
    handleCloseTab,
    closeMultipleTabs,
    closeAllUnpinnedTabs,
    closeAllWindowTabs,
    pinTab,
    pinMultipleTabs,
    unpinBookmarkTab,
    duplicateTab,
    reloadTab,
    reloadActiveTab,
    stopLoadingActiveTab,
    isActiveTabLoading,
    activeTabUrl,
    activeTabTitle,
    navigateActiveTab,
    navigateTabById,
    goBackActiveTab,
    goForwardActiveTab,
    goBackInNewTab,
    reopenClosedTab,
    discardTab,
    discardAllBackgroundTabs,
    discardedTabsByTabId,
    moveOpenTab,
    moveOpenTabs,
    renameOpenTab,
    toggleMuteTab,
    autoArchiveInterval,
    setAutoArchiveInterval,
    updateBookmarkBindingUrl,
    fileAccessNoticeVisible,
    dismissFileAccessNotice,
    refreshBindings: loadSessionState,
    refreshWindowTabs
  };
}
