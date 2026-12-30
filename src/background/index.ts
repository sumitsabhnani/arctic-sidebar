import {
  doesTabUrlMatchBookmark,
  getEffectiveTabUrl,
  isAutoRenameableDocumentUrl,
  isFileUrl,
  isScratchpadUrl,
  isUntitledOrPlaceholderDocumentTitle,
  isUrlNavigatedAway,
  normalizeUrl,
  resolveDotNewRedirect,
  resolveUntitledDocumentTitleUpdate
} from '../sidepanel/utils/url';
import {
  collectBookmarkLeaves,
  fetchAllArcticBookmarkNodes,
  findMatchingUnboundTabForBookmark,
  getPersistedBindings,
  isArcticCommandTab,
  prunePersistedBindings,
  reconcileTabsAndBookmarksState,
  removePersistedBindings,
  upsertPersistedBindings
} from '../sidepanel/utils/reconcileBindings';
import {
  QUICK_ACCESS_FOLDER_NAME,
  type EdgeBookmarkNode,
  type EdgeFolderNode,
  type EdgeQuickAccessItem,
  type EdgeRailData,
  type EdgeSpaceNode,
  type EdgeTodayTabItem,
  type SessionState,
  type SpaceItem,
  type TabBinding,
  type TabReminder
} from '../types';
import {
  getStoredReminders,
  saveStoredReminders,
  sanitizeReminders,
  updateBadgeCount,
  REMINDERS_STORAGE_KEY
} from '../sidepanel/utils/reminderStorage';
import {
  focusActiveMediaOrPageInTab,
  isInjectableWebUrl
} from '../sidepanel/utils/tabPageFocus';
import { reconcileSyncedSpacesInBackground } from '../sidepanel/utils/spaceSync';
import {
  buildHighlightUrl,
  collectBookmarkSubtreeIds,
  formatHighlightBookmarkTitle,
  hasTextFragment,
  removeStoredHighlights,
  scrollToHighlightInTab,
  stripTextFragmentFromUrl,
  upsertStoredHighlight
} from '../sidepanel/utils/highlight';
import { translateTextWithGoogle } from '../sidepanel/utils/translate';
import { reconcileWhatsNewVersionState } from '../shared/whatsNew';
import { reconcileScratchpadStorageAndBookmark } from '../sidepanel/hooks/useScratchpad';
import { closeInactiveArcticCommandTabs } from '../sidepanel/hooks/useTabBindings';
import {
  MAX_FAVICON_DATA_URL_LENGTH,
  captureVerifiedTabFavicon,
  fetchRealChromeFaviconDataUrl,
  getCachedFaviconEntry,
  getFaviconCacheKey,
  hydrateFaviconCache,
  isSameSiteForFavicon,
  normalizeFaviconPageUrl,
  upsertCachedFaviconEntries
} from '../sidepanel/utils/faviconStore';

let sessionLock: Promise<void> = Promise.resolve();

function withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = sessionLock.then(fn, fn);
  sessionLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

// Configure side panel behavior on installation & startup
export async function handleInstalled(
  details?: chrome.runtime.InstalledDetails
): Promise<void> {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }

  // Track What's New baseline on install and flag unread indicator on extension updates
  await reconcileWhatsNewVersionState(details);

  // Ensure storage.session is accessible to extension contexts
  if (chrome.storage.session && 'setAccessLevel' in chrome.storage.session) {
    try {
      await chrome.storage.session.setAccessLevel({
        accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS'
      });
    } catch (err) {
      console.warn('[Arctic Background] Could not set session access level:', err);
    }
  }

  // Reconcile cross-machine synced space names before binding/script sync
  await reconcileSyncedSpacesInBackground();

  // Reconcile scratchpad backup bookmark & storage on install / update
  await reconcileScratchpadStorageAndBookmark();

  // Reconcile open/sleeping browser tabs with bookmarks across all Spaces
  await reconcileTabBindingsInBackground();

  // Sync side panel dock side & dynamic edge trigger / highlight pill content scripts
  await syncSidePanelLayoutSide();
  await syncEdgeTriggerContentScript(true);
  await syncHighlightPillContentScript(true);

  // Reconcile and schedule alarms on installation
  await reconcileReminders();
}

export async function handleStartup(): Promise<void> {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }

  // Reconcile What's New unread state if a newer release landed since last seen version
  await reconcileWhatsNewVersionState();

  // Ensure storage.session is accessible to extension contexts
  if (chrome.storage.session && 'setAccessLevel' in chrome.storage.session) {
    try {
      await chrome.storage.session.setAccessLevel({
        accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS'
      });
    } catch {
      // ignore
    }
  }

  // Reconcile cross-machine synced space names before binding/script sync
  await reconcileSyncedSpacesInBackground();

  // Reconcile scratchpad backup bookmark & storage on startup
  await reconcileScratchpadStorageAndBookmark();

  // Reconcile open/sleeping browser tabs with bookmarks across all Spaces
  await reconcileTabBindingsInBackground();

  // Sync side panel dock side & dynamic edge trigger / highlight pill content scripts
  await syncSidePanelLayoutSide();
  await syncEdgeTriggerContentScript(true, true);
  await syncHighlightPillContentScript(true, true);

  // Reconcile and schedule alarms on startup (clear ephemeral previous-session tabIds)
  await reconcileReminders({ clearEphemeralTabIds: true });
}

chrome.runtime.onInstalled.addListener(handleInstalled);
chrome.runtime.onStartup.addListener(handleStartup);

// Ensure action click & _execute_action keyboard shortcut always toggle the native Side Panel,
// even immediately after an unpacked extension reload before onInstalled/onStartup next runs.
if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
  Promise.resolve(chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })).catch(
    () => {}
  );
}

/**
 * Helper to fetch session state safely
 */
async function getSessionState(): Promise<SessionState> {
  try {
    const data = await chrome.storage.session.get([
      'bindingsByBookmarkId',
      'bookmarkIdByTabId',
      'unpinnedTabIds'
    ]);
    return {
      bindingsByBookmarkId: (data.bindingsByBookmarkId as Record<string, TabBinding>) || {},
      bookmarkIdByTabId: (data.bookmarkIdByTabId as Record<number, string>) || {},
      unpinnedTabIds: Array.isArray(data.unpinnedTabIds)
        ? (data.unpinnedTabIds as unknown[]).filter(
            (id): id is number => typeof id === 'number'
          )
        : []
    };
  } catch (err) {
    console.error('[Arctic Background] Error reading session state:', err);
    return {
      bindingsByBookmarkId: {},
      bookmarkIdByTabId: {},
      unpinnedTabIds: []
    };
  }
}

/**
 * Helper to persist session state
 */
async function saveSessionState(state: SessionState): Promise<void> {
  try {
    await chrome.storage.session.set({
      bindingsByBookmarkId: state.bindingsByBookmarkId,
      bookmarkIdByTabId: state.bookmarkIdByTabId
    });
  } catch (err) {
    console.error('[Arctic Background] Error saving session state:', err);
  }
}

/**
 * Reconciles open/sleeping tabs against bookmarks across all Spaces in background
 * (runs on browser startup, extension install/reload, and sleeping/session-restored tab arrival).
 */
export async function reconcileTabBindingsInBackground(): Promise<void> {
  if (!chrome.tabs?.query || !chrome.storage?.session) return;

  await withSessionLock(async () => {
    try {
      const [bookmarkNodes, allOpenTabs, session, persistedBindings] = await Promise.all([
        fetchAllArcticBookmarkNodes(),
        chrome.tabs.query({}),
        getSessionState(),
        getPersistedBindings()
      ]);

      let preferredWindowId: number | null = null;
      if (chrome.windows?.getCurrent) {
        try {
          const win = await chrome.windows.getCurrent();
          if (typeof win?.id === 'number') {
            preferredWindowId = win.id;
          }
        } catch {
          // ignore
        }
      }

      const result = reconcileTabsAndBookmarksState({
        bookmarkNodes,
        allOpenTabs,
        preferredWindowId,
        currentBindings: session.bindingsByBookmarkId,
        currentByTab: session.bookmarkIdByTabId,
        persistedBindings,
        excludedTabIds:
          session.unpinnedTabIds && session.unpinnedTabIds.length > 0
            ? new Set<number>(session.unpinnedTabIds)
            : undefined
      });

      if (result.changed) {
        await saveSessionState({
          bindingsByBookmarkId: result.bindingsByBookmarkId,
          bookmarkIdByTabId: result.bookmarkIdByTabId
        });
        await upsertPersistedBindings(result.bindingsByBookmarkId);
        scheduleEdgeItemsBroadcast();
      }

      const allLeaves = collectBookmarkLeaves(bookmarkNodes);
      await prunePersistedBindings({
        validBookmarkIds:
          allLeaves.length > 0 ? new Set(allLeaves.map((b) => b.id)) : undefined,
        activeBookmarkIds: new Set(Object.keys(result.bindingsByBookmarkId))
      });
    } catch (err) {
      console.warn('[Arctic Background] Error reconciling tab bindings:', err);
    }
  });
}

let backgroundReconcileQueued = false;
const pendingHighlightUrlByTabId = new Map<number, string>();
function scheduleBackgroundReconcile(): void {
  if (backgroundReconcileQueued) return;
  backgroundReconcileQueued = true;
  Promise.resolve().then(() => {
    backgroundReconcileQueued = false;
    void reconcileTabBindingsInBackground();
  });
}

/**
 * Handle tab removal: unbind closed tab from bookmark (preserving persistedBindings on browser/window close)
 */
export async function handleTabRemoved(
  tabId: number,
  removeInfo?: chrome.tabs.TabRemoveInfo
): Promise<void> {
  pendingHighlightUrlByTabId.delete(tabId);
  await withSessionLock(async () => {
    const session = await getSessionState();
    const bookmarkId = session.bookmarkIdByTabId[tabId];

    if (bookmarkId) {
      delete session.bookmarkIdByTabId[tabId];
      delete session.bindingsByBookmarkId[bookmarkId];
      await saveSessionState(session);
      if (!removeInfo?.isWindowClosing) {
        await removePersistedBindings([bookmarkId]);
      }
    }

    if (session.unpinnedTabIds && session.unpinnedTabIds.includes(tabId)) {
      try {
        await chrome.storage.session.set({
          unpinnedTabIds: session.unpinnedTabIds.filter((id) => id !== tabId)
        });
      } catch {
        // ignore
      }
    }

    if (chrome.storage?.session?.get && chrome.storage?.session?.set) {
      try {
        const data = await chrome.storage.session.get([
          'customTabTitles',
          'tabLastActivatedAt'
        ]);
        const sessionUpdates: Record<string, unknown> = {};
        const customTitles = data.customTabTitles as Record<number, string> | undefined;
        if (customTitles && customTitles[tabId] !== undefined) {
          const nextTitles = { ...customTitles };
          delete nextTitles[tabId];
          sessionUpdates.customTabTitles = nextTitles;
        }
        if (!removeInfo?.isWindowClosing) {
          const activatedAt = data.tabLastActivatedAt as Record<number, number> | undefined;
          if (activatedAt && activatedAt[tabId] !== undefined) {
            const nextActivated = { ...activatedAt };
            delete nextActivated[tabId];
            sessionUpdates.tabLastActivatedAt = nextActivated;
          }
        }
        if (Object.keys(sessionUpdates).length > 0) {
          await chrome.storage.session.set(sessionUpdates);
        }
      } catch {
        // ignore
      }
    }
  });

  if (!removeInfo?.isWindowClosing) {
    const openWinIds = await getStoredOpenWindowIds();
    const isSidePanelOpenInWin =
      typeof removeInfo?.windowId === 'number' && openWinIds.includes(removeInfo.windowId);

    if (!isSidePanelOpenInWin && chrome.storage?.local?.get && chrome.storage?.local?.set) {
      try {
        const local = await chrome.storage.local.get(['tabSpaceByTabId', 'tabOpenedAt']);
        const updates: Record<string, unknown> = {};
        const tabSpaces = local.tabSpaceByTabId as Record<number, string> | undefined;
        if (tabSpaces && tabSpaces[tabId] !== undefined) {
          const nextSpaces = { ...tabSpaces };
          delete nextSpaces[tabId];
          updates.tabSpaceByTabId = nextSpaces;
        }
        const tabOpenedAt = local.tabOpenedAt as Record<number, number> | undefined;
        if (tabOpenedAt && tabOpenedAt[tabId] !== undefined) {
          const nextOpened = { ...tabOpenedAt };
          delete nextOpened[tabId];
          updates.tabOpenedAt = nextOpened;
        }
        if (Object.keys(updates).length > 0) {
          await chrome.storage.local.set(updates);
        }
      } catch {
        // ignore
      }
    }

    scheduleEdgeItemsBroadcast(removeInfo?.windowId);
    await clearTabIdFromReminders(tabId);
  }
}

chrome.tabs.onRemoved.addListener(handleTabRemoved);

let backgroundLastActivationSeq = 0;

async function recordBackgroundTabActivation(tabId: number): Promise<void> {
  if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) return;
  try {
    const data = await chrome.storage.session.get(['tabLastActivatedAt']);
    const existing = (data.tabLastActivatedAt as Record<number, number> | undefined) || {};
    const now = Date.now();
    const stamped = now > backgroundLastActivationSeq ? now : backgroundLastActivationSeq + 1;
    backgroundLastActivationSeq = stamped;
    if ((existing[tabId] || 0) < stamped) {
      await chrome.storage.session.set({
        tabLastActivatedAt: { ...existing, [tabId]: stamped }
      });
    }
  } catch {
    // ignore
  }
}

/**
 * Handle tab activation: close any unfocused empty Arctic Command / New Tab pages in the window
 */
export async function handleTabActivated(
  activeInfo: chrome.tabs.TabActiveInfo
): Promise<void> {
  const [session, openWinIds] = await Promise.all([
    getSessionState(),
    getStoredOpenWindowIds()
  ]);
  const isSidePanelOpenInWin = openWinIds.includes(activeInfo.windowId);
  if (!isSidePanelOpenInWin) {
    await recordBackgroundTabActivation(activeInfo.tabId);
    await closeInactiveArcticCommandTabs(
      activeInfo.windowId,
      activeInfo.tabId,
      session.bookmarkIdByTabId
    );
  }
  scheduleEdgeItemsBroadcast(activeInfo.windowId);
}

if (chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(handleTabActivated);
}

/**
 * Handle active tab creation: close any previously open empty Arctic Command / New Tab pages
 * and reconcile session-restored sleeping tabs if created after startup.
 */
export async function handleTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  if (typeof tab.id === 'number') {
    const initialUrl = tab.pendingUrl || tab.url || '';
    if (hasTextFragment(initialUrl)) {
      pendingHighlightUrlByTabId.set(tab.id, initialUrl);
    }
  }
  if (tab.active && typeof tab.id === 'number' && typeof tab.windowId === 'number') {
    const session = await getSessionState();
    await closeInactiveArcticCommandTabs(
      tab.windowId,
      tab.id,
      session.bookmarkIdByTabId
    );
  }

  if (typeof tab.id === 'number' && chrome.storage?.local?.get && chrome.storage?.local?.set) {
    try {
      const openWinIds = await getStoredOpenWindowIds();
      const isSidePanelOpenInWin =
        typeof tab.windowId === 'number' && openWinIds.includes(tab.windowId);
      if (!isSidePanelOpenInWin) {
        const local = await chrome.storage.local.get([
          'activeSpaceId',
          'tabSpaceByTabId',
          'tabOpenedAt'
        ]);
        const activeSpaceId =
          typeof local.activeSpaceId === 'string' && local.activeSpaceId
            ? local.activeSpaceId
            : 'home';
        const existingSpaces = (local.tabSpaceByTabId as Record<number, string>) || {};
        const existingTimestamps = (local.tabOpenedAt as Record<number, number>) || {};
        const updates: Record<string, unknown> = {};
        if (!existingSpaces[tab.id]) {
          updates.tabSpaceByTabId = { ...existingSpaces, [tab.id]: activeSpaceId };
        }
        if (!existingTimestamps[tab.id]) {
          updates.tabOpenedAt = { ...existingTimestamps, [tab.id]: Date.now() };
        }
        if (Object.keys(updates).length > 0) {
          await chrome.storage.local.set(updates);
        }
      }
    } catch {
      // ignore
    }
  }

  if (
    typeof tab.id === 'number' &&
    Boolean(tab.discarded) &&
    tab.openerTabId === undefined &&
    !isArcticCommandTab(tab) &&
    Boolean(getEffectiveTabUrl(tab))
  ) {
    scheduleBackgroundReconcile();
  }

  scheduleEdgeItemsBroadcast(tab.windowId);
}

if (chrome.tabs && chrome.tabs.onCreated) {
  chrome.tabs.onCreated.addListener(handleTabCreated);
}

/**
 * Handle tab replacement (e.g. Chrome sleeping/discarded tab wake or prerendering swap)
 */
export async function handleTabReplaced(
  addedTabId: number,
  removedTabId: number
): Promise<void> {
  if (addedTabId === removedTabId) return;

  await withSessionLock(async () => {
    const session = await getSessionState();
    const bookmarkId = session.bookmarkIdByTabId[removedTabId];

    if (bookmarkId) {
      const existingBinding = session.bindingsByBookmarkId[bookmarkId];
      if (existingBinding) {
        existingBinding.tabId = addedTabId;
      }
      delete session.bookmarkIdByTabId[removedTabId];
      session.bookmarkIdByTabId[addedTabId] = bookmarkId;
      await saveSessionState(session);
    }

    if (session.unpinnedTabIds && session.unpinnedTabIds.includes(removedTabId)) {
      try {
        const nextUnpinned = Array.from(
          new Set(
            session.unpinnedTabIds.map((id) => (id === removedTabId ? addedTabId : id))
          )
        );
        await chrome.storage.session.set({ unpinnedTabIds: nextUnpinned });
      } catch {
        // ignore
      }
    }

    if (chrome.storage?.session?.get && chrome.storage?.session?.set) {
      try {
        const data = await chrome.storage.session.get([
          'customTabTitles',
          'tabLastActivatedAt'
        ]);
        const sessionUpdates: Record<string, unknown> = {};
        const customTitles = data.customTabTitles as Record<number, string> | undefined;
        if (customTitles && customTitles[removedTabId] !== undefined) {
          const nextTitles = { ...customTitles, [addedTabId]: customTitles[removedTabId] };
          delete nextTitles[removedTabId];
          sessionUpdates.customTabTitles = nextTitles;
        }
        const activatedAt = data.tabLastActivatedAt as Record<number, number> | undefined;
        if (activatedAt && activatedAt[removedTabId] !== undefined) {
          const nextActivated = {
            ...activatedAt,
            [addedTabId]: activatedAt[removedTabId]
          };
          delete nextActivated[removedTabId];
          sessionUpdates.tabLastActivatedAt = nextActivated;
        }
        if (Object.keys(sessionUpdates).length > 0) {
          await chrome.storage.session.set(sessionUpdates);
        }
      } catch {
        // ignore
      }
    }

    if (chrome.storage?.local?.get && chrome.storage?.local?.set) {
      try {
        const local = await chrome.storage.local.get(['tabSpaceByTabId', 'tabOpenedAt']);
        const updates: Record<string, unknown> = {};

        const tabSpaces = local.tabSpaceByTabId as Record<number, string> | undefined;
        if (tabSpaces && tabSpaces[removedTabId]) {
          const nextSpaces = { ...tabSpaces, [addedTabId]: tabSpaces[removedTabId] };
          delete nextSpaces[removedTabId];
          updates.tabSpaceByTabId = nextSpaces;
        }

        const tabOpenedAt = local.tabOpenedAt as Record<number, number> | undefined;
        if (tabOpenedAt && tabOpenedAt[removedTabId]) {
          const nextTimestamps = { ...tabOpenedAt, [addedTabId]: tabOpenedAt[removedTabId] };
          delete nextTimestamps[removedTabId];
          updates.tabOpenedAt = nextTimestamps;
        }

        if (Object.keys(updates).length > 0) {
          await chrome.storage.local.set(updates);
        }
      } catch {
        // ignore
      }
    }
  });

  await migrateTabIdInReminders(removedTabId, addedTabId);
}

chrome.tabs.onReplaced.addListener(handleTabReplaced);

const checkedUntitledDocBookmarkKeys = new Set<string>();

/**
 * Handle tab navigation & status update
 */
export async function handleTabUpdated(
  tabId: number,
  changeInfo: chrome.tabs.TabChangeInfo,
  tab: chrome.tabs.Tab
): Promise<void> {
  if (
    !changeInfo.url &&
    changeInfo.status !== 'complete' &&
    !changeInfo.title &&
    !changeInfo.favIconUrl &&
    changeInfo.discarded === undefined &&
    changeInfo.audible === undefined &&
    !changeInfo.mutedInfo &&
    !tab.pendingUrl
  ) {
    return;
  }

  const incomingUrl = changeInfo.url || tab.pendingUrl || tab.url || '';
  if (hasTextFragment(incomingUrl)) {
    pendingHighlightUrlByTabId.set(tabId, incomingUrl);
    // Same-document hash/fragment navigation on an already-loaded tab
    if (changeInfo.url && tab.status === 'complete' && !changeInfo.status) {
      void scrollToHighlightInTab(tabId, incomingUrl);
    }
  }

  await withSessionLock(async () => {
    const session = await getSessionState();
    const bookmarkId = session.bookmarkIdByTabId[tabId];
    const binding = bookmarkId ? session.bindingsByBookmarkId[bookmarkId] : undefined;

    if (changeInfo.status === 'complete') {
      const pendingHlUrl =
        pendingHighlightUrlByTabId.get(tabId) ||
        (hasTextFragment(incomingUrl) ? incomingUrl : undefined) ||
        (binding && hasTextFragment(binding.originalUrl) && !binding.isNavigatedAway
          ? binding.originalUrl
          : undefined);
      if (pendingHlUrl) {
        pendingHighlightUrlByTabId.delete(tabId);
        void scrollToHighlightInTab(tabId, pendingHlUrl);
      }
    }

    const tabForFaviconCapture: chrome.tabs.Tab = {
      ...tab,
      ...(changeInfo.url ? { url: changeInfo.url } : {}),
      ...(changeInfo.favIconUrl ? { favIconUrl: changeInfo.favIconUrl } : {})
    };

    if (!bookmarkId) {
      if (
        Boolean(tab.discarded) &&
        tab.openerTabId === undefined &&
        !isArcticCommandTab(tab) &&
        Boolean(changeInfo.url || getEffectiveTabUrl(tab))
      ) {
        scheduleBackgroundReconcile();
      }
      if (changeInfo.favIconUrl || changeInfo.status === 'complete') {
        void captureVerifiedTabFavicon(tabForFaviconCapture, undefined, { size: 32 }).then(
          (dataUrl) => {
            if (dataUrl) {
              scheduleEdgeItemsBroadcast(tab.windowId);
            }
          }
        );
      }
      scheduleEdgeItemsBroadcast(tab.windowId);
      return;
    }

    if (!binding) return;

    let hasChanged = false;
    const effectiveUrl = changeInfo.url || getEffectiveTabUrl(tab);
    const nextTitle = changeInfo.title || tab.title;

    if (effectiveUrl) {
      const dotNewRedirect = resolveDotNewRedirect(
        binding.originalUrl,
        effectiveUrl,
        nextTitle
      );
      if (dotNewRedirect) {
        binding.originalUrl = dotNewRedirect.nextOriginalUrl;
        binding.currentUrl = effectiveUrl;
        binding.isNavigatedAway = false;
        hasChanged = true;
        checkedUntitledDocBookmarkKeys.delete(`${bookmarkId}:${dotNewRedirect.nextOriginalUrl}`);

        const openWinIds = await getStoredOpenWindowIds();
        if (openWinIds.length === 0 && chrome.bookmarks?.update) {
          chrome.bookmarks
            .update(bookmarkId, {
              url: dotNewRedirect.nextOriginalUrl,
              ...(dotNewRedirect.bookmarkTitleUpdate
                ? { title: dotNewRedirect.bookmarkTitleUpdate }
                : {})
            })
            .catch(() => {});
        }
      } else {
        if (effectiveUrl !== binding.currentUrl) {
          binding.currentUrl = effectiveUrl;
          binding.isNavigatedAway = isUrlNavigatedAway(effectiveUrl, binding.originalUrl);
          hasChanged = true;
        }

        const untitledKey = `${bookmarkId}:${binding.originalUrl}`;
        if (
          nextTitle &&
          !checkedUntitledDocBookmarkKeys.has(untitledKey) &&
          isAutoRenameableDocumentUrl(binding.originalUrl) &&
          doesTabUrlMatchBookmark(effectiveUrl, binding.originalUrl) &&
          !isUntitledOrPlaceholderDocumentTitle(nextTitle)
        ) {
          const openWinIds = await getStoredOpenWindowIds();
          if (openWinIds.length === 0 && chrome.bookmarks?.get && chrome.bookmarks?.update) {
            checkedUntitledDocBookmarkKeys.add(untitledKey);
            try {
              const nodes = await chrome.bookmarks.get(bookmarkId);
              const bm = Array.isArray(nodes) ? nodes[0] : undefined;
              const titleUpdate = resolveUntitledDocumentTitleUpdate(
                bm?.title,
                binding.originalUrl,
                effectiveUrl,
                nextTitle
              );
              if (titleUpdate) {
                await chrome.bookmarks.update(bookmarkId, { title: titleUpdate });
              }
            } catch {
              // ignore if bookmark no longer exists
            }
          }
        }
      }
    }

    if (nextTitle && nextTitle !== binding.currentTitle) {
      binding.currentTitle = nextTitle;
      hasChanged = true;
    }

    if (changeInfo.favIconUrl || changeInfo.status === 'complete') {
      void captureVerifiedTabFavicon(tabForFaviconCapture, binding.originalUrl, {
        size: 32
      }).then((dataUrl) => {
        if (dataUrl) {
          scheduleEdgeItemsBroadcast(tab.windowId);
        }
      });
    }

    if (hasChanged) {
      session.bindingsByBookmarkId[bookmarkId] = binding;
      await saveSessionState(session);
      await upsertPersistedBindings({ [bookmarkId]: binding });
      scheduleEdgeItemsBroadcast(tab.windowId);
    } else if (changeInfo.favIconUrl || changeInfo.status === 'complete') {
      scheduleEdgeItemsBroadcast(tab.windowId);
    }
  });
}

chrome.tabs.onUpdated.addListener(handleTabUpdated);

/* -------------------------------------------------------------
   TAB REMINDERS SERVICE WORKER LIFECYCLE (chrome.alarms)
   ------------------------------------------------------------- */

let alarmLock: Promise<void> = Promise.resolve();
const recentlyNotified = new Map<string, number>();

function withAlarmLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = alarmLock.then(fn, fn);
  alarmLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function doesReminderMatchTabUrl(tab: chrome.tabs.Tab, reminderUrl: string): boolean {
  const effectiveUrl = getEffectiveTabUrl(tab);
  if (!effectiveUrl || !reminderUrl) return false;
  return (
    normalizeUrl(effectiveUrl) === normalizeUrl(reminderUrl) ||
    doesTabUrlMatchBookmark(effectiveUrl, reminderUrl)
  );
}

async function clearTabIdFromReminders(tabId: number): Promise<void> {
  await withAlarmLock(async () => {
    try {
      const reminders = await getStoredReminders();
      let changed = false;
      for (const r of reminders) {
        if (r.tabId === tabId) {
          delete r.tabId;
          changed = true;
        }
      }
      if (changed) {
        await saveStoredReminders(reminders);
      }
    } catch {
      // ignore
    }
  });
}

async function migrateTabIdInReminders(removedTabId: number, addedTabId: number): Promise<void> {
  await withAlarmLock(async () => {
    try {
      const reminders = await getStoredReminders();
      let changed = false;
      for (const r of reminders) {
        if (r.tabId === removedTabId) {
          r.tabId = addedTabId;
          changed = true;
        }
      }
      if (changed) {
        await saveStoredReminders(reminders);
      }
    } catch {
      // ignore
    }
  });
}

async function removeRemindersForBookmarks(bookmarkIds: string[]): Promise<void> {
  if (bookmarkIds.length === 0) return;
  const removedSet = new Set(bookmarkIds);
  await withAlarmLock(async () => {
    try {
      const reminders = await getStoredReminders();
      const removedReminders: TabReminder[] = [];
      const keptReminders: TabReminder[] = [];

      for (const r of reminders) {
        if (r.targetType === 'bookmark' && r.bookmarkId && removedSet.has(r.bookmarkId)) {
          removedReminders.push(r);
        } else {
          keptReminders.push(r);
        }
      }

      if (removedReminders.length === 0) return;

      for (const r of removedReminders) {
        if (chrome.alarms && chrome.alarms.clear) {
          try {
            await chrome.alarms.clear(`reminder:${r.id}`);
          } catch {
            // ignore
          }
        }
        if (chrome.notifications && chrome.notifications.clear) {
          try {
            await chrome.notifications.clear(`notif:${r.id}`);
          } catch {
            // ignore
          }
        }
      }

      await saveStoredReminders(keptReminders);
      await updateBadgeCount(keptReminders);
    } catch (err) {
      console.warn('[Arctic Background] Error cleaning up reminders for removed bookmarks:', err);
    }
  });
}

async function syncReminderAlarms(reminders: TabReminder[]): Promise<void> {
  const now = Date.now();
  const activeScheduledIds = new Set<string>();

  for (const reminder of reminders) {
    if (reminder.status === 'scheduled' && reminder.triggerAt > now) {
      activeScheduledIds.add(reminder.id);
      if (chrome.alarms && chrome.alarms.create) {
        try {
          await chrome.alarms.create(`reminder:${reminder.id}`, { when: reminder.triggerAt });
        } catch {
          // ignore
        }
      }
    }
  }

  if (chrome.alarms && typeof chrome.alarms.getAll === 'function' && chrome.alarms.clear) {
    try {
      const existingAlarms = await chrome.alarms.getAll();
      for (const alarm of existingAlarms) {
        if (alarm.name && alarm.name.startsWith('reminder:')) {
          const id = alarm.name.slice('reminder:'.length);
          if (!activeScheduledIds.has(id)) {
            await chrome.alarms.clear(alarm.name);
          }
        }
      }
    } catch {
      // ignore
    }
  }
}

/**
 * Trigger native browser notification for a due/overdue reminder
 */
export async function showReminderNotification(reminder: TabReminder): Promise<void> {
  const lastNotified = recentlyNotified.get(reminder.id);
  const now = Date.now();
  if (lastNotified && now - lastNotified < 10000) {
    // Already notified within the last 10 seconds, avoid duplicate notification
    return;
  }
  recentlyNotified.set(reminder.id, now);
  if (recentlyNotified.size > 100) {
    for (const [id, time] of recentlyNotified.entries()) {
      if (now - time > 60000) recentlyNotified.delete(id);
    }
  }

  if (!chrome.notifications || !chrome.notifications.create) return;
  try {
    await chrome.notifications.create(`notif:${reminder.id}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: `Reminder: ${reminder.title || reminder.url || 'Saved Tab'}`,
      message: reminder.note || 'Time to check this tab',
      priority: 2,
      requireInteraction: true,
      buttons: [
        { title: 'Open Tab' },
        { title: 'Dismiss' }
      ]
    });
  } catch (err) {
    console.error('[Arctic Background] Failed to create notification:', err);
  }
}

/**
 * Handle Alarm Trigger: mark status 'fired', display notification, update badge
 * Safely serialized via withAlarmLock mutex to prevent read-modify-write race conditions,
 * and batches all simultaneous/due reminders together.
 */
export async function handleAlarmTrigger(alarm: chrome.alarms.Alarm): Promise<void> {
  if (!alarm.name || !alarm.name.startsWith('reminder:')) return;
  const reminderId = alarm.name.slice('reminder:'.length);

  await withAlarmLock(async () => {
    try {
      const reminders = await getStoredReminders();
      const now = Date.now();
      const dueToNotify: TabReminder[] = [];
      let hasUpdates = false;

      for (const r of reminders) {
        const isTarget = r.id === reminderId;
        const isDue = r.status === 'scheduled' && r.triggerAt <= now + 2000;

        if (isDue) {
          r.status = 'fired';
          hasUpdates = true;
          dueToNotify.push(r);
        } else if (isTarget && r.status === 'fired') {
          dueToNotify.push(r);
        }
      }

      if (hasUpdates) {
        await saveStoredReminders(reminders);
        await updateBadgeCount(reminders);
      }

      for (const r of dueToNotify) {
        await showReminderNotification(r);
      }
    } catch (err) {
      console.error('[Arctic Background] Error handling alarm trigger:', err);
    }
  });
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener(handleAlarmTrigger);
}

/**
 * Handle Notification Clicks: Focus or open tab, remove reminder, clear notification
 */
export async function handleNotificationOpenTab(reminderId: string): Promise<void> {
  let openedOrNotFound = true;

  try {
    const reminders = await getStoredReminders();
    const reminder = reminders.find((r) => r.id === reminderId);

    if (reminder) {
      openedOrNotFound = false;
      const tabs = await chrome.tabs.query({});

      // Priority 1: matching tabId whose URL is still compatible (or empty while loading)
      let matchingTab = tabs.find((t) => {
        if (typeof reminder.tabId !== 'number' || t.id !== reminder.tabId) return false;
        const effectiveUrl = getEffectiveTabUrl(t);
        return !effectiveUrl || doesReminderMatchTabUrl(t, reminder.url);
      });

      // Priority 2: any open tab matching the reminder's URL (including sleeping/redirected tabs)
      if (!matchingTab) {
        matchingTab = tabs.find((t) => doesReminderMatchTabUrl(t, reminder.url));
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
          openedOrNotFound = true;
        } catch {
          // Tab may have closed mid-flight; fall back to creating a new tab
          if (reminder.url) {
            await chrome.tabs.create({ url: reminder.url, active: true });
            openedOrNotFound = true;
          }
        }
      } else if (reminder.url) {
        await chrome.tabs.create({ url: reminder.url, active: true });
        openedOrNotFound = true;
      } else {
        openedOrNotFound = true;
      }
    }
  } catch (err) {
    console.warn('[Arctic Background] Could not focus/open tab for reminder:', err);
  }

  if (openedOrNotFound) {
    await handleNotificationDismiss(reminderId);
  }
}

/**
 * Dismiss Notification: Remove from storage, clear alarm & notification, update badge
 */
export async function handleNotificationDismiss(reminderId: string): Promise<void> {
  await withAlarmLock(async () => {
    try {
      const notifId = `notif:${reminderId}`;
      if (chrome.notifications && chrome.notifications.clear) {
        try {
          await chrome.notifications.clear(notifId);
        } catch {
          // ignore
        }
      }

      if (chrome.alarms && chrome.alarms.clear) {
        try {
          await chrome.alarms.clear(`reminder:${reminderId}`);
        } catch {
          // ignore
        }
      }

      const reminders = await getStoredReminders();
      const filtered = reminders.filter((r) => r.id !== reminderId);
      if (filtered.length !== reminders.length) {
        await saveStoredReminders(filtered);
      }
      await updateBadgeCount(filtered);
    } catch (err) {
      console.error('[Arctic Background] Error dismissing reminder:', err);
    }
  });
}

if (chrome.notifications) {
  if (chrome.notifications.onButtonClicked) {
    chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
      if (notificationId.startsWith('notif:')) {
        const reminderId = notificationId.slice('notif:'.length);
        if (buttonIndex === 0) {
          await handleNotificationOpenTab(reminderId);
        } else {
          await handleNotificationDismiss(reminderId);
        }
      }
    });
  }

  if (chrome.notifications.onClicked) {
    chrome.notifications.onClicked.addListener(async (notificationId) => {
      if (notificationId.startsWith('notif:')) {
        const reminderId = notificationId.slice('notif:'.length);
        await handleNotificationOpenTab(reminderId);
      }
    });
  }
}

/**
 * Startup & Wake Reconciliation: Check scheduled reminders; fire if overdue,
 * ensure future alarms exist, prune orphaned alarms, and optionally clear stale session tabIds.
 */
export async function reconcileReminders(options?: {
  clearEphemeralTabIds?: boolean;
}): Promise<void> {
  await withAlarmLock(async () => {
    try {
      const reminders = await getStoredReminders();
      let hasChanges = false;
      const now = Date.now();
      const dueToNotify: TabReminder[] = [];

      for (const reminder of reminders) {
        if (options?.clearEphemeralTabIds && typeof reminder.tabId === 'number') {
          delete reminder.tabId;
          hasChanges = true;
        }
        if (reminder.status === 'scheduled' && reminder.triggerAt <= now) {
          reminder.status = 'fired';
          hasChanges = true;
          dueToNotify.push(reminder);
        }
      }

      await syncReminderAlarms(reminders);

      if (hasChanges) {
        await saveStoredReminders(reminders);
      }
      await updateBadgeCount(reminders);

      for (const reminder of dueToNotify) {
        await showReminderNotification(reminder);
      }
    } catch (err) {
      console.error('[Arctic Background] Error reconciling reminders:', err);
    }
  });
}

// Keep badge count, synced alarms, and edge trigger registration synced when storage changes
if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' || areaName === 'local') {
      if (changes[REMINDERS_STORAGE_KEY]) {
        const newReminders = sanitizeReminders(changes[REMINDERS_STORAGE_KEY].newValue);
        void updateBadgeCount(newReminders);
        if (areaName === 'sync') {
          void withAlarmLock(async () => {
            await syncReminderAlarms(newReminders);
          });
        }
      }
    }
    if (areaName === 'local' && changes.edgeTriggerEnabled !== undefined) {
      const enabled = Boolean(changes.edgeTriggerEnabled.newValue);
      void syncEdgeTriggerContentScript(enabled);
    }
    if (areaName === 'local' && changes.highlightPillEnabled !== undefined) {
      const enabled = changes.highlightPillEnabled.newValue !== false;
      void syncHighlightPillContentScript(enabled);
    }
    if (
      areaName === 'sync' &&
      (changes.spaces !== undefined || changes.spacesUpdatedAt !== undefined) &&
      sidePanelPorts.size === 0
    ) {
      void reconcileSyncedSpacesInBackground();
    }
    if (
      areaName === 'local' &&
      (changes.activeSpaceId !== undefined ||
        changes.spaces !== undefined ||
        changes.tabSpaceByTabId !== undefined ||
        changes.quickAccessFolderId !== undefined ||
        changes.workspaceFolderId !== undefined)
    ) {
      scheduleEdgeItemsBroadcast();
    }
    if (
      areaName === 'session' &&
      (changes.bindingsByBookmarkId !== undefined ||
        changes.bookmarkIdByTabId !== undefined ||
        changes.customTabTitles !== undefined)
    ) {
      scheduleEdgeItemsBroadcast();
    }
  });
}

/* -------------------------------------------------------------
   EDGE TRIGGER & SIDE PANEL VISIBILITY TRACKING
   ------------------------------------------------------------- */

export const EDGE_TRIGGER_SCRIPT_ID = 'arctic-edge-trigger';
export const HIGHLIGHT_PILL_SCRIPT_ID = 'arctic-highlight-pill';
export const EDGE_TRIGGER_ORIGINS = ['http://*/*', 'https://*/*'];
const SIDEPANEL_PORT_NAME = 'arctic-sidepanel';

// Ensure session storage is always accessible to content scripts even after SW wake/reload
if (chrome.storage?.session && 'setAccessLevel' in chrome.storage.session) {
  chrome.storage.session
    .setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' })
    .catch(() => {});
}

const sidePanelPorts = new Map<chrome.runtime.Port, number>();
const closingGuardUntilByWindow = new Map<number, number>();
const openingGuardUntilByWindow = new Map<number, number>();
const recentlyCollapsedAtByWindow = new Map<number, number>();
let visibilityLock: Promise<void> = Promise.resolve();
let scriptSyncLock: Promise<void> = Promise.resolve();
let edgeBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
const pendingEdgeBroadcastWinIds = new Set<number | 'ALL'>();

function getCachedFaviconDataUrl(pageUrl: string, boundTab?: chrome.tabs.Tab): string {
  if (!pageUrl) return '';
  const cachedForPage = getCachedFaviconEntry(pageUrl);
  if (cachedForPage?.dataUrl) {
    return cachedForPage.dataUrl;
  }

  const effectiveTabUrl = boundTab ? getEffectiveTabUrl(boundTab) || boundTab.url || '' : '';
  const tabMatchesSite =
    Boolean(effectiveTabUrl) && isSameSiteForFavicon(effectiveTabUrl, pageUrl);

  if (tabMatchesSite) {
    const cachedForTab = getCachedFaviconEntry(effectiveTabUrl);
    if (cachedForTab?.dataUrl) {
      return cachedForTab.dataUrl;
    }
  }

  const boundTabFavIconUrl = boundTab?.favIconUrl;
  if (
    boundTabFavIconUrl &&
    boundTabFavIconUrl.startsWith('data:image/') &&
    boundTabFavIconUrl.length <= MAX_FAVICON_DATA_URL_LENGTH &&
    (!effectiveTabUrl || tabMatchesSite)
  ) {
    const pageKey = getFaviconCacheKey(pageUrl);
    if (pageKey) {
      void upsertCachedFaviconEntries({
        [pageKey]: {
          dataUrl: boundTabFavIconUrl,
          iconUrl: boundTabFavIconUrl,
          pageUrl: normalizeFaviconPageUrl(pageUrl),
          updatedAt: Date.now()
        }
      });
    }
    return boundTabFavIconUrl;
  }

  return '';
}

async function resolveFaviconDataUrl(
  pageUrl: string,
  boundTab?: chrome.tabs.Tab
): Promise<string> {
  if (!pageUrl) return '';
  await hydrateFaviconCache();

  const warm = getCachedFaviconDataUrl(pageUrl, boundTab);
  if (warm) return warm;

  const effectiveTabUrl = boundTab ? getEffectiveTabUrl(boundTab) || boundTab.url || '' : '';
  const tabMatchesSite =
    Boolean(effectiveTabUrl) && isSameSiteForFavicon(effectiveTabUrl, pageUrl);

  const candidatePageUrls: string[] = [];
  if (tabMatchesSite && effectiveTabUrl) {
    candidatePageUrls.push(effectiveTabUrl);
  }
  candidatePageUrls.push(pageUrl);

  const seenNormalized = new Set<string>();
  for (const candidate of candidatePageUrls) {
    const normalized = normalizeFaviconPageUrl(candidate);
    if (!normalized || seenNormalized.has(normalized)) continue;
    seenNormalized.add(normalized);

    const dataUrl = await fetchRealChromeFaviconDataUrl(normalized, 32);
    if (dataUrl) {
      const now = Date.now();
      const updates: Record<string, { dataUrl: string; pageUrl: string; updatedAt: number }> = {};
      const pageKey = getFaviconCacheKey(pageUrl);
      if (pageKey) {
        updates[pageKey] = {
          dataUrl,
          pageUrl: normalizeFaviconPageUrl(pageUrl),
          updatedAt: now
        };
      }
      if (tabMatchesSite && effectiveTabUrl) {
        const tabKey = getFaviconCacheKey(effectiveTabUrl);
        if (tabKey && tabKey !== pageKey) {
          updates[tabKey] = {
            dataUrl,
            pageUrl: normalizeFaviconPageUrl(effectiveTabUrl),
            updatedAt: now
          };
        }
      }
      if (Object.keys(updates).length > 0) {
        void upsertCachedFaviconEntries(updates);
      }
      return dataUrl;
    }
  }

  return '';
}

function isExcludedInternalBookmarkNode(node: chrome.bookmarks.BookmarkTreeNode): boolean {
  if (isScratchpadUrl(node.url)) return true;
  if (node.title === 'Scratchpad Backup') return true;
  if (!node.url && node.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()) {
    return true;
  }
  return false;
}

async function resolveActiveSpaceBookmarkTrees(): Promise<{
  qaBookmarks: chrome.bookmarks.BookmarkTreeNode[];
  spaceNodes: chrome.bookmarks.BookmarkTreeNode[];
  spaceName: string;
  activeSpaceId: string;
  tabSpaceByTabId: Record<number, string>;
}> {
  let activeSpaceId = 'home';
  let spaceName = 'Home';
  let tabSpaceByTabId: Record<number, string> = {};

  try {
    const local = chrome.storage?.local?.get
      ? await chrome.storage.local.get([
          'spaces',
          'activeSpaceId',
          'tabSpaceByTabId',
          'quickAccessFolderId',
          'workspaceFolderId'
        ])
      : {};
    const spaces = Array.isArray(local.spaces) ? (local.spaces as SpaceItem[]) : [];
    const rawActiveSpaceId =
      typeof local.activeSpaceId === 'string' && local.activeSpaceId
        ? local.activeSpaceId
        : 'home';
    const activeSpace = spaces.find((s) => s.id === rawActiveSpaceId) || spaces[0];
    activeSpaceId = activeSpace?.id || rawActiveSpaceId || 'home';
    spaceName = activeSpace?.name || 'Home';
    if (local.tabSpaceByTabId && typeof local.tabSpaceByTabId === 'object') {
      tabSpaceByTabId = local.tabSpaceByTabId as Record<number, string>;
    }

    if (!chrome.bookmarks) {
      return { qaBookmarks: [], spaceNodes: [], spaceName, activeSpaceId, tabSpaceByTabId };
    }

    const candidateSpaceFolderId =
      activeSpace?.folderId ||
      ((!activeSpace || activeSpace.id === 'home') && typeof local.workspaceFolderId === 'string'
        ? local.workspaceFolderId
        : '');

    const candidateQaFolderIds: string[] = [];
    if ((!activeSpace || activeSpace.id === 'home') && typeof local.quickAccessFolderId === 'string') {
      candidateQaFolderIds.push(local.quickAccessFolderId);
    }
    if (activeSpace?.quickAccessFolderId && !candidateQaFolderIds.includes(activeSpace.quickAccessFolderId)) {
      candidateQaFolderIds.push(activeSpace.quickAccessFolderId);
    }

    let spaceTreeNode: chrome.bookmarks.BookmarkTreeNode | undefined;
    if (candidateSpaceFolderId && chrome.bookmarks.getSubTree) {
      try {
        const [sub] = await chrome.bookmarks.getSubTree(candidateSpaceFolderId);
        if (sub) spaceTreeNode = sub;
      } catch {
        // Folder may have been moved/deleted; fall back to full tree lookup below
      }
    }

    let arcticRoot: chrome.bookmarks.BookmarkTreeNode | undefined;
    if (!spaceTreeNode && chrome.bookmarks.getTree) {
      try {
        const tree = await chrome.bookmarks.getTree();
        const root = tree[0];
        const other =
          root?.children?.find((c) => c.id === '2' || c.title.toLowerCase().includes('other')) ||
          root?.children?.[1] ||
          root?.children?.[0];
        arcticRoot = other?.children?.find(
          (c) =>
            !c.url &&
            (c.title === 'Arctic' || c.title === 'Arctic Sidebar' || c.title.includes('Sidebar'))
        );
        if (arcticRoot?.children) {
          const targetSpaceName = (activeSpace?.name || 'home').trim().toLowerCase();
          spaceTreeNode =
            arcticRoot.children.find(
              (c) =>
                !c.url &&
                (c.title.trim().toLowerCase() === targetSpaceName ||
                  (targetSpaceName === 'home' && c.title.trim().toLowerCase() === 'workspace'))
            ) ||
            arcticRoot.children.find(
              (c) =>
                !c.url &&
                (c.title.trim().toLowerCase() === 'home' ||
                  c.title.trim().toLowerCase() === 'workspace')
            );
        }
      } catch {
        // ignore
      }
    }

    let qaBookmarks: chrome.bookmarks.BookmarkTreeNode[] | null = null;
    let resolvedQaFolderId = '';

    // 1. Reuse Quick Access folder already loaded inside spaceTreeNode if ID matches
    if (spaceTreeNode?.children) {
      for (const qaId of candidateQaFolderIds) {
        const matchInSpace = spaceTreeNode.children.find((c) => !c.url && c.id === qaId);
        if (matchInSpace?.children) {
          resolvedQaFolderId = matchInSpace.id;
          qaBookmarks = matchInSpace.children.filter(
            (b) => Boolean(b.url) && !isScratchpadUrl(b.url) && b.title !== 'Scratchpad Backup'
          );
          break;
        }
      }
    }

    // 2. Otherwise query explicit candidate Quick Access folder IDs directly
    if (!qaBookmarks) {
      for (const qaId of candidateQaFolderIds) {
        if (!qaId) continue;
        try {
          const children = await chrome.bookmarks.getChildren(qaId);
          resolvedQaFolderId = qaId;
          qaBookmarks = children.filter(
            (b) => Boolean(b.url) && !isScratchpadUrl(b.url) && b.title !== 'Scratchpad Backup'
          );
          break;
        } catch {
          // continue fallback
        }
      }
    }

    // 3. Fallback to nested 'Quick Access' subfolder inside spaceTreeNode or Arctic root
    if (!qaBookmarks && spaceTreeNode?.children) {
      const nestedQa = spaceTreeNode.children.find(
        (c) => !c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()
      );
      if (nestedQa?.children) {
        resolvedQaFolderId = nestedQa.id;
        qaBookmarks = nestedQa.children.filter(
          (b) => Boolean(b.url) && !isScratchpadUrl(b.url) && b.title !== 'Scratchpad Backup'
        );
      }
    }
    if (!qaBookmarks && arcticRoot?.children) {
      const rootQa = arcticRoot.children.find(
        (c) => !c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()
      );
      if (rootQa?.children) {
        resolvedQaFolderId = rootQa.id;
        qaBookmarks = rootQa.children.filter(
          (b) => Boolean(b.url) && !isScratchpadUrl(b.url) && b.title !== 'Scratchpad Backup'
        );
      }
    }

    const spaceNodes = (spaceTreeNode?.children || []).filter(
      (child) => child.id !== resolvedQaFolderId && !isExcludedInternalBookmarkNode(child)
    );

    return {
      qaBookmarks: qaBookmarks || [],
      spaceNodes,
      spaceName,
      activeSpaceId,
      tabSpaceByTabId
    };
  } catch {
    return { qaBookmarks: [], spaceNodes: [], spaceName, activeSpaceId, tabSpaceByTabId };
  }
}

export async function getEdgeRailDataForWindow(
  windowId: number | null,
  options?: { fastCacheOnly?: boolean }
): Promise<EdgeRailData> {
  const fastCacheOnly = options?.fastCacheOnly === true;
  try {
    const [
      { qaBookmarks, spaceNodes, spaceName, activeSpaceId, tabSpaceByTabId },
      session,
      customTitlesData,
      allTabs
    ] = await Promise.all([
      resolveActiveSpaceBookmarkTrees(),
      getSessionState(),
      chrome.storage?.session?.get
        ? chrome.storage.session.get(['customTabTitles']).catch(() => ({}))
        : Promise.resolve({}),
      chrome.tabs?.query ? chrome.tabs.query({}).catch(() => []) : Promise.resolve([]),
      hydrateFaviconCache()
    ]);

    const customTabTitles =
      ((customTitlesData as { customTabTitles?: Record<number, string> })?.customTabTitles as
        | Record<number, string>
        | undefined) || {};

    const tabsById = new Map<number, chrome.tabs.Tab>();
    for (const t of allTabs) {
      if (typeof t.id === 'number') {
        tabsById.set(t.id, t);
      }
    }

    const activeTabInWindow =
      typeof windowId === 'number'
        ? allTabs.find((t) => t.windowId === windowId && t.active)
        : allTabs.find((t) => t.active);

    const targetWindowId =
      typeof windowId === 'number'
        ? windowId
        : typeof activeTabInWindow?.windowId === 'number'
        ? activeTabInWindow.windowId
        : undefined;

    const rawTodayTabs = allTabs
      .filter((t) => {
        if (typeof t.id !== 'number') return false;
        if (typeof targetWindowId === 'number' && t.windowId !== targetWindowId) return false;
        if (session.bookmarkIdByTabId[t.id]) return false;
        if (isArcticCommandTab(t)) return false;
        const tabSpace = tabSpaceByTabId[t.id] || 'home';
        return tabSpace === activeSpaceId;
      })
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    const coldTargets: Array<{ url: string; tab?: chrome.tabs.Tab }> = [];
    const seenColdUrls = new Set<string>();
    const trackColdFavicon = (url: string, tab?: chrome.tabs.Tab) => {
      if (!url || seenColdUrls.has(url)) return;
      seenColdUrls.add(url);
      coldTargets.push({ url, tab });
    };

    const buildBookmarkItem = async (
      bm: chrome.bookmarks.BookmarkTreeNode,
      eagerFavicon: boolean
    ): Promise<EdgeQuickAccessItem> => {
      const url = bm.url || '';
      const binding = session.bindingsByBookmarkId[bm.id];
      const boundTab = binding ? tabsById.get(binding.tabId) : undefined;
      const isOpen = Boolean(boundTab);
      const isActive = Boolean(
        boundTab && activeTabInWindow && boundTab.id === activeTabInWindow.id
      );
      const isNavigatedAway = Boolean(isOpen && binding?.isNavigatedAway);
      const faviconDataUrl =
        eagerFavicon && !fastCacheOnly
          ? await resolveFaviconDataUrl(url, boundTab)
          : getCachedFaviconDataUrl(url, boundTab);
      if (eagerFavicon && fastCacheOnly && !faviconDataUrl && url) {
        trackColdFavicon(url, boundTab);
      }

      return {
        id: bm.id,
        title: bm.title || url,
        url,
        faviconDataUrl,
        isActive,
        isOpen,
        isNavigatedAway,
        currentTitle: binding?.currentTitle || boundTab?.title || bm.title || url
      };
    };

    const buildFolderNode = async (
      folder: chrome.bookmarks.BookmarkTreeNode
    ): Promise<EdgeFolderNode> => {
      const rawChildren = (folder.children || []).filter((c) => !isExcludedInternalBookmarkNode(c));
      const children: EdgeSpaceNode[] = await Promise.all(
        rawChildren.map(async (child): Promise<EdgeSpaceNode> => {
          if (child.url) {
            // Lazy favicons inside folders: use warm cache if available, fetch cold ones on folder open
            const item = await buildBookmarkItem(child, false);
            return { type: 'bookmark', ...item } satisfies EdgeBookmarkNode;
          }
          return buildFolderNode(child);
        })
      );

      let hasActiveChild = false;
      let hasOpenChild = false;
      let hasNavigatedAwayChild = false;
      let itemCount = 0;

      for (const child of children) {
        if (child.type === 'bookmark') {
          itemCount += 1;
          if (child.isActive) hasActiveChild = true;
          if (child.isOpen) hasOpenChild = true;
          if (child.isNavigatedAway) hasNavigatedAwayChild = true;
        } else {
          itemCount += child.itemCount;
          if (child.hasActiveChild) hasActiveChild = true;
          if (child.hasOpenChild) hasOpenChild = true;
          if (child.hasNavigatedAwayChild) hasNavigatedAwayChild = true;
        }
      }

      return {
        type: 'folder',
        id: folder.id,
        title: folder.title || 'Untitled Folder',
        children,
        hasActiveChild,
        hasOpenChild,
        hasNavigatedAwayChild,
        itemCount
      };
    };

    const buildTodayTabItem = async (tab: chrome.tabs.Tab): Promise<EdgeTodayTabItem> => {
      const tabId = tab.id as number;
      const effectiveUrl = getEffectiveTabUrl(tab) || tab.url || '';
      const title = customTabTitles[tabId] || tab.title || effectiveUrl || 'Untitled Tab';
      const isActive = Boolean(activeTabInWindow && activeTabInWindow.id === tabId);
      const faviconDataUrl = fastCacheOnly
        ? getCachedFaviconDataUrl(effectiveUrl, tab)
        : await resolveFaviconDataUrl(effectiveUrl, tab);
      if (fastCacheOnly && !faviconDataUrl && effectiveUrl) {
        trackColdFavicon(effectiveUrl, tab);
      }

      return {
        tabId,
        title,
        url: effectiveUrl,
        faviconDataUrl,
        isActive,
        isDiscarded: Boolean(tab.discarded),
        isAudible: Boolean(tab.audible),
        isMuted: Boolean(tab.mutedInfo?.muted)
      };
    };

    const [quickAccessItems, spaceItems, todayTabItems] = await Promise.all([
      Promise.all(qaBookmarks.map((bm) => buildBookmarkItem(bm, true))),
      Promise.all(
        spaceNodes.map(async (node): Promise<EdgeSpaceNode> => {
          if (node.url) {
            const item = await buildBookmarkItem(node, true);
            return { type: 'bookmark', ...item };
          }
          return buildFolderNode(node);
        })
      ),
      Promise.all(rawTodayTabs.map((t) => buildTodayTabItem(t)))
    ]);

    if (fastCacheOnly && coldTargets.length > 0) {
      void Promise.all(
        coldTargets.map(({ url, tab }) => resolveFaviconDataUrl(url, tab))
      ).then((resolved) => {
        if (resolved.some((dataUrl) => Boolean(dataUrl))) {
          scheduleEdgeItemsBroadcast(targetWindowId);
        }
      });
    }

    return { quickAccessItems, spaceItems, todayTabItems, spaceName };
  } catch {
    return { quickAccessItems: [], spaceItems: [], todayTabItems: [], spaceName: 'Home' };
  }
}

export async function getQuickAccessItemsForWindow(
  windowId: number | null
): Promise<EdgeQuickAccessItem[]> {
  const data = await getEdgeRailDataForWindow(windowId);
  return data.quickAccessItems;
}

export async function activateQuickAccessFromEdge(
  bookmarkId: string,
  windowId?: number,
  forceReset = false
): Promise<boolean> {
  if (!bookmarkId || !chrome.bookmarks?.getSubTree) return false;

  let activatedTarget: { tabId: number; windowId?: number; url?: string } | null = null;

  let ok = false;
  try {
    ok = await withSessionLock(async () => {
      let bookmark: chrome.bookmarks.BookmarkTreeNode | undefined;
      try {
        const nodes = await chrome.bookmarks.getSubTree(bookmarkId);
        bookmark = nodes?.[0];
      } catch {
        return false;
      }
      if (!bookmark || !bookmark.url) return false;

      const [session, queriedTabs, persistedBindings] = await Promise.all([
        getSessionState(),
        chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]),
        getPersistedBindings()
      ]);

      let allTabs = queriedTabs;
      let cleanedStaleBinding = false;

      const activeTabInWindow =
        typeof windowId === 'number'
          ? allTabs.find((t) => t.windowId === windowId && t.active)
          : allTabs.find((t) => t.active);

      const existingBinding = session.bindingsByBookmarkId[bookmark.id];
      if (existingBinding) {
        const existingTab = allTabs.find((t) => t.id === existingBinding.tabId);
        if (existingTab && typeof existingTab.id === 'number') {
          const isAlreadyActiveInWin =
            Boolean(activeTabInWindow) && existingTab.id === activeTabInWindow?.id;

          try {
            if (forceReset || (isAlreadyActiveInWin && existingBinding.isNavigatedAway)) {
              const effUrl = getEffectiveTabUrl(existingTab) || existingBinding.currentUrl || '';
              const isLocalFile = isFileUrl(bookmark.url) || isFileUrl(effUrl);
              const needsReset =
                existingBinding.isNavigatedAway ||
                isUrlNavigatedAway(effUrl, bookmark.url) ||
                (isLocalFile && Boolean(effUrl) && effUrl !== bookmark.url);

              if (needsReset) {
                await chrome.tabs.update(existingTab.id, { url: bookmark.url, active: true });
                if (
                  isLocalFile &&
                  chrome.tabs.reload &&
                  effUrl !== bookmark.url &&
                  normalizeUrl(effUrl) === normalizeUrl(bookmark.url)
                ) {
                  try {
                    await chrome.tabs.reload(existingTab.id, { bypassCache: true });
                  } catch {
                    // ignore reload failure on live tab
                  }
                }
              } else {
                await chrome.tabs.update(existingTab.id, { active: true });
                if (chrome.tabs.reload) {
                  try {
                    if (isLocalFile) {
                      await chrome.tabs.reload(existingTab.id, { bypassCache: true });
                    } else {
                      await chrome.tabs.reload(existingTab.id);
                    }
                  } catch {
                    // ignore reload failure on live tab
                  }
                }
              }

              existingBinding.currentUrl = bookmark.url;
              existingBinding.currentTitle = bookmark.title || bookmark.url;
              existingBinding.isNavigatedAway = false;
              session.bindingsByBookmarkId[bookmark.id] = existingBinding;
              await saveSessionState(session);
              await upsertPersistedBindings({ [bookmark.id]: existingBinding });
              activatedTarget = {
                tabId: existingTab.id,
                windowId: existingTab.windowId,
                url: bookmark.url
              };
            } else {
              await chrome.tabs.update(existingTab.id, { active: true });
              activatedTarget = {
                tabId: existingTab.id,
                windowId: existingTab.windowId,
                url: getEffectiveTabUrl(existingTab) || existingBinding.currentUrl || bookmark.url
              };
            }

            if (typeof existingTab.windowId === 'number' && chrome.windows?.update) {
              try {
                await chrome.windows.update(existingTab.windowId, { focused: true });
              } catch {
                // ignore
              }
            }
            return true;
          } catch {
            // Bound tab closed mid-flight between query and update; clean dead binding and fall through
            allTabs = allTabs.filter((t) => t.id !== existingTab.id);
          }
        }

        // Clean stale dead binding
        delete session.bookmarkIdByTabId[existingBinding.tabId];
        delete session.bindingsByBookmarkId[bookmark.id];
        cleanedStaleBinding = true;
      }

      const orderedTabs =
        typeof windowId === 'number'
          ? [
              ...allTabs.filter((t) => t.windowId === windowId),
              ...allTabs.filter((t) => t.windowId !== windowId)
            ]
          : allTabs;

      const excludedTabIds =
        session.unpinnedTabIds && session.unpinnedTabIds.length > 0
          ? new Set<number>(session.unpinnedTabIds)
          : undefined;

      const unboundMatch = findMatchingUnboundTabForBookmark({
        bookmark: { id: bookmark.id, url: bookmark.url },
        tabs: orderedTabs,
        boundTabIds: session.bookmarkIdByTabId,
        persistedBindings,
        excludedTabIds
      });

      if (unboundMatch && typeof unboundMatch.id === 'number') {
        try {
          await chrome.tabs.update(unboundMatch.id, { active: true });
          const matchUrl = getEffectiveTabUrl(unboundMatch) || bookmark.url;
          const newBinding: TabBinding = {
            bookmarkId: bookmark.id,
            tabId: unboundMatch.id,
            windowId: unboundMatch.windowId,
            originalUrl: bookmark.url,
            currentUrl: matchUrl,
            currentTitle: unboundMatch.title || bookmark.title || '',
            isNavigatedAway: isUrlNavigatedAway(matchUrl, bookmark.url)
          };
          session.bindingsByBookmarkId[bookmark.id] = newBinding;
          session.bookmarkIdByTabId[unboundMatch.id] = bookmark.id;
          await saveSessionState(session);
          await upsertPersistedBindings({ [bookmark.id]: newBinding });

          activatedTarget = {
            tabId: unboundMatch.id,
            windowId: unboundMatch.windowId,
            url: bookmark.url
          };
          if (typeof unboundMatch.windowId === 'number' && chrome.windows?.update) {
            try {
              await chrome.windows.update(unboundMatch.windowId, { focused: true });
            } catch {
              // ignore
            }
          }
          return true;
        } catch {
          // Matched unbound tab closed mid-flight; fall through to create a new tab
        }
      }

      if (hasTextFragment(bookmark.url)) {
        const sharedPageTab = orderedTabs.find(
          (t) =>
            typeof t.id === 'number' &&
            t.id !== unboundMatch?.id &&
            !excludedTabIds?.has(t.id) &&
            !isArcticCommandTab(t) &&
            doesTabUrlMatchBookmark(getEffectiveTabUrl(t), bookmark.url!)
        );
        if (sharedPageTab && typeof sharedPageTab.id === 'number') {
          try {
            await chrome.tabs.update(sharedPageTab.id, { active: true });
            const prevBoundBmId = session.bookmarkIdByTabId[sharedPageTab.id];
            if (prevBoundBmId && prevBoundBmId !== bookmark.id) {
              delete session.bindingsByBookmarkId[prevBoundBmId];
              await removePersistedBindings([prevBoundBmId]);
            }
            const matchUrl = getEffectiveTabUrl(sharedPageTab) || bookmark.url;
            const newBinding: TabBinding = {
              bookmarkId: bookmark.id,
              tabId: sharedPageTab.id,
              windowId: sharedPageTab.windowId,
              originalUrl: bookmark.url,
              currentUrl: matchUrl,
              currentTitle: sharedPageTab.title || bookmark.title || '',
              isNavigatedAway: false
            };
            session.bindingsByBookmarkId[bookmark.id] = newBinding;
            session.bookmarkIdByTabId[sharedPageTab.id] = bookmark.id;
            await saveSessionState(session);
            await upsertPersistedBindings({ [bookmark.id]: newBinding });

            activatedTarget = {
              tabId: sharedPageTab.id,
              windowId: sharedPageTab.windowId,
              url: bookmark.url
            };
            if (typeof sharedPageTab.windowId === 'number' && chrome.windows?.update) {
              try {
                await chrome.windows.update(sharedPageTab.windowId, { focused: true });
              } catch {
                // ignore
              }
            }
            return true;
          } catch {
            // Shared page tab closed mid-flight; fall through to create a new tab
          }
        }
      }

      let createdTab: chrome.tabs.Tab | undefined;
      try {
        createdTab = await chrome.tabs.create({
          url: bookmark.url,
          active: true,
          ...(typeof windowId === 'number' ? { windowId } : {})
        });
      } catch {
        if (typeof windowId === 'number') {
          try {
            createdTab = await chrome.tabs.create({
              url: bookmark.url,
              active: true
            });
          } catch {
            // fall through
          }
        }
      }

      if (!createdTab) {
        if (cleanedStaleBinding) {
          await saveSessionState(session);
        }
        return false;
      }

      if (typeof createdTab.id === 'number') {
        const newBinding: TabBinding = {
          bookmarkId: bookmark.id,
          tabId: createdTab.id,
          windowId: createdTab.windowId,
          originalUrl: bookmark.url,
          currentUrl: bookmark.url,
          currentTitle: bookmark.title || bookmark.url,
          isNavigatedAway: false
        };
        session.bindingsByBookmarkId[bookmark.id] = newBinding;
        session.bookmarkIdByTabId[createdTab.id] = bookmark.id;
        await saveSessionState(session);
        await upsertPersistedBindings({ [bookmark.id]: newBinding });
        activatedTarget = {
          tabId: createdTab.id,
          windowId: createdTab.windowId,
          url: bookmark.url
        };
      } else if (cleanedStaleBinding) {
        await saveSessionState(session);
      }
      return true;
    });
  } catch {
    return false;
  }

  if (ok) {
    let targetWinId: number | undefined;
    if (activatedTarget) {
      const target = activatedTarget as { tabId: number; windowId?: number; url?: string };
      targetWinId = target.windowId;
      void focusActiveMediaOrPageInTab(target.tabId, target.url);
      if (target.url && hasTextFragment(target.url)) {
        void scrollToHighlightInTab(target.tabId, target.url);
      }
    }
    scheduleEdgeItemsBroadcast(windowId);
    if (typeof targetWinId === 'number' && targetWinId !== windowId) {
      scheduleEdgeItemsBroadcast(targetWinId);
    }
  }
  return ok;
}

export async function activateTodayTabFromEdge(
  tabId: number,
  windowId?: number,
  forceReload = false
): Promise<boolean> {
  if (typeof tabId !== 'number' || !chrome.tabs?.update) return false;
  try {
    const updatedTab = await chrome.tabs.update(tabId, { active: true });
    if (forceReload && chrome.tabs.reload) {
      const targetUrl = getEffectiveTabUrl(updatedTab) || updatedTab?.url || '';
      if (isFileUrl(targetUrl)) {
        await chrome.tabs.reload(tabId, { bypassCache: true });
      } else {
        await chrome.tabs.reload(tabId);
      }
    }
    const targetWinId =
      typeof updatedTab?.windowId === 'number' ? updatedTab.windowId : windowId;
    if (typeof targetWinId === 'number' && chrome.windows?.update) {
      try {
        await chrome.windows.update(targetWinId, { focused: true });
      } catch {
        // ignore
      }
    }
    void focusActiveMediaOrPageInTab(
      tabId,
      getEffectiveTabUrl(updatedTab) || updatedTab?.url
    );
    scheduleEdgeItemsBroadcast(targetWinId);
    return true;
  } catch {
    return false;
  }
}

export async function closeTodayTabFromEdge(
  tabId: number,
  windowId?: number
): Promise<boolean> {
  if (typeof tabId !== 'number' || !chrome.tabs?.remove) return false;
  try {
    if (chrome.tabs.query && chrome.tabs.create && typeof windowId === 'number') {
      const winTabs = await chrome.tabs.query({ windowId }).catch(() => []);
      if (winTabs.length <= 1 && winTabs.some((t) => t.id === tabId)) {
        await chrome.tabs.create({ windowId, active: true });
      }
    }
    await chrome.tabs.remove(tabId);
    scheduleEdgeItemsBroadcast(windowId);
    return true;
  } catch {
    return false;
  }
}

function scheduleEdgeItemsBroadcast(windowId?: number): void {
  pendingEdgeBroadcastWinIds.add(typeof windowId === 'number' ? windowId : 'ALL');
  if (edgeBroadcastTimer) return;
  edgeBroadcastTimer = setTimeout(() => {
    edgeBroadcastTimer = null;
    const targets = Array.from(pendingEdgeBroadcastWinIds);
    pendingEdgeBroadcastWinIds.clear();

    void (async () => {
      if (!chrome.storage?.local?.get || !chrome.tabs?.query || !chrome.tabs?.sendMessage) return;
      const local = await chrome.storage.local.get(['edgeTriggerEnabled']).catch(() => ({}));
      if (!(local as { edgeTriggerEnabled?: boolean }).edgeTriggerEnabled) return;

      const [openWindowIds, allTabs] = await Promise.all([
        getStoredOpenWindowIds(),
        chrome.tabs.query({}).catch(() => [])
      ]);

      const windowIds = new Set<number>();
      if (targets.includes('ALL')) {
        for (const t of allTabs) {
          if (typeof t.windowId === 'number') windowIds.add(t.windowId);
        }
      } else {
        for (const w of targets) {
          if (typeof w === 'number') windowIds.add(w);
        }
      }

      for (const winId of windowIds) {
        if (openWindowIds.includes(winId)) continue;
        // Optimization: only push live rail updates to the currently visible (active) tab in the window
        const activeWinTabs = allTabs.filter(
          (t) => t.windowId === winId && t.active && typeof t.id === 'number' && !t.discarded
        );
        if (activeWinTabs.length === 0) continue;

        const railData = await getEdgeRailDataForWindow(winId);
        for (const t of activeWinTabs) {
          chrome.tabs
            .sendMessage(t.id as number, {
              type: 'ARCTIC_EDGE_ITEMS_UPDATED',
              windowId: winId,
              quickAccessItems: railData.quickAccessItems,
              spaceItems: railData.spaceItems,
              todayTabItems: railData.todayTabItems,
              spaceName: railData.spaceName
            })
            .catch(() => {});
        }
      }
    })();
  }, 30);
}

export function isScratchpadBookmarkMutation(info?: {
  url?: string;
  title?: string;
  node?: chrome.bookmarks.BookmarkTreeNode;
}): boolean {
  const url = info?.url || info?.node?.url;
  const title = info?.title || info?.node?.title;
  return isScratchpadUrl(url) || title === 'Scratchpad Backup';
}

export async function handleBookmarkRemoved(
  id: string,
  removeInfo?: {
    parentId?: string;
    index?: number;
    node?: chrome.bookmarks.BookmarkTreeNode;
  }
): Promise<void> {
  const removedIds = collectBookmarkSubtreeIds(removeInfo?.node, id);
  void removeStoredHighlights(removedIds);
  if (isScratchpadBookmarkMutation(removeInfo)) return;

  if (removedIds.length > 0) {
    await removeRemindersForBookmarks(removedIds);
    await withSessionLock(async () => {
      const session = await getSessionState();
      const removedSet = new Set(removedIds);
      const freedTabIds: number[] = [];
      let changed = false;

      for (const bId of removedIds) {
        const bound = session.bindingsByBookmarkId[bId];
        if (bound) {
          if (typeof bound.tabId === 'number') {
            freedTabIds.push(bound.tabId);
            delete session.bookmarkIdByTabId[bound.tabId];
          }
          delete session.bindingsByBookmarkId[bId];
          changed = true;
        }
      }

      for (const [tIdStr, bId] of Object.entries(session.bookmarkIdByTabId)) {
        if (removedSet.has(bId)) {
          const tId = Number(tIdStr);
          freedTabIds.push(tId);
          delete session.bookmarkIdByTabId[tId];
          changed = true;
        }
      }

      if (changed) {
        await saveSessionState(session);
      }
      await removePersistedBindings(removedIds);

      if (freedTabIds.length > 0 && chrome.storage?.local?.get && chrome.storage?.local?.set) {
        try {
          const openWinIds = await getStoredOpenWindowIds();
          if (openWinIds.length === 0) {
            const local = await chrome.storage.local.get(['activeSpaceId', 'tabSpaceByTabId']);
            const activeSpaceId =
              typeof local.activeSpaceId === 'string' && local.activeSpaceId
                ? local.activeSpaceId
                : 'home';
            const tabSpaces = (local.tabSpaceByTabId as Record<number, string>) || {};
            let spacesChanged = false;
            const nextSpaces = { ...tabSpaces };
            for (const tId of freedTabIds) {
              if (!nextSpaces[tId]) {
                nextSpaces[tId] = activeSpaceId;
                spacesChanged = true;
              }
            }
            if (spacesChanged) {
              await chrome.storage.local.set({ tabSpaceByTabId: nextSpaces });
            }
          }
        } catch {
          // ignore
        }
      }
    });
  }

  scheduleEdgeItemsBroadcast();
}

export async function handleBookmarkChangedInBackground(
  id: string,
  changeInfo: { title?: string; url?: string }
): Promise<void> {
  if (isScratchpadBookmarkMutation(changeInfo)) return;

  if (changeInfo.url) {
    await withSessionLock(async () => {
      const session = await getSessionState();
      const existing = session.bindingsByBookmarkId[id];
      if (!existing) return;

      const updated: TabBinding = {
        ...existing,
        originalUrl: changeInfo.url!,
        isNavigatedAway: isUrlNavigatedAway(existing.currentUrl, changeInfo.url!)
      };
      session.bindingsByBookmarkId[id] = updated;
      await saveSessionState(session);
      await upsertPersistedBindings({ [id]: updated });
    });
  }

  scheduleEdgeItemsBroadcast();
}

if (chrome.bookmarks) {
  const onBookmarkMutated = () => scheduleEdgeItemsBroadcast();
  chrome.bookmarks.onCreated?.addListener((_id, bookmark) => {
    if (isScratchpadBookmarkMutation(bookmark)) return;
    onBookmarkMutated();
  });
  chrome.bookmarks.onRemoved?.addListener((id, removeInfo) => {
    void handleBookmarkRemoved(id, removeInfo);
  });
  chrome.bookmarks.onChanged?.addListener((id, changeInfo) => {
    void handleBookmarkChangedInBackground(id, changeInfo);
  });
  chrome.bookmarks.onMoved?.addListener(onBookmarkMutated);
}

function withVisibilityLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = visibilityLock.then(fn, fn);
  visibilityLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function withScriptSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = scriptSyncLock.then(fn, fn);
  scriptSyncLock = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

// @chrome-workaround(sidepanel-dock-layout): Read side panel dock side via chrome.sidePanel.getLayout (Chrome 140+); replace cast and add setLayout when available in @types/chrome
export async function syncSidePanelLayoutSide(
  knownStoredSide?: unknown
): Promise<'left' | 'right' | null> {
  const sp = chrome.sidePanel as typeof chrome.sidePanel & {
    getLayout?: () => Promise<{ side?: 'left' | 'right' }>;
  };
  if (sp && typeof sp.getLayout === 'function') {
    try {
      const layout = await sp.getLayout();
      if (layout?.side === 'left' || layout?.side === 'right') {
        let currentStored = knownStoredSide;
        if (currentStored === undefined && chrome.storage?.local?.get) {
          const local = await chrome.storage.local
            .get(['sidebarDockSide'])
            .catch(() => ({} as Record<string, unknown>));
          currentStored = local.sidebarDockSide;
        }
        if (currentStored !== layout.side && chrome.storage?.local?.set) {
          await chrome.storage.local.set({ sidebarDockSide: layout.side });
        }
        return layout.side;
      }
    } catch {
      // ignore if unsupported
    }
  }
  return null;
}

// @chrome-workaround(sidepanel-close-and-visibility): Track open Side Panel windows via ports + session storage + runtime.getContexts until chrome.sidePanel provides native onOpened/onClosed/isOpen APIs
async function getStoredOpenWindowIds(): Promise<number[]> {
  if (!chrome.storage?.session?.get) return [];
  try {
    const rt = chrome.runtime as typeof chrome.runtime & {
      getContexts?: (filter: { contextTypes: string[] }) => Promise<Array<{ windowId?: number }>>;
    };

    // Query authoritative Chromium SIDE_PANEL contexts whenever available:
    // - Hydrates open window IDs immediately after extension reload while Side Panel is already open
    // - Clears stale session state (even across multi-window sessions) if SW terminated and a Side Panel closed while inactive
    if (typeof rt?.getContexts === 'function') {
      try {
        const contexts = await rt.getContexts({ contextTypes: ['SIDE_PANEL'] });
        if (Array.isArray(contexts)) {
          return await withVisibilityLock(async () => {
            const now = Date.now();
            const data = await chrome.storage.session.get(['openSidePanelWindowIds']);
            const rawStored = Array.isArray(data.openSidePanelWindowIds)
              ? (data.openSidePanelWindowIds as number[]).filter((id) => typeof id === 'number')
              : [];
            const stored = rawStored.filter(
              (id) => (closingGuardUntilByWindow.get(id) || 0) <= now
            );
            const portWinIds = Array.from(sidePanelPorts.values()).filter(
              (id) => typeof id === 'number' && (closingGuardUntilByWindow.get(id) || 0) <= now
            );
            // Protect stored IDs that were just opened via OPEN_SIDE_PANEL_FROM_EDGE / SIDEPANEL_OPENING_IN_WINDOW while sidepanel.html boots
            const recentlyOpenedStoredIds = stored.filter((id) => {
              const until = openingGuardUntilByWindow.get(id) || 0;
              if (until <= now) {
                openingGuardUntilByWindow.delete(id);
                return false;
              }
              return true;
            });
            const contextWinIds = contexts
              .map((c) => c.windowId)
              .filter(
                (id): id is number =>
                  typeof id === 'number' &&
                  id > 0 &&
                  (closingGuardUntilByWindow.get(id) || 0) <= now
              );

            const merged = Array.from(
              new Set([...recentlyOpenedStoredIds, ...portWinIds, ...contextWinIds])
            );
            const changed =
              merged.length !== rawStored.length ||
              merged.some((id, idx) => rawStored[idx] !== id);
            if (changed && chrome.storage?.session?.set) {
              await chrome.storage.session.set({ openSidePanelWindowIds: merged });
            }
            return merged;
          });
        }
      } catch {
        // Fall back to session storage + active ports below
      }
    }

    const now = Date.now();
    const data = await chrome.storage.session.get(['openSidePanelWindowIds']);
    const stored = Array.isArray(data.openSidePanelWindowIds)
      ? (data.openSidePanelWindowIds as number[]).filter(
          (id) => typeof id === 'number' && (closingGuardUntilByWindow.get(id) || 0) <= now
        )
      : [];
    const portWinIds = Array.from(sidePanelPorts.values()).filter(
      (id) => typeof id === 'number' && (closingGuardUntilByWindow.get(id) || 0) <= now
    );

    if (portWinIds.length > 0) {
      return Array.from(new Set([...stored, ...portWinIds]));
    }

    return stored;
  } catch {
    return [];
  }
}

async function broadcastWindowVisibility(
  windowId: number,
  isOpen: boolean,
  openWindowIds: number[],
  justCollapsed = false
): Promise<void> {
  if (chrome.tabs?.query && chrome.tabs?.sendMessage) {
    try {
      const tabs = await chrome.tabs.query({ windowId });
      const activeTabs = tabs.filter((t) => typeof t.id === 'number' && !t.discarded && t.active);
      const railData =
        !isOpen && activeTabs.length > 0
          ? await getEdgeRailDataForWindow(windowId, { fastCacheOnly: true })
          : { quickAccessItems: [], spaceItems: [], todayTabItems: [], spaceName: 'Home' };

      for (const t of tabs) {
        if (typeof t.id === 'number' && !t.discarded) {
          const isTabActive = Boolean(t.active);
          const tabId = t.id;
          const tabUrl = t.url;
          chrome.tabs
            .sendMessage(tabId, {
              type: 'ARCTIC_SIDEPANEL_VISIBILITY',
              windowId,
              isSidePanelOpen: isOpen,
              openWindowIds,
              justCollapsed,
              ...(isTabActive && !isOpen
                ? {
                    quickAccessItems: railData.quickAccessItems,
                    spaceItems: railData.spaceItems,
                    todayTabItems: railData.todayTabItems,
                    spaceName: railData.spaceName
                  }
                : {})
            })
            .catch(async () => {
              // Self-healing fallback: if the active web tab missed content-script injection,
              // lazily inject edgeTrigger.js into just this tab without disturbing other tabs.
              if (
                !isOpen &&
                isTabActive &&
                isInjectableWebUrl(tabUrl) &&
                chrome.scripting?.executeScript &&
                chrome.storage?.local?.get
              ) {
                try {
                  const [local, hasPerm] = await Promise.all([
                    chrome.storage.local.get(['edgeTriggerEnabled']),
                    hasEdgeTriggerHostPermission()
                  ]);
                  if (local.edgeTriggerEnabled && hasPerm) {
                    await chrome.scripting.executeScript({
                      target: { tabId },
                      files: ['edgeTrigger.js']
                    });
                  }
                } catch {
                  // ignore
                }
              }
            });
        }
      }
    } catch {
      // ignore
    }
  }
}

export async function markSidePanelWindowState(
  windowId: number,
  isOpen: boolean,
  justCollapsed = false,
  options?: { skipBroadcast?: boolean }
): Promise<number[]> {
  return withVisibilityLock(async () => {
    if (!chrome.storage?.session?.get || !chrome.storage?.session?.set) return [];
    const now = Date.now();
    const data = await chrome.storage.session.get(['openSidePanelWindowIds']);
    const current = new Set<number>(
      Array.isArray(data.openSidePanelWindowIds)
        ? (data.openSidePanelWindowIds as number[]).filter((id) => typeof id === 'number')
        : []
    );
    const wasOpenInSession = current.has(windowId);

    if (isOpen) {
      if ((closingGuardUntilByWindow.get(windowId) || 0) > now) {
        return Array.from(current);
      }
      recentlyCollapsedAtByWindow.delete(windowId);
      current.add(windowId);
    } else {
      // Only mark closed if no other live port is still bound to this windowId
      const hasOtherPortForWin = Array.from(sidePanelPorts.values()).some((id) => id === windowId);
      if (hasOtherPortForWin) {
        return Array.from(current);
      }
      const duplicateRecentClose =
        !wasOpenInSession && (recentlyCollapsedAtByWindow.get(windowId) || 0) > now - 400;
      current.delete(windowId);
      if (justCollapsed) {
        recentlyCollapsedAtByWindow.set(windowId, now);
      }
      if (duplicateRecentClose || (!wasOpenInSession && options?.skipBroadcast)) {
        return Array.from(current);
      }
    }

    const updated = Array.from(current);
    const tasks: Promise<unknown>[] = [
      chrome.storage.session.set({ openSidePanelWindowIds: updated })
    ];
    if (!options?.skipBroadcast) {
      tasks.push(broadcastWindowVisibility(windowId, isOpen, updated, justCollapsed));
    }
    await Promise.all(tasks);
    return updated;
  });
}

export function handleSidePanelPortConnect(port: chrome.runtime.Port): void {
  if (!port || port.name !== SIDEPANEL_PORT_NAME) return;

  const handlePortMessage = (msg: { type?: string; windowId?: number }) => {
    if (msg && msg.type === 'SIDEPANEL_INIT' && typeof msg.windowId === 'number') {
      closingGuardUntilByWindow.delete(msg.windowId);
      openingGuardUntilByWindow.delete(msg.windowId);
      sidePanelPorts.set(port, msg.windowId);
      void markSidePanelWindowState(msg.windowId, true);
      void syncSidePanelLayoutSide();
    }
  };

  const handlePortDisconnect = () => {
    const winId = sidePanelPorts.get(port);
    sidePanelPorts.delete(port);
    if (typeof winId === 'number') {
      void markSidePanelWindowState(winId, false, true);
    }
  };

  port.onMessage.addListener(handlePortMessage);
  port.onDisconnect.addListener(handlePortDisconnect);
}

if (chrome.runtime && chrome.runtime.onConnect) {
  chrome.runtime.onConnect.addListener(handleSidePanelPortConnect);
}

export async function hasEdgeTriggerHostPermission(): Promise<boolean> {
  if (!chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: EDGE_TRIGGER_ORIGINS });
  } catch {
    return false;
  }
}

export async function syncEdgeTriggerContentScript(
  injectIntoOpenTabs = false,
  onlyInjectWhenUnregistered = false
): Promise<boolean> {
  return withScriptSyncLock(async () => {
    if (!chrome.scripting?.registerContentScripts || !chrome.storage?.local?.get) {
      return false;
    }

    try {
      const [local, hasPerm] = await Promise.all([
        chrome.storage.local.get(['edgeTriggerEnabled']),
        hasEdgeTriggerHostPermission()
      ]);

      const shouldBeActive = Boolean(local.edgeTriggerEnabled) && hasPerm;
      const existing = await chrome.scripting
        .getRegisteredContentScripts({ ids: [EDGE_TRIGGER_SCRIPT_ID] })
        .catch(() => []);
      const isRegistered = Array.isArray(existing) && existing.length > 0;

      if (shouldBeActive) {
        if (!isRegistered) {
          try {
            await chrome.scripting.registerContentScripts([
              {
                id: EDGE_TRIGGER_SCRIPT_ID,
                matches: EDGE_TRIGGER_ORIGINS,
                js: ['edgeTrigger.js'],
                runAt: 'document_idle'
              }
            ]);
          } catch (regErr) {
            // Ignore duplicate script ID if already registered concurrently
            console.debug('[Arctic Background] registerContentScripts note:', regErr);
          }
        }

        const shouldInjectOpenTabs =
          injectIntoOpenTabs && (!onlyInjectWhenUnregistered || !isRegistered);

        if (shouldInjectOpenTabs && chrome.tabs?.query && chrome.scripting?.executeScript) {
          const allTabs = await chrome.tabs.query({}).catch(() => []);
          const targetTabs = allTabs.filter(
            (t) => typeof t.id === 'number' && !t.discarded && isInjectableWebUrl(t.url)
          );
          await Promise.allSettled(
            targetTabs.map((t) =>
              chrome.scripting.executeScript({
                target: { tabId: t.id as number },
                files: ['edgeTrigger.js']
              })
            )
          );
        }
        return true;
      } else {
        if (isRegistered && chrome.scripting.unregisterContentScripts) {
          await chrome.scripting
            .unregisterContentScripts({ ids: [EDGE_TRIGGER_SCRIPT_ID] })
            .catch(() => {});
        }

        if (chrome.tabs?.query && chrome.tabs?.sendMessage) {
          const tabs = await chrome.tabs.query({}).catch(() => []);
          for (const t of tabs) {
            if (typeof t.id === 'number' && !t.discarded) {
              chrome.tabs
                .sendMessage(t.id, { type: 'ARCTIC_REMOVE_EDGE_TRIGGER' })
                .catch(() => {});
            }
          }
        }
        return false;
      }
    } catch (err) {
      console.warn('[Arctic Background] Failed to sync edge trigger script:', err);
      return false;
    }
  });
}

export async function syncHighlightPillContentScript(
  injectIntoOpenTabs = false,
  onlyInjectWhenUnregistered = false
): Promise<boolean> {
  return withScriptSyncLock(async () => {
    if (!chrome.scripting?.registerContentScripts || !chrome.storage?.local?.get) {
      return false;
    }

    try {
      const [local, hasPerm] = await Promise.all([
        chrome.storage.local.get(['highlightPillEnabled']),
        hasEdgeTriggerHostPermission()
      ]);

      const shouldBeActive = local.highlightPillEnabled !== false && hasPerm;
      const existing = await chrome.scripting
        .getRegisteredContentScripts({ ids: [HIGHLIGHT_PILL_SCRIPT_ID] })
        .catch(() => []);
      const isRegistered = Array.isArray(existing) && existing.length > 0;

      if (shouldBeActive) {
        if (!isRegistered) {
          try {
            await chrome.scripting.registerContentScripts([
              {
                id: HIGHLIGHT_PILL_SCRIPT_ID,
                matches: EDGE_TRIGGER_ORIGINS,
                js: ['highlightPill.js'],
                runAt: 'document_idle'
              }
            ]);
          } catch (regErr) {
            console.debug('[Arctic Background] registerContentScripts note:', regErr);
          }
        }

        const shouldInjectOpenTabs =
          injectIntoOpenTabs && (!onlyInjectWhenUnregistered || !isRegistered);

        if (shouldInjectOpenTabs && chrome.tabs?.query && chrome.scripting?.executeScript) {
          const allTabs = await chrome.tabs.query({}).catch(() => []);
          const targetTabs = allTabs.filter(
            (t) => typeof t.id === 'number' && !t.discarded && isInjectableWebUrl(t.url)
          );
          await Promise.allSettled(
            targetTabs.map((t) =>
              chrome.scripting.executeScript({
                target: { tabId: t.id as number },
                files: ['highlightPill.js']
              })
            )
          );
        }
        return true;
      } else {
        if (isRegistered && chrome.scripting.unregisterContentScripts) {
          await chrome.scripting
            .unregisterContentScripts({ ids: [HIGHLIGHT_PILL_SCRIPT_ID] })
            .catch(() => {});
        }

        if (chrome.tabs?.query && chrome.tabs?.sendMessage) {
          const tabs = await chrome.tabs.query({}).catch(() => []);
          for (const t of tabs) {
            if (typeof t.id === 'number' && !t.discarded) {
              chrome.tabs
                .sendMessage(t.id, { type: 'ARCTIC_REMOVE_HIGHLIGHT_PILL' })
                .catch(() => {});
            }
          }
        }
        return false;
      }
    } catch (err) {
      console.warn('[Arctic Background] Failed to sync highlight pill script:', err);
      return false;
    }
  });
}

async function resolveActiveSpaceTargetFolder(): Promise<{
  folderId: string;
  spaceName: string;
}> {
  let spaceName = 'Home';
  try {
    const local = chrome.storage?.local?.get
      ? await chrome.storage.local.get(['spaces', 'activeSpaceId', 'workspaceFolderId'])
      : {};
    const spaces = Array.isArray(local.spaces) ? (local.spaces as SpaceItem[]) : [];
    const rawActiveSpaceId =
      typeof local.activeSpaceId === 'string' && local.activeSpaceId
        ? local.activeSpaceId
        : 'home';
    const activeSpace = spaces.find((s) => s.id === rawActiveSpaceId) || spaces[0];
    spaceName = activeSpace?.name || 'Home';

    const candidateFolderId =
      activeSpace?.folderId ||
      ((!activeSpace || activeSpace.id === 'home') && typeof local.workspaceFolderId === 'string'
        ? local.workspaceFolderId
        : '');

    if (candidateFolderId && chrome.bookmarks?.getSubTree) {
      try {
        const [sub] = await chrome.bookmarks.getSubTree(candidateFolderId);
        if (sub && sub.id) {
          return { folderId: sub.id, spaceName };
        }
      } catch {
        // Fallback to tree search
      }
    }

    if (chrome.bookmarks?.getTree) {
      const tree = await chrome.bookmarks.getTree();
      const root = tree[0];
      const other =
        root?.children?.find((c) => c.id === '2' || c.title.toLowerCase().includes('other')) ||
        root?.children?.[1] ||
        root?.children?.[0];
      const arcticRoot = other?.children?.find(
        (c) =>
          !c.url &&
          (c.title === 'Arctic' || c.title === 'Arctic Sidebar' || c.title.includes('Sidebar'))
      );
      if (arcticRoot?.children) {
        const targetLower = spaceName.trim().toLowerCase();
        const matchedSpaceFolder =
          arcticRoot.children.find(
            (c) =>
              !c.url &&
              (c.title.trim().toLowerCase() === targetLower ||
                (targetLower === 'home' && c.title.trim().toLowerCase() === 'workspace'))
          ) ||
          arcticRoot.children.find(
            (c) =>
              !c.url &&
              (c.title.trim().toLowerCase() === 'home' ||
                c.title.trim().toLowerCase() === 'workspace')
          );
        if (matchedSpaceFolder?.id) {
          return { folderId: matchedSpaceFolder.id, spaceName };
        }
      }
      if (other?.id) {
        return { folderId: other.id, spaceName };
      }
    }
  } catch {
    // ignore
  }
  return { folderId: '2', spaceName };
}

export async function saveHighlightBookmark(options: {
  url?: string;
  pageUrl?: string;
  pageTitle?: string;
  quote: string;
  targetFolderId?: string;
  tab?: chrome.tabs.Tab;
}): Promise<{ ok: boolean; bookmarkId?: string; spaceName?: string; url?: string }> {
  if (!chrome.bookmarks?.create) return { ok: false };

  const cleanQuote = (options.quote || '').replace(/\s+/g, ' ').trim();
  if (!cleanQuote) return { ok: false };

  const rawPageUrl =
    options.pageUrl ||
    (options.tab ? getEffectiveTabUrl(options.tab) || options.tab.url : '') ||
    options.url ||
    '';
  const candidateUrl =
    options.url && hasTextFragment(options.url) && /^https?:\/\//i.test(options.url.trim())
      ? options.url.trim()
      : buildHighlightUrl(rawPageUrl, cleanQuote);

  if (!candidateUrl) return { ok: false };

  let finalHighlightUrl = '';
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false };
    }
    finalHighlightUrl = candidateUrl;
  } catch {
    return { ok: false };
  }

  try {
    const resolved = options.targetFolderId
      ? { folderId: options.targetFolderId, spaceName: 'Space' }
      : await resolveActiveSpaceTargetFolder();

    const pageTitle = options.pageTitle || options.tab?.title || '';
    const bookmarkTitle = formatHighlightBookmarkTitle(
      cleanQuote,
      pageTitle,
      stripTextFragmentFromUrl(rawPageUrl || finalHighlightUrl)
    );

    const created = await chrome.bookmarks.create({
      parentId: resolved.folderId,
      title: bookmarkTitle,
      url: finalHighlightUrl
    });

    await upsertStoredHighlight({
      bookmarkId: created.id,
      quote: cleanQuote,
      pageTitle: pageTitle || undefined,
      pageUrl: stripTextFragmentFromUrl(rawPageUrl || finalHighlightUrl),
      createdAt: Date.now()
    });

    if (options.tab && typeof options.tab.id === 'number') {
      const tab = options.tab;
      const tabId = tab.id as number;
      void captureVerifiedTabFavicon(tab, finalHighlightUrl, { size: 32 });

      await withSessionLock(async () => {
        const session = await getSessionState();
        // Only bind the tab to the new highlight bookmark when the tab is not already bound
        // to an existing saved bookmark or Quick Access pin (prevents stealing the active tab's
        // original binding and leaving a conflicting entry in persistedTabBindings).
        const prevBookmarkId = session.bookmarkIdByTabId[tabId];
        if (!prevBookmarkId || !session.bindingsByBookmarkId[prevBookmarkId]) {
          const newBinding: TabBinding = {
            bookmarkId: created.id,
            tabId,
            windowId: tab.windowId,
            originalUrl: finalHighlightUrl,
            currentUrl: getEffectiveTabUrl(tab) || finalHighlightUrl,
            currentTitle: tab.title || bookmarkTitle,
            isNavigatedAway: false
          };
          session.bindingsByBookmarkId[created.id] = newBinding;
          session.bookmarkIdByTabId[tabId] = created.id;
          await saveSessionState(session);
          await upsertPersistedBindings({ [created.id]: newBinding });
        }
      });
    }

    scheduleEdgeItemsBroadcast(options.tab?.windowId);
    return {
      ok: true,
      bookmarkId: created.id,
      spaceName: resolved.spaceName,
      url: finalHighlightUrl
    };
  } catch (err) {
    console.warn('[Arctic Background] Could not save highlight bookmark:', err);
    return { ok: false };
  }
}

export async function openSelectedLinkFromPage(
  rawUrl: string,
  senderTab?: chrome.tabs.Tab
): Promise<{ ok: boolean; tabId?: number }> {
  if (!chrome.tabs?.create || !rawUrl) return { ok: false };
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false };
    }
    const created = await chrome.tabs.create({
      url: parsed.href,
      active: true,
      ...(typeof senderTab?.windowId === 'number' ? { windowId: senderTab.windowId } : {}),
      ...(typeof senderTab?.index === 'number' ? { index: senderTab.index + 1 } : {}),
      ...(typeof senderTab?.id === 'number' ? { openerTabId: senderTab.id } : {})
    });
    return { ok: true, tabId: created?.id };
  } catch {
    return { ok: false };
  }
}

export async function searchSelectedTextFromPage(
  rawQuery: string,
  senderTab?: chrome.tabs.Tab
): Promise<{ ok: boolean }> {
  const query = (rawQuery || '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  if (!query) return { ok: false };

  if (typeof chrome !== 'undefined' && typeof chrome.search?.query === 'function') {
    try {
      await chrome.search.query({ text: query, disposition: 'NEW_TAB' });
      return { ok: true };
    } catch {
      // Fall back to opening Google search tab
    }
  }

  if (!chrome.tabs?.create) return { ok: false };
  try {
    const fallbackUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    await chrome.tabs.create({
      url: fallbackUrl,
      active: true,
      ...(typeof senderTab?.windowId === 'number' ? { windowId: senderTab.windowId } : {}),
      ...(typeof senderTab?.index === 'number' ? { index: senderTab.index + 1 } : {}),
      ...(typeof senderTab?.id === 'number' ? { openerTabId: senderTab.id } : {})
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export function handleRuntimeMessage(
  message: {
    type?: string;
    windowId?: number;
    injectIntoOpenTabs?: boolean;
    bookmarkId?: string;
    tabId?: number;
    forceReset?: boolean;
    forceReload?: boolean;
    urls?: string[];
    url?: string;
    query?: string;
    text?: string;
    targetLang?: string;
    sourceLang?: string;
    pageLanguage?: string;
    navigatorLanguages?: string[];
    pageUrl?: string;
    pageTitle?: string;
    quote?: string;
    targetFolderId?: string;
  },
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
): boolean {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'TRANSLATE_SELECTED_TEXT' && typeof message.text === 'string') {
    void (async () => {
      const result = await translateTextWithGoogle({
        text: message.text as string,
        targetLang: typeof message.targetLang === 'string' ? message.targetLang : undefined,
        sourceLang: typeof message.sourceLang === 'string' ? message.sourceLang : undefined,
        pageLanguage: typeof message.pageLanguage === 'string' ? message.pageLanguage : undefined,
        navigatorLanguages: Array.isArray(message.navigatorLanguages)
          ? message.navigatorLanguages.filter((l): l is string => typeof l === 'string')
          : undefined
      });
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'OPEN_SELECTED_LINK' && typeof message.url === 'string') {
    void openSelectedLinkFromPage(message.url, sender?.tab).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  if (message.type === 'SEARCH_SELECTED_TEXT' && typeof message.query === 'string') {
    void searchSelectedTextFromPage(message.query, sender?.tab).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  if (message.type === 'SAVE_HIGHLIGHT_BOOKMARK' && typeof message.quote === 'string') {
    void saveHighlightBookmark({
      url: message.url,
      pageUrl: message.pageUrl,
      pageTitle: message.pageTitle,
      quote: message.quote,
      targetFolderId: message.targetFolderId,
      tab: sender?.tab
    }).then((result) => {
      sendResponse(result);
    });
    return true;
  }

  if (message.type === 'SYNC_HIGHLIGHT_PILL') {
    void syncHighlightPillContentScript(Boolean(message.injectIntoOpenTabs)).then((active) => {
      sendResponse({ ok: true, active });
    });
    return true;
  }

  // @chrome-workaround(sidepanel-open-user-gesture): chrome.sidePanel.open() requires a synchronous user gesture token; cannot be triggered by hover without click
  // CRITICAL: Must invoke chrome.sidePanel.open() SYNCHRONOUSLY before any await
  // so Chromium's transient user gesture token forwarded from the content script click stays valid!
  if (message.type === 'OPEN_SIDE_PANEL_FROM_EDGE') {
    const windowId =
      typeof sender?.tab?.windowId === 'number'
        ? sender.tab.windowId
        : typeof message.windowId === 'number'
        ? message.windowId
        : undefined;
    const tabId = typeof sender?.tab?.id === 'number' ? sender.tab.id : undefined;

    if (typeof windowId === 'number') {
      closingGuardUntilByWindow.delete(windowId);
      openingGuardUntilByWindow.set(windowId, Date.now() + 2500);
    }

    if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
      const openPromise =
        typeof windowId === 'number'
          ? chrome.sidePanel.open({ windowId })
          : typeof tabId === 'number'
          ? chrome.sidePanel.open({ tabId })
          : Promise.reject(new Error('Missing windowId and tabId'));

      openPromise
        .then(() => {
          if (typeof windowId === 'number') {
            void markSidePanelWindowState(windowId, true);
          }
          sendResponse({ ok: true });
        })
        .catch((err) => {
          if (typeof windowId === 'number') {
            openingGuardUntilByWindow.delete(windowId);
          }
          console.warn('[Arctic Background] Could not open sidePanel from edge trigger:', err);
          sendResponse({ ok: false, error: String(err) });
        });
      return true;
    }

    sendResponse({ ok: false, error: 'sidePanel.open unavailable' });
    return false;
  }

  if (message.type === 'SIDEPANEL_OPENING_IN_WINDOW' && typeof message.windowId === 'number') {
    closingGuardUntilByWindow.delete(message.windowId);
    openingGuardUntilByWindow.set(message.windowId, Date.now() + 2500);
    void markSidePanelWindowState(message.windowId, true)
      .then((openWindowIds) => {
        sendResponse({ ok: true, openWindowIds });
      })
      .catch(() => {
        sendResponse({ ok: false, openWindowIds: [] });
      });
    return true;
  }

  if (message.type === 'ACTIVATE_QUICK_ACCESS_FROM_EDGE' && typeof message.bookmarkId === 'string') {
    const windowId =
      typeof sender?.tab?.windowId === 'number'
        ? sender.tab.windowId
        : typeof message.windowId === 'number'
        ? message.windowId
        : undefined;
    void activateQuickAccessFromEdge(
      message.bookmarkId,
      windowId,
      Boolean(message.forceReset)
    )
      .then((ok) => {
        sendResponse({ ok });
      })
      .catch(() => {
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message.type === 'ACTIVATE_TODAY_TAB_FROM_EDGE' && typeof message.tabId === 'number') {
    const windowId =
      typeof sender?.tab?.windowId === 'number'
        ? sender.tab.windowId
        : typeof message.windowId === 'number'
        ? message.windowId
        : undefined;
    void activateTodayTabFromEdge(
      message.tabId,
      windowId,
      Boolean(message.forceReload)
    )
      .then((ok) => {
        sendResponse({ ok });
      })
      .catch(() => {
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message.type === 'CLOSE_TODAY_TAB_FROM_EDGE' && typeof message.tabId === 'number') {
    const windowId =
      typeof sender?.tab?.windowId === 'number'
        ? sender.tab.windowId
        : typeof message.windowId === 'number'
        ? message.windowId
        : undefined;
    void closeTodayTabFromEdge(message.tabId, windowId)
      .then((ok) => {
        sendResponse({ ok });
      })
      .catch(() => {
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message.type === 'GET_EDGE_FOLDER_FAVICONS' && Array.isArray(message.urls)) {
    const uniqueUrls = Array.from(
      new Set(
        message.urls
          .filter((u): u is string => typeof u === 'string' && u.length > 0)
          .slice(0, 80)
      )
    );
    void (async () => {
      try {
        const entries = await Promise.all(
          uniqueUrls.map(async (u) => [u, await resolveFaviconDataUrl(u)] as const)
        );
        const favicons: Record<string, string> = {};
        for (const [u, dataUrl] of entries) {
          if (dataUrl) favicons[u] = dataUrl;
        }
        sendResponse({ ok: true, favicons });
      } catch {
        sendResponse({ ok: false, favicons: {} });
      }
    })();
    return true;
  }

  if (message.type === 'GET_EDGE_TRIGGER_STATE') {
    const windowId =
      typeof sender?.tab?.windowId === 'number'
        ? sender.tab.windowId
        : typeof message.windowId === 'number'
        ? message.windowId
        : null;

    void (async () => {
      try {
        const [openWindowIds, local, hasPerm] = await Promise.all([
          getStoredOpenWindowIds(),
          chrome.storage.local.get(['edgeTriggerEnabled', 'edgeTriggerMode', 'sidebarDockSide']),
          hasEdgeTriggerHostPermission()
        ]);
        const isOpenInWin = typeof windowId === 'number' && openWindowIds.includes(windowId);
        // Optimization: skip resolving bookmark trees & favicons when full sidebar is open or edge trigger is off
        const shouldLoadItems = Boolean(local.edgeTriggerEnabled) && !isOpenInWin;
        const [railData, detectedSide] = await Promise.all([
          shouldLoadItems
            ? getEdgeRailDataForWindow(windowId)
            : Promise.resolve({
                quickAccessItems: [],
                spaceItems: [],
                todayTabItems: [],
                spaceName: 'Home'
              }),
          syncSidePanelLayoutSide(local.sidebarDockSide)
        ]);
        const side =
          detectedSide ||
          (local.sidebarDockSide === 'left' || local.sidebarDockSide === 'right'
            ? local.sidebarDockSide
            : 'left');
        const mode = local.edgeTriggerMode === 'hover' ? 'hover' : 'push';
        const collapsedAt =
          typeof windowId === 'number' ? recentlyCollapsedAtByWindow.get(windowId) || 0 : 0;
        const justCollapsed = collapsedAt > 0 && Date.now() - collapsedAt < 2500;

        sendResponse({
          windowId,
          openWindowIds,
          edgeTriggerEnabled: Boolean(local.edgeTriggerEnabled) && hasPerm,
          mode,
          side,
          justCollapsed,
          quickAccessItems: railData.quickAccessItems,
          spaceItems: railData.spaceItems,
          todayTabItems: railData.todayTabItems,
          spaceName: railData.spaceName
        });
      } catch {
        sendResponse({
          windowId,
          openWindowIds: [],
          edgeTriggerEnabled: false,
          mode: 'push',
          side: 'left',
          justCollapsed: false,
          quickAccessItems: [],
          spaceItems: [],
          todayTabItems: [],
          spaceName: 'Home'
        });
      }
    })();
    return true;
  }

  if (message.type === 'RECONCILE_DUE_REMINDERS') {
    void reconcileReminders()
      .then(() => {
        sendResponse({ ok: true });
      })
      .catch(() => {
        sendResponse({ ok: false });
      });
    return true;
  }

  if (message.type === 'SYNC_EDGE_TRIGGER') {
    void syncEdgeTriggerContentScript(Boolean(message.injectIntoOpenTabs))
      .then((active) => {
        sendResponse({ ok: true, active });
      })
      .catch(() => {
        sendResponse({ ok: false, active: false });
      });
    return true;
  }

  if (message.type === 'PREPARE_HIDE_SIDEBAR') {
    const initialWinId = typeof message.windowId === 'number' ? message.windowId : undefined;
    if (typeof initialWinId === 'number') {
      openingGuardUntilByWindow.delete(initialWinId);
      closingGuardUntilByWindow.set(initialWinId, Date.now() + 1200);
      for (const [port, pWinId] of sidePanelPorts.entries()) {
        if (pWinId === initialWinId) {
          sidePanelPorts.delete(port);
        }
      }
    }
    void (async () => {
      try {
        let winId = initialWinId;
        if (typeof winId !== 'number' && chrome.windows?.getCurrent) {
          try {
            const currentWin = await chrome.windows.getCurrent();
            if (typeof currentWin?.id === 'number') {
              winId = currentWin.id;
              openingGuardUntilByWindow.delete(winId);
              closingGuardUntilByWindow.set(winId, Date.now() + 1200);
              for (const [port, pWinId] of sidePanelPorts.entries()) {
                if (pWinId === winId) {
                  sidePanelPorts.delete(port);
                }
              }
            }
          } catch {
            // ignore
          }
        }
        // Ensure content script is registered/injected first so the subsequent visibility broadcast is received cleanly
        const active = await syncEdgeTriggerContentScript(Boolean(message.injectIntoOpenTabs), true);
        if (typeof winId === 'number') {
          await markSidePanelWindowState(winId, false, true);
        }
        sendResponse({ ok: true, active });
      } catch {
        sendResponse({ ok: false, active: false });
      }
    })();
    return true;
  }

  if (message.type === 'SIDEPANEL_WILL_CLOSE' && typeof message.windowId === 'number') {
    openingGuardUntilByWindow.delete(message.windowId);
    closingGuardUntilByWindow.set(message.windowId, Date.now() + 1200);
    for (const [port, winId] of sidePanelPorts.entries()) {
      if (winId === message.windowId) {
        sidePanelPorts.delete(port);
      }
    }
    void markSidePanelWindowState(message.windowId, false, true)
      .then((openWindowIds) => {
        sendResponse({ ok: true, openWindowIds });
      })
      .catch(() => {
        sendResponse({ ok: false, openWindowIds: [] });
      });
    return true;
  }

  return false;
}

if (chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
}

if (chrome.tabs && chrome.tabs.onAttached) {
  chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
    void (async () => {
      const openWindowIds = await getStoredOpenWindowIds();
      await chrome.tabs
        .sendMessage(tabId, {
          type: 'EDGE_WINDOW_CHANGED',
          windowId: attachInfo.newWindowId,
          openWindowIds
        })
        .catch(() => {});
      scheduleEdgeItemsBroadcast(attachInfo.newWindowId);
    })();
  });
}

if (chrome.tabs && 'onDetached' in chrome.tabs) {
  chrome.tabs.onDetached?.addListener((_tabId, detachInfo) => {
    scheduleEdgeItemsBroadcast(detachInfo.oldWindowId);
  });
}

if (chrome.tabs && 'onMoved' in chrome.tabs) {
  chrome.tabs.onMoved?.addListener((_tabId, moveInfo) => {
    scheduleEdgeItemsBroadcast(moveInfo.windowId);
  });
}

if (chrome.windows && chrome.windows.onRemoved) {
  chrome.windows.onRemoved.addListener((windowId) => {
    openingGuardUntilByWindow.delete(windowId);
    closingGuardUntilByWindow.delete(windowId);
    recentlyCollapsedAtByWindow.delete(windowId);
    for (const [port, winId] of sidePanelPorts.entries()) {
      if (winId === windowId) {
        sidePanelPorts.delete(port);
      }
    }
    void markSidePanelWindowState(windowId, false, false, { skipBroadcast: true });
  });
}

if (chrome.permissions && 'onRemoved' in chrome.permissions) {
  (
    chrome.permissions as typeof chrome.permissions & {
      onRemoved?: { addListener: (cb: () => void) => void };
    }
  ).onRemoved?.addListener(() => {
    void syncEdgeTriggerContentScript(false);
    void syncHighlightPillContentScript(false);
  });
}

if (chrome.permissions && 'onAdded' in chrome.permissions) {
  (
    chrome.permissions as typeof chrome.permissions & {
      onAdded?: { addListener: (cb: () => void) => void };
    }
  ).onAdded?.addListener(() => {
    void syncEdgeTriggerContentScript(true, true);
    void syncHighlightPillContentScript(true);
  });
}
