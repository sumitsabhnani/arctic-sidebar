import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useBookmarks } from './hooks/useBookmarks';
import { useTabBindings } from './hooks/useTabBindings';
import { Header } from './components/Header';
import { SettingsModal } from './components/SettingsModal';
import { QuickAccessGrid } from './components/QuickAccessGrid';
import { FolderNode } from './components/FolderNode';
import { BookmarkRow } from './components/BookmarkRow';
import { OpenTabsSection } from './components/OpenTabsSection';
import { SpacesSwitcher } from './components/SpacesSwitcher';
import { ScratchpadPanel } from './components/ScratchpadDrawer';
import { ReminderPopover } from './components/ReminderPopover';
import { UrlEditorModal } from './components/UrlEditorModal';
import { useReminders } from './hooks/useReminders';
import { useUrlEditorBridge } from './hooks/useUrlEditorBridge';
import { ContextMenu, type ContextMenuItem } from './components/ContextMenu';
import type {
  TabBinding,
  LocalSettings,
  ColorThemeId,
  ThemeMode,
  EdgeTriggerMode,
  HighlightPillActions,
  StoredHighlightMeta
} from '../types';
import {
  applyThemeToDocument,
  isComfortColorTheme,
  isValidColorTheme,
  isValidThemeMode,
  persistThemeBootstrap,
  readThemeBootstrap,
  resolveEffectiveTheme
} from './utils/theme';
import {
  getEffectiveTabUrl,
  isScratchpadUrl,
  normalizeNavigationInput
} from './utils/url';
import { captureVerifiedTabFavicon, hydrateFaviconCache } from './utils/faviconCache';
import { scrollElementIntoContainerView } from './utils/scrollIntoView';
import {
  focusActiveMediaOrPageInTab,
  forwardKeyToTab,
  forwardTerminalKeyToTab,
  forwardTerminalPasteToTab,
  getKnownTabHasTerminal,
  isBridgedTabKey,
  isBridgedTerminalKey,
  isInjectableWebUrl,
  subscribeTabTerminalState
} from './utils/tabPageFocus';
import {
  DEFAULT_HIGHLIGHT_PILL_ACTIONS,
  HIGHLIGHTS_STORAGE_KEY,
  getActiveTabHighlightSelection,
  hasTextFragment,
  normalizeHighlightPillActions,
  removeStoredHighlights,
  scrollToHighlightInTab
} from './utils/highlight';
import { upsertPersistedBindings } from './utils/reconcileBindings';
import { useFlipAnimation } from './hooks/useFlipAnimation';
import { endDragSession, parseDragPayload, useActiveDrag } from './utils/dnd';
import { Loader2, FolderPlus, Folder, Check, X, Bell, PanelLeft, PanelLeftClose, Keyboard, FileWarning, ChevronDown } from 'lucide-react';

const EDGE_TRIGGER_ORIGINS = ['http://*/*', 'https://*/*'];

function findAncestorFolderIdsForBookmark(
  nodes: chrome.bookmarks.BookmarkTreeNode[],
  targetBookmarkId: string,
  ancestors: string[] = []
): string[] | null {
  for (const node of nodes) {
    if (node.id === targetBookmarkId) {
      return ancestors;
    }
    if (node.children && node.children.length > 0) {
      const found = findAncestorFolderIdsForBookmark(node.children, targetBookmarkId, [
        ...ancestors,
        node.id
      ]);
      if (found) return found;
    }
  }
  return null;
}

function subtreeContainsNodeId(
  node: chrome.bookmarks.BookmarkTreeNode,
  targetId: string
): boolean {
  if (node.id === targetId) return true;
  if (node.children) {
    for (const child of node.children) {
      if (subtreeContainsNodeId(child, targetId)) return true;
    }
  }
  return false;
}

export const App: React.FC = () => {
  const {
    quickAccessNode,
    workspaceNode,
    allSpaceBookmarkNodes,
    allFolders,
    collapsedFolderIds,
    toggleFolderCollapse,
    expandFoldersById,
    spaces,
    activeSpaceId,
    selectSpace,
    createSpace,
    renameSpace,
    deleteSpace,
    moveNodeToSpace,
    activeFolderIds,
    setQuickAccessFolderId,
    setWorkspaceFolderId,
    resetToDefaultFolders,
    createFolder,
    renameBookmarkOrFolder,
    updateBookmarkUrl,
    removeBookmarkOrFolder,
    removeMultipleBookmarksOrFolders,
    moveBookmarks,
    insertOptimisticBookmarks,
    loading
  } = useBookmarks();

  const {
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
    handleCloseTab: rawHandleCloseTab,
    closeMultipleTabs,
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
    dismissFileAccessNotice
  } = useTabBindings(activeSpaceId);

  // Cross-Device Scratchpad (text state is isolated inside ScratchpadPanel so keystrokes never re-render App)
  const [isScratchpadOpen, setIsScratchpadOpen] = useState<boolean>(false);
  const [hasScratchpadText, setHasScratchpadText] = useState<boolean>(false);
  const toggleScratchpadOpen = useCallback(() => {
    setIsScratchpadOpen((prev) => !prev);
  }, []);

  // Tab Reminders
  const {
    firedReminders,
    getReminderForBookmark,
    getReminderForTab,
    createOrUpdateReminder,
    deleteReminder,
    snoozeReminder,
    dismissReminder,
    openAndDismissReminder
  } = useReminders();

  // Active Reminder Popover Anchor
  const [activeReminderTarget, setActiveReminderTarget] = useState<{
    target: {
      type: 'bookmark' | 'tab';
      bookmarkId?: string;
      tabId?: number;
      url: string;
      title: string;
    };
    anchorRect: DOMRect;
  } | null>(null);

  // Theme State (seeded synchronously from bootstrap cache to prevent light-mode flash)
  const [theme, setTheme] = useState<ThemeMode>(() => readThemeBootstrap().theme);
  const [colorTheme, setColorTheme] = useState<ColorThemeId>(() => readThemeBootstrap().colorTheme);
  const {
    isUrlEditorOpen,
    sidebarRequest: sidebarUrlEditorRequest,
    canPromoteToCenterScreen,
    openUrlEditor,
    promoteSidebarToCenterScreen,
    handleSidebarSubmit: handleSidebarUrlEditorSubmit,
    handleSidebarCancel: handleSidebarUrlEditorCancel,
    renderFocusProxy
  } = useUrlEditorBridge({ theme, colorTheme });
  const [quickAccessDensity, setQuickAccessDensity] = useState<'relaxed' | 'compact'>('relaxed');
  const [tabsDensity, setTabsDensity] = useState<'relaxed' | 'compact'>('compact');
  const [showMemorySaverBar, setShowMemorySaverBar] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [edgeTriggerEnabled, setEdgeTriggerEnabled] = useState<boolean>(false);
  const [edgeTriggerMode, setEdgeTriggerMode] = useState<EdgeTriggerMode>('push');
  const [tabPageFocusEnabled, setTabPageFocusEnabled] = useState<boolean>(true);
  const [highlightPillEnabled, setHighlightPillEnabled] = useState<boolean>(true);
  const [highlightPillActions, setHighlightPillActions] = useState<HighlightPillActions>(() => ({
    ...DEFAULT_HIGHLIGHT_PILL_ACTIONS
  }));
  const [highlightsByBookmarkId, setHighlightsByBookmarkId] = useState<
    Record<string, StoredHighlightMeta>
  >({});
  const [hasDismissedPageFocusTip, setHasDismissedPageFocusTip] = useState<boolean>(false);
  const [showPageFocusPermissionHint, setShowPageFocusPermissionHint] = useState<boolean>(false);
  const [hasEdgeHostPermission, setHasEdgeHostPermission] = useState<boolean>(false);
  const lastForwardedKeyAtRef = React.useRef<number>(0);
  const [sidebarDockSide, setSidebarDockSide] = useState<'left' | 'right'>('left');
  const [showEdgeTriggerPrompt, setShowEdgeTriggerPrompt] = useState<boolean>(false);
  const sidePanelWindowIdRef = React.useRef<number | null>(null);
  const isClosingPanelRef = React.useRef<boolean>(false);
  const mainScrollRef = React.useRef<HTMLDivElement>(null);
  const quickAccessScrollRef = React.useRef<HTMLDivElement>(null);
  const lastDockPointerCheckAtRef = React.useRef<number>(0);
  const [revealRequest, setRevealRequest] = useState<{
    tabId?: number;
    bookmarkId?: string;
    nonce: number;
  } | null>(null);
  const lastExpandedRevealNonceRef = React.useRef<number>(0);
  const prevSidebarActiveTabIdRef = React.useRef<number | null | undefined>(undefined);
  const pendingBookmarkScrollIdRef = React.useRef<string | null>(null);
  const activateSpaceMruTabRef = React.useRef<((spaceId: string) => Promise<void>) | null>(null);

  // Section Collapsed States
  const [collapsedSections, setCollapsedSections] = useState<{
    quickAccess: boolean;
    workspace: boolean;
    workspaceBySpaceId?: Record<string, boolean>;
    todayTabs: boolean;
  }>({
    quickAccess: false,
    workspace: false,
    workspaceBySpaceId: {},
    todayTabs: false
  });

  const isActiveSpaceCollapsed =
    collapsedSections.workspaceBySpaceId !== undefined
      ? Boolean(collapsedSections.workspaceBySpaceId[activeSpaceId])
      : Boolean(collapsedSections.workspace);

  useEffect(() => {
    void hydrateFaviconCache();
    chrome.storage.local.get(
      [
        'theme',
        'colorTheme',
        'collapsedSections',
        'quickAccessDensity',
        'tabsDensity',
        'densityMode',
        'showMemorySaverBar',
        'edgeTriggerEnabled',
        'edgeTriggerMode',
        'tabPageFocusEnabled',
        'highlightPillEnabled',
        'highlightPillActions',
        HIGHLIGHTS_STORAGE_KEY,
        'hasDismissedPageFocusTip',
        'sidebarDockSide',
        'openArcticSettings'
      ],
      (res) => {
        const nextTheme = isValidThemeMode(res.theme) ? res.theme : undefined;
        const nextColorTheme = isValidColorTheme(res.colorTheme) ? res.colorTheme : undefined;
        if (nextTheme) {
          setTheme(nextTheme);
        }
        if (nextColorTheme) {
          setColorTheme(nextColorTheme);
        }
        if (nextTheme || nextColorTheme) {
          persistThemeBootstrap({ theme: nextTheme, colorTheme: nextColorTheme });
        }
        const qaDensity = res.quickAccessDensity || res.densityMode;
        if (qaDensity === 'relaxed' || qaDensity === 'compact') {
          setQuickAccessDensity(qaDensity);
        }
        const tDensity = res.tabsDensity || res.densityMode;
        if (tDensity === 'relaxed' || tDensity === 'compact') {
          setTabsDensity(tDensity);
        }
        if (typeof res.showMemorySaverBar === 'boolean') {
          setShowMemorySaverBar(res.showMemorySaverBar);
        }
        if (typeof res.edgeTriggerEnabled === 'boolean') {
          setEdgeTriggerEnabled(res.edgeTriggerEnabled);
        }
        if (res.edgeTriggerMode === 'push' || res.edgeTriggerMode === 'hover') {
          setEdgeTriggerMode(res.edgeTriggerMode);
        }
        if (typeof res.tabPageFocusEnabled === 'boolean') {
          setTabPageFocusEnabled(res.tabPageFocusEnabled);
        }
        if (typeof res.highlightPillEnabled === 'boolean') {
          setHighlightPillEnabled(res.highlightPillEnabled);
        }
        if (res.highlightPillActions && typeof res.highlightPillActions === 'object') {
          setHighlightPillActions(normalizeHighlightPillActions(res.highlightPillActions));
        }
        if (res[HIGHLIGHTS_STORAGE_KEY] && typeof res[HIGHLIGHTS_STORAGE_KEY] === 'object') {
          setHighlightsByBookmarkId(
            res[HIGHLIGHTS_STORAGE_KEY] as Record<string, StoredHighlightMeta>
          );
        }
        if (typeof res.hasDismissedPageFocusTip === 'boolean') {
          setHasDismissedPageFocusTip(res.hasDismissedPageFocusTip);
        }
        if (res.sidebarDockSide === 'left' || res.sidebarDockSide === 'right') {
          setSidebarDockSide(res.sidebarDockSide);
        }
        if (res.collapsedSections && typeof res.collapsedSections === 'object') {
          const incoming = res.collapsedSections as Partial<{
            quickAccess: boolean;
            workspace: boolean;
            workspaceBySpaceId: Record<string, boolean>;
            todayTabs: boolean;
          }>;
          setCollapsedSections((prev) => ({
            ...prev,
            ...incoming,
            workspaceBySpaceId:
              incoming.workspaceBySpaceId && typeof incoming.workspaceBySpaceId === 'object'
                ? { ...incoming.workspaceBySpaceId }
                : incoming.workspace !== undefined
                ? undefined
                : prev.workspaceBySpaceId
          }));
        }
        if (res.openArcticSettings) {
          setIsSettingsOpen(true);
          try {
            chrome.storage.local.remove('openArcticSettings');
          } catch {
            // ignore
          }
        }
      }
    );

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName === 'local') {
        if (changes.theme && isValidThemeMode(changes.theme.newValue)) {
          setTheme(changes.theme.newValue);
          persistThemeBootstrap({ theme: changes.theme.newValue });
        }
        if (changes.colorTheme && isValidColorTheme(changes.colorTheme.newValue)) {
          setColorTheme(changes.colorTheme.newValue);
          persistThemeBootstrap({ colorTheme: changes.colorTheme.newValue });
        }
        if (changes.quickAccessDensity && (changes.quickAccessDensity.newValue === 'relaxed' || changes.quickAccessDensity.newValue === 'compact')) {
          setQuickAccessDensity(changes.quickAccessDensity.newValue);
        }
        if (changes.tabsDensity && (changes.tabsDensity.newValue === 'relaxed' || changes.tabsDensity.newValue === 'compact')) {
          setTabsDensity(changes.tabsDensity.newValue);
        }
        if (changes.showMemorySaverBar && typeof changes.showMemorySaverBar.newValue === 'boolean') {
          setShowMemorySaverBar(changes.showMemorySaverBar.newValue);
        }
        if (changes.edgeTriggerEnabled && typeof changes.edgeTriggerEnabled.newValue === 'boolean') {
          setEdgeTriggerEnabled(changes.edgeTriggerEnabled.newValue);
        }
        if (
          changes.edgeTriggerMode &&
          (changes.edgeTriggerMode.newValue === 'push' ||
            changes.edgeTriggerMode.newValue === 'hover')
        ) {
          setEdgeTriggerMode(changes.edgeTriggerMode.newValue);
        }
        if (
          changes.tabPageFocusEnabled &&
          typeof changes.tabPageFocusEnabled.newValue === 'boolean'
        ) {
          setTabPageFocusEnabled(changes.tabPageFocusEnabled.newValue);
        }
        if (
          changes.highlightPillEnabled &&
          typeof changes.highlightPillEnabled.newValue === 'boolean'
        ) {
          setHighlightPillEnabled(changes.highlightPillEnabled.newValue);
        }
        if (changes.highlightPillActions !== undefined) {
          setHighlightPillActions(
            normalizeHighlightPillActions(changes.highlightPillActions.newValue)
          );
        }
        if (changes[HIGHLIGHTS_STORAGE_KEY]) {
          setHighlightsByBookmarkId(
            (changes[HIGHLIGHTS_STORAGE_KEY].newValue as Record<string, StoredHighlightMeta>) || {}
          );
        }
        if (
          changes.hasDismissedPageFocusTip &&
          typeof changes.hasDismissedPageFocusTip.newValue === 'boolean'
        ) {
          setHasDismissedPageFocusTip(changes.hasDismissedPageFocusTip.newValue);
        }
        if (
          changes.sidebarDockSide &&
          (changes.sidebarDockSide.newValue === 'left' || changes.sidebarDockSide.newValue === 'right')
        ) {
          setSidebarDockSide(changes.sidebarDockSide.newValue);
        }
        if (changes.collapsedSections && changes.collapsedSections.newValue && typeof changes.collapsedSections.newValue === 'object') {
          const incoming = changes.collapsedSections.newValue as Partial<{
            quickAccess: boolean;
            workspace: boolean;
            workspaceBySpaceId: Record<string, boolean>;
            todayTabs: boolean;
          }>;
          setCollapsedSections((prev) => ({
            ...prev,
            ...incoming,
            workspaceBySpaceId:
              incoming.workspaceBySpaceId && typeof incoming.workspaceBySpaceId === 'object'
                ? { ...incoming.workspaceBySpaceId }
                : incoming.workspace !== undefined
                ? undefined
                : prev.workspaceBySpaceId
          }));
        }
        if (changes.openArcticSettings && changes.openArcticSettings.newValue) {
          setIsSettingsOpen(true);
          try {
            chrome.storage.local.remove('openArcticSettings');
          } catch {
            // ignore
          }
        }
      }
    };

    const handleRuntimeMessage = (message: {
      type?: string;
      spaceId?: string;
      revealTabId?: number;
      revealBookmarkId?: string;
    }) => {
      if (message && message.type === 'OPEN_ARCTIC_SETTINGS') {
        setIsSettingsOpen(true);
      }
      if (
        message &&
        message.type === 'ACTIVATE_SPACE_MRU_TAB' &&
        typeof message.spaceId === 'string'
      ) {
        void activateSpaceMruTabRef.current?.(message.spaceId);
      }
      if (
        message &&
        (message.type === 'REFRESH_TABS' || message.type === 'REVEAL_TAB_IN_SIDEBAR') &&
        (typeof message.revealTabId === 'number' ||
          typeof message.revealBookmarkId === 'string')
      ) {
        setRevealRequest({
          tabId: message.revealTabId,
          bookmarkId: message.revealBookmarkId,
          nonce: Date.now() + Math.random()
        });
      }
    };

    if (chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChange);
    }
    if (chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }
    return () => {
      if (chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(handleStorageChange);
      }
      if (chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
      }
    };
  }, []);

  useEffect(() => {
    applyThemeToDocument(theme, colorTheme);

    if (theme === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      let mediaQuery: MediaQueryList;
      try {
        mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      } catch {
        return;
      }
      const handleChange = (e: MediaQueryListEvent) => {
        applyThemeToDocument(e.matches ? 'dark' : 'light', colorTheme);
      };
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleChange);
        return () => mediaQuery.removeEventListener('change', handleChange);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(handleChange);
        return () => mediaQuery.removeListener(handleChange);
      }
    }
  }, [theme, colorTheme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const currentEffective = resolveEffectiveTheme(prev, colorTheme);
      const next: ThemeMode = currentEffective === 'dark' ? 'light' : 'dark';
      persistThemeBootstrap({ theme: next });
      chrome.storage.local.set({ theme: next } as LocalSettings);
      return next;
    });
  }, [colorTheme]);

  const handleSelectThemeMode = useCallback((mode: ThemeMode) => {
    setTheme(mode);
    persistThemeBootstrap({ theme: mode });
    chrome.storage.local.set({ theme: mode } as LocalSettings);
  }, []);

  const handleSelectColorTheme = useCallback((newTheme: ColorThemeId) => {
    setColorTheme(newTheme);
    if (isComfortColorTheme(newTheme)) {
      setTheme('soft');
      persistThemeBootstrap({ theme: 'soft', colorTheme: newTheme });
      chrome.storage.local.set({ theme: 'soft', colorTheme: newTheme } as LocalSettings);
    } else {
      persistThemeBootstrap({ colorTheme: newTheme });
      chrome.storage.local.set({ colorTheme: newTheme } as LocalSettings);
    }
  }, []);

  const toggleSectionCollapse = useCallback(
    (section: 'quickAccess' | 'workspace' | 'todayTabs') => {
      setCollapsedSections((prev) => {
        if (section === 'workspace') {
          const currentBySpace = prev.workspaceBySpaceId ?? {};
          const wasCollapsed =
            prev.workspaceBySpaceId !== undefined
              ? Boolean(currentBySpace[activeSpaceId])
              : Boolean(prev.workspace);
          const updated = {
            ...prev,
            workspace: false,
            workspaceBySpaceId: {
              ...currentBySpace,
              [activeSpaceId]: !wasCollapsed
            }
          };
          chrome.storage.local.set({ collapsedSections: updated } as LocalSettings);
          return updated;
        }
        const updated = {
          ...prev,
          [section]: !prev[section]
        };
        chrome.storage.local.set({ collapsedSections: updated } as LocalSettings);
        return updated;
      });
    },
    [activeSpaceId]
  );

  const handleToggleQuickAccessDensity = useCallback((mode: 'relaxed' | 'compact') => {
    setQuickAccessDensity(mode);
    chrome.storage.local.set({ quickAccessDensity: mode } as LocalSettings);
  }, []);

  const handleToggleTabsDensity = useCallback((mode: 'relaxed' | 'compact') => {
    setTabsDensity(mode);
    chrome.storage.local.set({ tabsDensity: mode } as LocalSettings);
  }, []);

  const handleToggleMemorySaverBar = useCallback((show: boolean) => {
    setShowMemorySaverBar(show);
    chrome.storage.local.set({ showMemorySaverBar: show } as LocalSettings);
  }, []);

  // Track Side Panel open/close lifecycle via runtime port & check optional host permissions
  useEffect(() => {
    let unmounted = false;
    let port: chrome.runtime.Port | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    if (chrome?.permissions?.contains) {
      Promise.resolve(chrome.permissions.contains({ origins: EDGE_TRIGGER_ORIGINS }))
        .then((granted) => {
          if (!unmounted) {
            setHasEdgeHostPermission(Boolean(granted));
          }
        })
        .catch(() => {});
    }

    const sp = chrome?.sidePanel as typeof chrome.sidePanel & {
      getLayout?: () => Promise<{ side?: 'left' | 'right' }>;
    };
    if (sp && typeof sp.getLayout === 'function') {
      sp.getLayout()
        .then((layout) => {
          if (!unmounted && (layout?.side === 'left' || layout?.side === 'right')) {
            setSidebarDockSide(layout.side);
            chrome.storage.local.set({ sidebarDockSide: layout.side } as LocalSettings);
          }
        })
        .catch(() => {});
    }

    const connectPort = (winId: number) => {
      if (unmounted || !chrome?.runtime?.connect) return;
      try {
        port = chrome.runtime.connect({ name: 'arctic-sidepanel' });
        port.postMessage({ type: 'SIDEPANEL_INIT', windowId: winId });
        port.onDisconnect.addListener(() => {
          void chrome.runtime?.lastError;
          port = null;
          if (!unmounted && !isClosingPanelRef.current) {
            reconnectTimer = setTimeout(() => connectPort(winId), 250);
          }
        });
      } catch {
        // ignore if connect unavailable in test environment
      }
    };

    if (chrome?.windows?.getCurrent) {
      chrome.windows.getCurrent((win) => {
        if (unmounted || !win || typeof win.id !== 'number') return;
        sidePanelWindowIdRef.current = win.id;
        connectPort(win.id);
      });
    }

    const handlePageHide = () => {
      if (isClosingPanelRef.current) return;
      const winId = sidePanelWindowIdRef.current;
      if (typeof winId === 'number') {
        try {
          chrome.runtime?.sendMessage?.({ type: 'SIDEPANEL_WILL_CLOSE', windowId: winId });
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      window.removeEventListener('pagehide', handlePageHide);
      try {
        port?.disconnect();
      } catch {
        // ignore
      }
    };
  }, []);

  // @chrome-workaround(sidepanel-close-and-visibility): Coordinate side panel closing via port/messages + window.close() until chrome.sidePanel.close() and onOpened/onClosed events are universally available
  const prepareAndCloseSidePanel = useCallback(async (injectIntoOpenTabs: boolean) => {
    isClosingPanelRef.current = true;
    let winId = sidePanelWindowIdRef.current;
    if (typeof winId !== 'number' && chrome?.windows?.getCurrent) {
      try {
        const win = await chrome.windows.getCurrent();
        if (typeof win?.id === 'number') {
          winId = win.id;
          sidePanelWindowIdRef.current = win.id;
        }
      } catch {
        // ignore
      }
    }

    // Dispatch close preparation to the background service worker WITHOUT awaiting its roundtrip
    // before window.close() so Chrome begins animating the Side Panel closed immediately at t=0ms
    // instead of stalling while content scripts or broadcasts run.
    if (injectIntoOpenTabs) {
      try {
        Promise.resolve(
          chrome.runtime?.sendMessage?.({
            type: 'PREPARE_HIDE_SIDEBAR',
            windowId: typeof winId === 'number' ? winId : undefined,
            injectIntoOpenTabs: true
          })
        ).catch(() => {});
      } catch {
        // ignore
      }
    } else if (typeof winId === 'number') {
      try {
        Promise.resolve(
          chrome.runtime?.sendMessage?.({
            type: 'SIDEPANEL_WILL_CLOSE',
            windowId: winId
          })
        ).catch(() => {});
      } catch {
        // ignore
      }
    }

    if (typeof window !== 'undefined' && typeof window.close === 'function') {
      window.close();
    }
  }, []);

  const handleHideSidebarClick = useCallback(() => {
    if (edgeTriggerEnabled && hasEdgeHostPermission) {
      void prepareAndCloseSidePanel(true);
      return;
    }
    setShowEdgeTriggerPrompt(true);
  }, [edgeTriggerEnabled, hasEdgeHostPermission, prepareAndCloseSidePanel]);

  const handleEnableEdgeTriggerAndHide = useCallback(() => {
    const finalizeEnableAndHide = async () => {
      setHasEdgeHostPermission(true);
      setEdgeTriggerEnabled(true);
      setShowEdgeTriggerPrompt(false);
      await chrome.storage.local.set({ edgeTriggerEnabled: true } as LocalSettings);
      await prepareAndCloseSidePanel(true);
    };

    // CRITICAL: Call chrome.permissions.request synchronously in the click handler
    // to preserve Chrome's transient user gesture requirement.
    if (!hasEdgeHostPermission && chrome?.permissions?.request) {
      Promise.resolve(chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS }))
        .then((granted) => {
          if (granted) {
            void finalizeEnableAndHide();
          }
        })
        .catch(() => {});
      return;
    }

    void finalizeEnableAndHide();
  }, [hasEdgeHostPermission, prepareAndCloseSidePanel]);

  const handleHideWithoutEdgeTrigger = useCallback(() => {
    setShowEdgeTriggerPrompt(false);
    void prepareAndCloseSidePanel(false);
  }, [prepareAndCloseSidePanel]);

  const handleToggleEdgeTrigger = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setEdgeTriggerEnabled(false);
        chrome.storage.local.set({ edgeTriggerEnabled: false } as LocalSettings);
        try {
          chrome.runtime?.sendMessage?.({ type: 'SYNC_EDGE_TRIGGER', injectIntoOpenTabs: false });
        } catch {
          // ignore
        }
        return;
      }

      const activate = () => {
        setHasEdgeHostPermission(true);
        setEdgeTriggerEnabled(true);
        chrome.storage.local.set({ edgeTriggerEnabled: true } as LocalSettings);
        try {
          chrome.runtime?.sendMessage?.({ type: 'SYNC_EDGE_TRIGGER', injectIntoOpenTabs: true });
        } catch {
          // ignore
        }
      };

      if (!hasEdgeHostPermission && chrome?.permissions?.request) {
        Promise.resolve(chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS }))
          .then((granted) => {
            if (granted) {
              activate();
            }
          })
          .catch(() => {});
        return;
      }

      activate();
    },
    [hasEdgeHostPermission]
  );

  const handleChangeEdgeTriggerMode = useCallback((nextMode: EdgeTriggerMode) => {
    setEdgeTriggerMode(nextMode);
    chrome.storage.local.set({ edgeTriggerMode: nextMode } as LocalSettings);
  }, []);

  const effectiveActiveTabUrl = useMemo(() => {
    if (activeTabUrl) return activeTabUrl;
    if (typeof activeTabId === 'number') {
      const bmId = bookmarkIdByTabId[activeTabId];
      if (bmId && bindingsByBookmarkId[bmId]) {
        return bindingsByBookmarkId[bmId].currentUrl || bindingsByBookmarkId[bmId].originalUrl || '';
      }
    }
    return '';
  }, [activeTabUrl, activeTabId, bookmarkIdByTabId, bindingsByBookmarkId]);

  const handleToggleTabPageFocus = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setTabPageFocusEnabled(false);
        setShowPageFocusPermissionHint(false);
        chrome.storage.local.set({ tabPageFocusEnabled: false } as LocalSettings);
        return;
      }

      const activate = () => {
        setHasEdgeHostPermission(true);
        setTabPageFocusEnabled(true);
        setShowPageFocusPermissionHint(false);
        chrome.storage.local.set({ tabPageFocusEnabled: true } as LocalSettings);
        if (typeof activeTabId === 'number' && isInjectableWebUrl(effectiveActiveTabUrl)) {
          void focusActiveMediaOrPageInTab(activeTabId, effectiveActiveTabUrl);
        }
      };

      if (!hasEdgeHostPermission && chrome?.permissions?.request) {
        Promise.resolve(chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS }))
          .then((granted) => {
            if (granted) {
              activate();
            }
          })
          .catch(() => {});
        return;
      }

      activate();
    },
    [hasEdgeHostPermission, activeTabId, effectiveActiveTabUrl]
  );

  const handleToggleHighlightPill = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setHighlightPillEnabled(false);
        chrome.storage.local.set({ highlightPillEnabled: false } as LocalSettings);
        try {
          chrome.runtime?.sendMessage?.({
            type: 'SYNC_HIGHLIGHT_PILL',
            injectIntoOpenTabs: false
          });
        } catch {
          // ignore
        }
        return;
      }

      const activate = () => {
        setHasEdgeHostPermission(true);
        setHighlightPillEnabled(true);
        chrome.storage.local.set({ highlightPillEnabled: true } as LocalSettings);
        try {
          chrome.runtime?.sendMessage?.({
            type: 'SYNC_HIGHLIGHT_PILL',
            injectIntoOpenTabs: true
          });
        } catch {
          // ignore
        }
      };

      if (!hasEdgeHostPermission && chrome?.permissions?.request) {
        Promise.resolve(chrome.permissions.request({ origins: EDGE_TRIGGER_ORIGINS }))
          .then((granted) => {
            if (granted) {
              activate();
            }
          })
          .catch(() => {});
        return;
      }

      activate();
    },
    [hasEdgeHostPermission]
  );

  const handleChangeHighlightPillActions = useCallback((nextActions: HighlightPillActions) => {
    const normalized = normalizeHighlightPillActions(nextActions);
    setHighlightPillActions(normalized);
    chrome.storage.local.set({ highlightPillActions: normalized } as LocalSettings);
  }, []);

  const handleCopyActiveTabUrl = useCallback(
    async (_fallbackUrl: string): Promise<{ copiedHighlight?: boolean } | void> => {
      if (typeof activeTabId !== 'number') return;
      const sel = await getActiveTabHighlightSelection(activeTabId, effectiveActiveTabUrl);
      if (sel && sel.highlightUrl) {
        try {
          await navigator.clipboard.writeText(sel.highlightUrl);
          return { copiedHighlight: true };
        } catch {
          // ignore
        }
      }
    },
    [activeTabId, effectiveActiveTabUrl]
  );

  const [copyFeedbackSignal, setCopyFeedbackSignal] = useState<{
    nonce: number;
    copiedHighlight?: boolean;
  } | null>(null);
  const copyFeedbackSeqRef = React.useRef<number>(0);

  const triggerCopyActiveTabUrlShortcut = useCallback(() => {
    const rawUrl = activeTabUrlRef.current || '';
    if (
      !rawUrl ||
      rawUrl === 'about:blank' ||
      rawUrl.startsWith('chrome://newtab') ||
      rawUrl.includes('/newtab.html') ||
      rawUrl.includes('/command.html')
    ) {
      return;
    }
    if (navigator.clipboard?.writeText) {
      Promise.resolve(navigator.clipboard.writeText(rawUrl)).catch(() => {});
    }
    const seq = ++copyFeedbackSeqRef.current;
    setCopyFeedbackSignal({ nonce: seq, copiedHighlight: false });
    void Promise.resolve(handleCopyActiveTabUrl(rawUrl))
      .then((res) => {
        if (copyFeedbackSeqRef.current === seq && res && res.copiedHighlight) {
          const highlightSeq = ++copyFeedbackSeqRef.current;
          setCopyFeedbackSignal({ nonce: highlightSeq, copiedHighlight: true });
        }
      })
      .catch(() => {});
  }, [handleCopyActiveTabUrl]);

  const dismissPageFocusPermissionHint = useCallback(() => {
    setShowPageFocusPermissionHint(false);
    setHasDismissedPageFocusTip(true);
    chrome.storage.local.set({ hasDismissedPageFocusTip: true } as LocalSettings);
  }, []);

  // First-run Left-Side Tip State
  const [showLeftSideTip, setShowLeftSideTip] = useState(false);

  const dismissLeftSideTip = useCallback(() => {
    setShowLeftSideTip(false);
    chrome.storage.local.set({ hasDismissedLeftSideTip: true } as LocalSettings);
  }, []);

  useEffect(() => {
    let resolved = false;
    let cleanupListeners = () => {};

    chrome.storage.local.get(
      [
        'hasDismissedLeftSideTip',
        'spaces',
        'workspaceFolderId',
        'quickAccessFolderId',
        'collapsedFolderIds',
        'theme',
        'colorTheme',
        'densityMode',
        'quickAccessDensity',
        'tabsDensity',
        'showMemorySaverBar',
        'autoArchiveInterval'
      ],
      async (res) => {
        if (res.hasDismissedLeftSideTip) {
          resolved = true;
          return;
        }

        // Suppress if user already had Arctic installed previously
        const hasExistingConfig = Boolean(
          (Array.isArray(res.spaces) && res.spaces.length > 1) ||
            (Array.isArray(res.collapsedFolderIds) && res.collapsedFolderIds.length > 0) ||
            res.theme ||
            res.colorTheme ||
            res.densityMode ||
            res.quickAccessDensity ||
            res.tabsDensity ||
            res.showMemorySaverBar !== undefined ||
            res.autoArchiveInterval !== undefined
        );
        if (hasExistingConfig) {
          dismissLeftSideTip();
          resolved = true;
          return;
        }

        // 1. Check native Chrome 140+ side panel layout API if available
        if (typeof (chrome?.sidePanel as any)?.getLayout === 'function') {
          try {
            const layout = await (chrome.sidePanel as any).getLayout();
            if (layout && layout.side) {
              resolved = true;
              if (layout.side === 'left') {
                dismissLeftSideTip();
              } else if (layout.side === 'right') {
                setShowLeftSideTip(true);
              }
              return;
            }
          } catch {
            // Fall through to pointer/window detection
          }
        }

        // 2. Unit tests (JSDOM): Show tip so tests can verify dismissal & buttons
        const isJsdom =
          typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
        if (isJsdom) {
          setShowLeftSideTip(true);
          resolved = true;
          return;
        }

        // 3. Fallback for real browser: Detect docked position on first pointer interaction
        cleanupListeners = () => {
          window.removeEventListener('pointermove', handlePointer);
          window.removeEventListener('pointerdown', handlePointer);
          window.removeEventListener('mouseenter', handlePointer);
        };

        const handlePointer = (e: MouseEvent | PointerEvent) => {
          if (resolved) return;
          if (!chrome?.windows?.getCurrent) {
            resolved = true;
            cleanupListeners();
            setShowLeftSideTip(true);
            return;
          }

          chrome.windows.getCurrent((win) => {
            if (resolved) return;
            if (win) {
              resolved = true;
              cleanupListeners();
              const panelScreenLeft = e.screenX - e.clientX;
              const relativeX =
                typeof win.left === 'number'
                  ? panelScreenLeft - win.left
                  : panelScreenLeft;
              const halfWidth =
                typeof win.width === 'number' && win.width > 0
                  ? win.width / 2
                  : (window.screen?.availWidth || 1920) / 2;

              if (relativeX < halfWidth) {
                // Docked on the LEFT: auto-dismiss and never show!
                dismissLeftSideTip();
              } else {
                // Docked on the RIGHT: show the tip banner
                setShowLeftSideTip(true);
              }
            }
          });
        };

        window.addEventListener('pointermove', handlePointer, { passive: true });
        window.addEventListener('pointerdown', handlePointer, { passive: true });
        window.addEventListener('mouseenter', handlePointer, { passive: true });
      }
    );

    return () => {
      resolved = true;
      cleanupListeners();
    };
  }, [dismissLeftSideTip]);

  // Multi-Selection State for Bookmarks & Today's Tabs
  const [selectedBookmarkIds, setSelectedBookmarkIds] = useState<Set<string>>(new Set());
  const selectedBookmarkIdsRef = React.useRef<Set<string>>(selectedBookmarkIds);
  selectedBookmarkIdsRef.current = selectedBookmarkIds;
  const lastSelectedBookmarkIdRef = React.useRef<string | null>(null);
  const [selectedTabIds, setSelectedTabIds] = useState<Set<number>>(new Set());
  const selectedTabIdsRef = React.useRef<Set<number>>(selectedTabIds);
  selectedTabIdsRef.current = selectedTabIds;
  const lastSelectedTabIdRef = React.useRef<number | null>(null);
  const bindingsByBookmarkIdRef = React.useRef<Record<string, TabBinding>>(bindingsByBookmarkId);
  bindingsByBookmarkIdRef.current = bindingsByBookmarkId;
  const bookmarkIdByTabIdRef = React.useRef<Record<number, string>>(bookmarkIdByTabId);
  bookmarkIdByTabIdRef.current = bookmarkIdByTabId;
  const tabsByTabIdRef = React.useRef<Record<number, chrome.tabs.Tab>>(tabsByTabId);
  tabsByTabIdRef.current = tabsByTabId;
  const activeTabIdRef = React.useRef<number | null>(activeTabId);
  activeTabIdRef.current = activeTabId;
  const activeTabUrlRef = React.useRef<string>(activeTabUrl);
  activeTabUrlRef.current = activeTabUrl;
  const activeTabTitleRef = React.useRef<string>(activeTabTitle);
  activeTabTitleRef.current = activeTabTitle;
  const unpinnedTabsRef = React.useRef<chrome.tabs.Tab[]>(unpinnedTabs);
  unpinnedTabsRef.current = unpinnedTabs;
  const bookmarkTreesSnapshotRef = React.useRef<chrome.bookmarks.BookmarkTreeNode[]>([]);
  bookmarkTreesSnapshotRef.current = [
    ...(quickAccessNode ? [quickAccessNode] : []),
    ...(workspaceNode ? [workspaceNode] : []),
    ...allSpaceBookmarkNodes
  ];

  const handleCloseTab = useCallback(
    async (tabId: number, e?: React.MouseEvent) => {
      setSelectedTabIds((prev) => {
        if (!prev.has(tabId)) return prev;
        const next = new Set(prev);
        next.delete(tabId);
        return next;
      });
      await rawHandleCloseTab(tabId, e);
    },
    [rawHandleCloseTab]
  );

  const ensureTodayTabsExpanded = useCallback(() => {
    setCollapsedSections((prev) => {
      if (!prev.todayTabs) return prev;
      const updated = { ...prev, todayTabs: false };
      chrome.storage.local.set({ collapsedSections: updated } as LocalSettings);
      return updated;
    });
  }, []);

  const handleOpenBookmarkInNewTab = useCallback(
    (url: string, options?: { active?: boolean }) => {
      if (!url) return;
      ensureTodayTabsExpanded();
      void createNewTab(url, activeSpaceId, options);
    },
    [activeSpaceId, createNewTab, ensureTodayTabsExpanded]
  );

  const handleDuplicateTab = useCallback(
    (tabId: number) => {
      ensureTodayTabsExpanded();
      void duplicateTab(tabId);
    },
    [duplicateTab, ensureTodayTabsExpanded]
  );

  const handleDuplicateActiveTab = useCallback(() => {
    const currentId = activeTabIdRef.current;
    if (typeof currentId === 'number') {
      ensureTodayTabsExpanded();
      void duplicateTab(currentId);
    }
  }, [duplicateTab, ensureTodayTabsExpanded]);

  const handleGoBackInNewTab = useCallback(() => {
    ensureTodayTabsExpanded();
    void goBackInNewTab();
  }, [ensureTodayTabsExpanded, goBackInNewTab]);

  // Context Menu State
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  // Inline Root Folder Creation in active Space / Home
  const [isCreatingRootFolder, setIsCreatingRootFolder] = useState(false);
  const [rootFolderTitle, setRootFolderTitle] = useState('');

  // Active Space Display Title
  const activeSpaceObj = spaces.find((s) => s.id === activeSpaceId);
  const spaceDisplayTitle =
    activeSpaceObj?.name ||
    (workspaceNode?.title?.toLowerCase() === 'workspace' ? 'Home' : workspaceNode?.title) ||
    'Home';

  const quickAccessBookmarks = useMemo(() => {
    return (quickAccessNode?.children || []).filter(
      (child) => !isScratchpadUrl(child.url) && child.title !== 'Scratchpad Backup'
    );
  }, [quickAccessNode?.children]);
  const quickAccessBookmarksRef = React.useRef<chrome.bookmarks.BookmarkTreeNode[]>(
    quickAccessBookmarks
  );
  quickAccessBookmarksRef.current = quickAccessBookmarks;
  const spacesRef = React.useRef(spaces);
  spacesRef.current = spaces;
  // Filter out the Quick Access subfolder and internal Scratchpad Backup node from the Active Space tree
  const workspaceBookmarks = useMemo(() => {
    return (workspaceNode?.children || []).filter(
      (child) =>
        child.id !== activeFolderIds.quickAccessId &&
        !isScratchpadUrl(child.url) &&
        child.title !== 'Scratchpad Backup' &&
        !(!child.url && child.title.trim().toLowerCase() === 'quick access')
    );
  }, [workspaceNode?.children, activeFolderIds.quickAccessId]);

  // Auto-reconcile open tabs with bookmarks across ALL Spaces on startup/reload
  useEffect(() => {
    if (allSpaceBookmarkNodes.length > 0) {
      reconcileTabsWithBookmarks(allSpaceBookmarkNodes);
    } else if (quickAccessNode || workspaceNode) {
      const allNodes: chrome.bookmarks.BookmarkTreeNode[] = [];
      if (quickAccessNode) allNodes.push(quickAccessNode);
      if (workspaceNode) allNodes.push(workspaceNode);
      reconcileTabsWithBookmarks(allNodes);
    }
  }, [allSpaceBookmarkNodes, quickAccessNode, workspaceNode, reconcileTabsWithBookmarks]);

  const visibleUnpinnedTabs = useMemo(() => {
    return unpinnedTabs
      .filter((tab) => {
        if (typeof tab.id !== 'number') return false;
        const space = tabSpaceByTabId[tab.id] || 'home';
        return space === activeSpaceId;
      })
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  }, [unpinnedTabs, tabSpaceByTabId, activeSpaceId]);

  // Expand collapsed Today's Tabs section or ancestor Space folders when explicitly jumping from Command Bar
  useEffect(() => {
    if (!revealRequest || revealRequest.nonce === lastExpandedRevealNonceRef.current) {
      return;
    }
    lastExpandedRevealNonceRef.current = revealRequest.nonce;

    if (revealRequest.bookmarkId) {
      pendingBookmarkScrollIdRef.current = revealRequest.bookmarkId;
      const spaceRootIds = new Set(spaces.map((s) => s.folderId).filter(Boolean));
      if (activeFolderIds.workspaceId) spaceRootIds.add(activeFolderIds.workspaceId);
      const searchRoots =
        allSpaceBookmarkNodes.length > 0
          ? allSpaceBookmarkNodes
          : workspaceNode
            ? [workspaceNode]
            : [];
      const ancestors = findAncestorFolderIdsForBookmark(
        searchRoots,
        revealRequest.bookmarkId
      );
      const isQuickAccessTarget = Boolean(
        activeFolderIds.quickAccessId &&
          ancestors?.includes(activeFolderIds.quickAccessId)
      );
      if (!isQuickAccessTarget) {
        setCollapsedSections((prev) => {
          const currentBySpace = prev.workspaceBySpaceId ?? {};
          const wasCollapsed =
            prev.workspaceBySpaceId !== undefined
              ? Boolean(currentBySpace[activeSpaceId])
              : Boolean(prev.workspace);
          if (!wasCollapsed) return prev;
          const updated = {
            ...prev,
            workspace: false,
            workspaceBySpaceId: {
              ...currentBySpace,
              [activeSpaceId]: false
            }
          };
          chrome.storage.local.set({ collapsedSections: updated });
          return updated;
        });
      }
      if (ancestors && ancestors.length > 0) {
        const collapsibleAncestors = ancestors.filter((id) => !spaceRootIds.has(id));
        if (collapsibleAncestors.length > 0) {
          expandFoldersById(collapsibleAncestors);
        }
      }
    } else if (
      typeof revealRequest.tabId === 'number' &&
      !bookmarkIdByTabId[revealRequest.tabId]
    ) {
      setCollapsedSections((prev) => {
        if (!prev.todayTabs) return prev;
        const updated = { ...prev, todayTabs: false };
        chrome.storage.local.set({ collapsedSections: updated });
        return updated;
      });
    }
  }, [
    revealRequest,
    allSpaceBookmarkNodes,
    workspaceNode,
    spaces,
    activeSpaceId,
    activeFolderIds.workspaceId,
    activeFolderIds.quickAccessId,
    expandFoldersById,
    bookmarkIdByTabId
  ]);

  // Automatically scroll active Space Bookmark row into view when activeTabId changes or revealed
  useEffect(() => {
    if (!isInitialTabsLoaded || loading) return;

    if (prevSidebarActiveTabIdRef.current === undefined) {
      prevSidebarActiveTabIdRef.current = activeTabId;
    } else if (activeTabId !== prevSidebarActiveTabIdRef.current) {
      prevSidebarActiveTabIdRef.current = activeTabId;
      if (
        !suppressActiveTabAutoScroll &&
        typeof activeTabId === 'number' &&
        bookmarkIdByTabId[activeTabId]
      ) {
        pendingBookmarkScrollIdRef.current = bookmarkIdByTabId[activeTabId];
      }
    }

    const targetBookmarkId = pendingBookmarkScrollIdRef.current;
    if (!targetBookmarkId) return;

    let matchedRow: HTMLElement | null = null;
    const containers = [mainScrollRef.current, quickAccessScrollRef.current];
    for (const container of containers) {
      if (!container) continue;
      const rows = container.querySelectorAll<HTMLElement>('[data-bookmark-id]');
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].dataset.bookmarkId === targetBookmarkId) {
          matchedRow = rows[i];
          break;
        }
      }
      if (matchedRow) break;
    }

    if (matchedRow) {
      pendingBookmarkScrollIdRef.current = null;
      scrollElementIntoContainerView(matchedRow);
      return;
    }

    // Clear pending target if it resolves to Quick Access (which renders tiles without data-bookmark-id)
    // or if the bookmark no longer exists anywhere in the loaded tree so the ref never stays wedged.
    if (
      quickAccessBookmarks.some((b) => b.id === targetBookmarkId) ||
      !bookmarkTreesSnapshotRef.current.some((root) => subtreeContainsNodeId(root, targetBookmarkId))
    ) {
      pendingBookmarkScrollIdRef.current = null;
    }
  }, [
    activeTabId,
    suppressActiveTabAutoScroll,
    bookmarkIdByTabId,
    workspaceBookmarks,
    quickAccessBookmarks,
    collapsedFolderIds,
    isActiveSpaceCollapsed,
    isInitialTabsLoaded,
    loading,
    revealRequest
  ]);

  const hasOpenActiveSpaceTabs = useMemo(() => {
    const checkNodes = (nodes: chrome.bookmarks.BookmarkTreeNode[]): boolean => {
      for (const node of nodes) {
        if (node.url && bindingsByBookmarkId[node.id]) {
          return true;
        }
        if (node.children && checkNodes(node.children)) {
          return true;
        }
      }
      return false;
    };
    return checkNodes(workspaceBookmarks) || checkNodes(quickAccessBookmarks);
  }, [workspaceBookmarks, quickAccessBookmarks, bindingsByBookmarkId]);

  // Inline Space / Home Root Folder Renaming
  const [isRenamingWorkspace, setIsRenamingWorkspace] = useState(false);
  const [workspaceRenameTitle, setWorkspaceRenameTitle] = useState('');
  const workspaceRenameCommittedRef = React.useRef(false);

  // Renaming coordination across both Active space and Today's tabs
  const [editingTarget, setEditingTarget] = useState<{
    type: 'openTab' | 'bookmark' | 'folder';
    id: string | number;
    initialTitle: string;
    title: string;
  } | null>(null);
  const editingTargetRef = React.useRef(editingTarget);
  editingTargetRef.current = editingTarget;

  const workspaceRenameStateRef = React.useRef({
    isRenamingWorkspace,
    workspaceNode,
    workspaceRenameTitle,
    spaceDisplayTitle
  });
  workspaceRenameStateRef.current = {
    isRenamingWorkspace,
    workspaceNode,
    workspaceRenameTitle,
    spaceDisplayTitle
  };

  const finishWorkspaceRename = useCallback(
    (cancel: boolean) => {
      if (workspaceRenameCommittedRef.current) return;
      workspaceRenameCommittedRef.current = true;
      const { workspaceNode: wsNode, workspaceRenameTitle: wsTitle, spaceDisplayTitle: displayTitle } =
        workspaceRenameStateRef.current;
      if (!cancel && wsNode) {
        const trimmed = wsTitle.trim();
        if (trimmed && trimmed !== displayTitle.trim()) {
          renameBookmarkOrFolder(wsNode.id, trimmed);
        }
      }
      setIsRenamingWorkspace(false);
    },
    [renameBookmarkOrFolder]
  );

  const commitCurrentEdit = useCallback(
    (target: { type: 'openTab' | 'bookmark' | 'folder'; id: string | number; initialTitle: string; title: string }) => {
      const trimmed = target.title.trim();
      const initialTrimmed = target.initialTitle.trim();
      if (trimmed && trimmed !== initialTrimmed) {
        if (target.type === 'openTab' && (typeof target.id === 'number' || !isNaN(Number(target.id)))) {
          renameOpenTab(Number(target.id), trimmed);
        } else if ((target.type === 'bookmark' || target.type === 'folder') && target.id !== undefined) {
          renameBookmarkOrFolder(String(target.id), trimmed);
        }
      }
    },
    [renameOpenTab, renameBookmarkOrFolder]
  );

  const handleStartRename = useCallback(
    (type: 'openTab' | 'bookmark' | 'folder', id: string | number, currentTitle: string) => {
      const currentEditing = editingTargetRef.current;
      if (currentEditing !== null && !(currentEditing.type === type && currentEditing.id === id)) {
        // Cancel (or save if changed) the previous one before opening the new one for editing
        commitCurrentEdit(currentEditing);
      }
      if (workspaceRenameStateRef.current.isRenamingWorkspace) {
        finishWorkspaceRename(false);
      }
      setEditingTarget({
        type,
        id,
        initialTitle: currentTitle || '',
        title: currentTitle || ''
      });
    },
    [commitCurrentEdit, finishWorkspaceRename]
  );

  const handleChangeEditTitle = useCallback((newTitle: string) => {
    setEditingTarget((prev) => (prev ? { ...prev, title: newTitle } : null));
  }, []);

  const handleSaveRename = useCallback(() => {
    const currentEditing = editingTargetRef.current;
    if (currentEditing) {
      commitCurrentEdit(currentEditing);
      setEditingTarget(null);
    }
  }, [commitCurrentEdit]);

  const handleCancelRename = useCallback(() => {
    setEditingTarget(null);
  }, []);

  // When activeSpaceId actually changes, commit or cancel any active bookmark/folder rename
  // and clear multi-selection so selections never bleed invisibly across Spaces.
  const prevActiveSpaceIdRef = React.useRef(activeSpaceId);
  useEffect(() => {
    if (prevActiveSpaceIdRef.current !== activeSpaceId) {
      prevActiveSpaceIdRef.current = activeSpaceId;
      if (editingTarget && (editingTarget.type === 'bookmark' || editingTarget.type === 'folder')) {
        commitCurrentEdit(editingTarget);
        setEditingTarget(null);
      }
      setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedBookmarkIdRef.current = null;
      lastSelectedTabIdRef.current = null;
    }
  }, [activeSpaceId, editingTarget, commitCurrentEdit]);

  // When an open tab being renamed is closed
  useEffect(() => {
    if (
      editingTarget &&
      editingTarget.type === 'openTab' &&
      !unpinnedTabs.some((t) => t.id === editingTarget.id)
    ) {
      setEditingTarget(null);
    }
  }, [editingTarget, unpinnedTabs]);

  // Drag over workspace root targets (Space header, empty card, and trailing root tail strip)
  const [isWorkspaceHeaderDragOver, setIsWorkspaceHeaderDragOver] = useState(false);
  const [isEmptyWorkspaceDragOver, setIsEmptyWorkspaceDragOver] = useState(false);
  const [isWorkspaceTailDragOver, setIsWorkspaceTailDragOver] = useState(false);

  useEffect(() => {
    if (!isWorkspaceHeaderDragOver && !isEmptyWorkspaceDragOver && !isWorkspaceTailDragOver) {
      return;
    }
    const clearRootDragStates = () => {
      setIsWorkspaceHeaderDragOver(false);
      setIsEmptyWorkspaceDragOver(false);
      setIsWorkspaceTailDragOver(false);
    };
    window.addEventListener('dragend', clearRootDragStates);
    window.addEventListener('drop', clearRootDragStates);
    return () => {
      window.removeEventListener('dragend', clearRootDragStates);
      window.removeEventListener('drop', clearRootDragStates);
    };
  }, [isWorkspaceHeaderDragOver, isEmptyWorkspaceDragOver, isWorkspaceTailDragOver]);
  const activeDrag = useActiveDrag();
  const workspaceListRef = React.useRef<HTMLDivElement>(null);
  const workspaceTreeRoots = useMemo(
    () => (workspaceNode ? [workspaceNode] : []),
    [workspaceNode]
  );
  const workspaceOrderSignature = useMemo(() => {
    const parts: string[] = [];
    const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[]) => {
      for (const n of nodes) {
        if (n.url) {
          parts.push(n.id);
        } else {
          const collapsed =
            collapsedFolderIds[n.id] !== undefined ? Boolean(collapsedFolderIds[n.id]) : true;
          parts.push(`${n.id}:${collapsed ? '0' : '1'}`);
          if (!collapsed && n.children) {
            walk(n.children);
          }
        }
      }
    };
    walk(workspaceBookmarks);
    return parts.join(',');
  }, [workspaceBookmarks, collapsedFolderIds]);
  useFlipAnimation(
    workspaceListRef,
    workspaceOrderSignature,
    `${activeSpaceId}:${tabsDensity}:${isActiveSpaceCollapsed ? '1' : '0'}`
  );

  const [activeTabHasTerminal, setActiveTabHasTerminal] = useState<boolean>(() =>
    getKnownTabHasTerminal(activeTabId)
  );

  useEffect(() => {
    setActiveTabHasTerminal(getKnownTabHasTerminal(activeTabId));
    return subscribeTabTerminalState((tabId, hasTerminal) => {
      if (tabId === activeTabId) {
        setActiveTabHasTerminal(hasTerminal);
      }
    });
  }, [activeTabId]);

  // Latest shortcut action refs so the global keydown listener stays lean without stale closures
  const shortcutHandlersRef = React.useRef<{
    openHeaderUrlEditor: () => void;
    closeMultipleTabs: (tabIds: number[]) => Promise<void>;
    deleteMultipleBookmarks: (ids: string[]) => Promise<void>;
    pinTabToWorkspace: (tab: chrome.tabs.Tab) => Promise<void>;
    bookmarkCurrentPage: (folderId: string) => Promise<void>;
    selectSpace: (spaceId: string) => Promise<void>;
    startRename: (
      type: 'openTab' | 'bookmark' | 'folder',
      id: string | number,
      currentTitle: string
    ) => void;
  } | null>(null);

  // Global keyboard shortcuts & active-tab media/scroll/terminal keystroke bridge:
  // - Cmd/Ctrl+T: New Tab | Cmd/Ctrl+Shift+T: Reopen closed tab
  // - Cmd/Ctrl+R / Cmd/Ctrl+Shift+R: Reload / Hard reload active tab
  // - Cmd/Ctrl+W: Close active tab (or selected tabs) without closing Side Panel
  // - Cmd/Ctrl+L: Open Hybrid URL Editor | Cmd/Ctrl+Shift+C: Copy active tab URL
  // - Cmd/Ctrl+Shift+K: Duplicate active tab | Cmd/Ctrl+D: Pin active tab to Space
  // - Cmd/Ctrl+[ & ] (or Alt+Left/Right): Back / Forward | Cmd/Ctrl+M: Mute/Unmute active tab
  // - Cmd/Ctrl+1..8: Quick Access tiles 1..8 | Cmd/Ctrl+9: Last open tab
  // - Cmd/Ctrl+Alt+Left/Right: Previous / Next Space
  // - Cmd/Ctrl+,: Toggle Settings | Cmd/Ctrl+J or Cmd/Ctrl+.: Toggle Scratchpad
  // - Cmd/Ctrl+A: Select all Today's Tabs | Delete/Backspace: Close/delete multi-selection
  // - F2: Rename focused/selected item | ArrowUp/ArrowDown on focused row: Navigate rows
  // - Escape: Clear multi-selection (or forward to active terminal when nothing is selected)
  useEffect(() => {
    const isMac =
      typeof navigator !== 'undefined' &&
      /mac/i.test(navigator.platform || navigator.userAgent || '');

    const hasModalOrEditorOpen =
      isSettingsOpen ||
      isScratchpadOpen ||
      isUrlEditorOpen ||
      Boolean(contextMenu) ||
      Boolean(activeReminderTarget) ||
      showEdgeTriggerPrompt ||
      Boolean(editingTarget) ||
      isRenamingWorkspace ||
      isCreatingRootFolder;

    const isEditableElement = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el.isContentEditable
      );
    };

    const findBookmarkOrFolderById = (
      nodes: chrome.bookmarks.BookmarkTreeNode[],
      targetId: string
    ): chrome.bookmarks.BookmarkTreeNode | null => {
      for (const n of nodes) {
        if (n.id === targetId) return n;
        if (n.children) {
          const found = findBookmarkOrFolderById(n.children, targetId);
          if (found) return found;
        }
      }
      return null;
    };

    const isTerminalBridgeActive = () => {
      const activeEl = document.activeElement;
      const isIdleSidebarBody =
        !activeEl || activeEl === document.body || activeEl === document.documentElement;
      return (
        isIdleSidebarBody &&
        !hasModalOrEditorOpen &&
        activeTabHasTerminal &&
        tabPageFocusEnabled &&
        hasEdgeHostPermission &&
        typeof activeTabId === 'number' &&
        isInjectableWebUrl(effectiveActiveTabUrl)
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) {
        return;
      }

      const terminalReady = isTerminalBridgeActive();
      const allowCtrlTerminalOverride = terminalReady && isMac && e.ctrlKey && !e.metaKey;
      const hasPrimaryMod = e.metaKey || e.ctrlKey;
      const keyLower = e.key.toLowerCase();
      const isEditable =
        isEditableElement(e.target) || isEditableElement(document.activeElement);
      const handlers = shortcutHandlersRef.current;

      if (!allowCtrlTerminalOverride && hasPrimaryMod) {
        if (!e.altKey && e.shiftKey && keyLower === 't') {
          e.preventDefault();
          ensureTodayTabsExpanded();
          void reopenClosedTab();
          return;
        }
        if (!e.altKey && !e.shiftKey && keyLower === 't') {
          e.preventDefault();
          ensureTodayTabsExpanded();
          void createNewTab(undefined, activeSpaceId);
          return;
        }
        if (!e.altKey && keyLower === 'r') {
          e.preventDefault();
          reloadActiveTab(e.shiftKey);
          return;
        }
        if (!e.altKey && !e.shiftKey && e.key === ',') {
          if (!isUrlEditorOpen && !showEdgeTriggerPrompt && !activeReminderTarget) {
            e.preventDefault();
            setIsSettingsOpen((prev) => !prev);
            return;
          }
        }
        if (!e.altKey && !e.shiftKey && (keyLower === 'j' || e.key === '.')) {
          if (
            !isSettingsOpen &&
            !isUrlEditorOpen &&
            !showEdgeTriggerPrompt &&
            !activeReminderTarget
          ) {
            e.preventDefault();
            toggleScratchpadOpen();
            return;
          }
        }
        if (!e.altKey && !e.shiftKey && keyLower === 'l') {
          if (
            !isSettingsOpen &&
            !isScratchpadOpen &&
            !showEdgeTriggerPrompt &&
            !activeReminderTarget
          ) {
            e.preventDefault();
            if (!isUrlEditorOpen) {
              handlers?.openHeaderUrlEditor();
            }
            return;
          }
        }

        if (!e.defaultPrevented && !hasModalOrEditorOpen) {
          if (!e.altKey && !e.shiftKey && keyLower === 'w') {
            e.preventDefault();
            if (selectedTabIdsRef.current.size > 0) {
              void handlers?.closeMultipleTabs(Array.from(selectedTabIdsRef.current));
            } else if (typeof activeTabIdRef.current === 'number') {
              void handleCloseTab(activeTabIdRef.current);
            }
            return;
          }
          if (!e.altKey && e.shiftKey && keyLower === 'c' && !isEditable) {
            e.preventDefault();
            triggerCopyActiveTabUrlShortcut();
            return;
          }
          if (!e.altKey && e.shiftKey && keyLower === 'k') {
            e.preventDefault();
            handleDuplicateActiveTab();
            return;
          }
          if (!e.altKey && !e.shiftKey && keyLower === 'd' && !isEditable) {
            e.preventDefault();
            const currentId = activeTabIdRef.current;
            const currentTab =
              typeof currentId === 'number' ? tabsByTabIdRef.current[currentId] : undefined;
            if (
              currentTab &&
              typeof currentId === 'number' &&
              !bookmarkIdByTabIdRef.current[currentId]
            ) {
              void handlers?.pinTabToWorkspace(currentTab);
            } else if (activeFolderIds.workspaceId) {
              void handlers?.bookmarkCurrentPage(activeFolderIds.workspaceId);
            }
            return;
          }
          if (!e.altKey && !e.shiftKey && (e.key === '[' || e.key === ']') && !isEditable) {
            e.preventDefault();
            if (e.key === '[') {
              void goBackActiveTab();
            } else {
              void goForwardActiveTab();
            }
            return;
          }
          if (!e.altKey && !e.shiftKey && keyLower === 'm' && !isEditable) {
            e.preventDefault();
            if (typeof activeTabIdRef.current === 'number') {
              void toggleMuteTab(activeTabIdRef.current);
            }
            return;
          }
          if (!e.altKey && !e.shiftKey && keyLower === 'a' && !isEditable) {
            const allVisibleIds = visibleUnpinnedTabsRef.current
              .map((t) => t.id)
              .filter((id): id is number => typeof id === 'number');
            if (allVisibleIds.length > 0) {
              e.preventDefault();
              setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
              lastSelectedBookmarkIdRef.current = null;
              setSelectedTabIds(new Set(allVisibleIds));
              lastSelectedTabIdRef.current = allVisibleIds[allVisibleIds.length - 1];
            }
            return;
          }
          if (!e.altKey && !e.shiftKey && /^[1-9]$/.test(e.key) && !isEditable) {
            const digit = Number(e.key);
            if (digit >= 1 && digit <= 8) {
              const qaTarget = quickAccessBookmarksRef.current[digit - 1];
              if (qaTarget) {
                e.preventDefault();
                void handleQuickAccessClick(qaTarget);
                return;
              }
            } else if (digit === 9) {
              const visibleTabs = visibleUnpinnedTabsRef.current;
              if (visibleTabs.length > 0) {
                const lastTab = visibleTabs[visibleTabs.length - 1];
                if (typeof lastTab.id === 'number') {
                  e.preventDefault();
                  void focusTab(lastTab.id);
                  return;
                }
              } else if (quickAccessBookmarksRef.current.length > 0) {
                const lastQa =
                  quickAccessBookmarksRef.current[quickAccessBookmarksRef.current.length - 1];
                e.preventDefault();
                void handleQuickAccessClick(lastQa);
                return;
              }
            }
          }
          if (
            e.altKey &&
            !e.shiftKey &&
            (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
            !isEditable
          ) {
            const currentSpaces = spacesRef.current;
            if (currentSpaces.length > 1) {
              const currentIdx = currentSpaces.findIndex((s) => s.id === activeSpaceId);
              if (currentIdx !== -1) {
                e.preventDefault();
                const delta = e.key === 'ArrowLeft' ? -1 : 1;
                const nextIdx =
                  (currentIdx + delta + currentSpaces.length) % currentSpaces.length;
                void handlers?.selectSpace(currentSpaces[nextIdx].id);
                return;
              }
            }
          }
        }
      }

      if (e.defaultPrevented || e.metaKey) {
        return;
      }

      if (hasModalOrEditorOpen) {
        return;
      }

      // Alt+ArrowLeft / Alt+ArrowRight Back & Forward navigation when not editing text
      if (
        !e.ctrlKey &&
        e.altKey &&
        !e.shiftKey &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        !isEditable
      ) {
        e.preventDefault();
        if (e.key === 'ArrowLeft') {
          void goBackActiveTab();
        } else {
          void goForwardActiveTab();
        }
        return;
      }

      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey) {
        const hadSelection = selectedBookmarkIds.size > 0 || selectedTabIds.size > 0;
        if (hadSelection) {
          setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
          setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
          lastSelectedBookmarkIdRef.current = null;
          lastSelectedTabIdRef.current = null;
          return;
        }
        if (!terminalReady) {
          return;
        }
      }

      if (!e.ctrlKey && !e.altKey && !e.shiftKey && !isEditable) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (selectedTabIdsRef.current.size > 0) {
            e.preventDefault();
            void handlers?.closeMultipleTabs(Array.from(selectedTabIdsRef.current));
            return;
          }
          if (selectedBookmarkIdsRef.current.size > 0) {
            e.preventDefault();
            void handlers?.deleteMultipleBookmarks(Array.from(selectedBookmarkIdsRef.current));
            return;
          }
        }

        if (e.key === 'F2' && handlers) {
          const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const rowEl = activeEl?.closest<HTMLElement>(
            '[data-tab-id],[data-bookmark-id],[data-folder-id]'
          );
          if (rowEl?.dataset.tabId) {
            const tid = Number(rowEl.dataset.tabId);
            const tab =
              visibleUnpinnedTabsRef.current.find((t) => t.id === tid) ||
              tabsByTabIdRef.current[tid];
            if (tab) {
              e.preventDefault();
              handlers.startRename('openTab', tid, tab.title || '');
              return;
            }
          } else if (rowEl?.dataset.bookmarkId) {
            const bm = findBookmarkOrFolderById(
              bookmarkTreesSnapshotRef.current,
              rowEl.dataset.bookmarkId
            );
            if (bm) {
              e.preventDefault();
              handlers.startRename('bookmark', bm.id, bm.title || '');
              return;
            }
          } else if (rowEl?.dataset.folderId) {
            const folder = findBookmarkOrFolderById(
              bookmarkTreesSnapshotRef.current,
              rowEl.dataset.folderId
            );
            if (folder) {
              e.preventDefault();
              handlers.startRename('folder', folder.id, folder.title || '');
              return;
            }
          } else if (selectedTabIdsRef.current.size === 1) {
            const [tid] = Array.from(selectedTabIdsRef.current);
            const tab =
              visibleUnpinnedTabsRef.current.find((t) => t.id === tid) ||
              tabsByTabIdRef.current[tid];
            if (tab) {
              e.preventDefault();
              handlers.startRename('openTab', tid, tab.title || '');
              return;
            }
          } else if (selectedBookmarkIdsRef.current.size === 1) {
            const [bid] = Array.from(selectedBookmarkIdsRef.current);
            const bm = findBookmarkOrFolderById(bookmarkTreesSnapshotRef.current, bid);
            if (bm) {
              e.preventDefault();
              handlers.startRename(bm.url ? 'bookmark' : 'folder', bm.id, bm.title || '');
              return;
            }
          }
        }

        if (
          (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
          document.activeElement instanceof HTMLElement &&
          document.activeElement.matches('[data-tab-id],[data-bookmark-id],[data-folder-id]') &&
          mainScrollRef.current
        ) {
          const rows = Array.from(
            mainScrollRef.current.querySelectorAll<HTMLElement>(
              '[data-bookmark-id],[data-folder-id],[data-tab-id]'
            )
          );
          const currentIdx = rows.indexOf(document.activeElement);
          if (currentIdx !== -1) {
            const nextIdx =
              e.key === 'ArrowDown'
                ? Math.min(rows.length - 1, currentIdx + 1)
                : Math.max(0, currentIdx - 1);
            if (nextIdx !== currentIdx) {
              e.preventDefault();
              const nextRow = rows[nextIdx];
              nextRow.focus();
              scrollElementIntoContainerView(nextRow);
              return;
            }
          }
        }
      }

      if (terminalReady && isBridgedTerminalKey(e)) {
        e.preventDefault();
        const now = Date.now();
        if (e.repeat && now - lastForwardedKeyAtRef.current < 30) {
          return;
        }
        lastForwardedKeyAtRef.current = now;

        void forwardTerminalKeyToTab(
          activeTabId as number,
          {
            key: e.key,
            code: e.code,
            keyCode: e.keyCode || 0,
            ctrlKey: e.ctrlKey,
            altKey: e.altKey,
            shiftKey: e.shiftKey,
            metaKey: e.metaKey
          },
          effectiveActiveTabUrl
        );
        return;
      }

      if (e.ctrlKey || e.altKey) {
        return;
      }

      const activeEl = document.activeElement;
      const isIdleSidebarBody =
        !activeEl || activeEl === document.body || activeEl === document.documentElement;
      if (!isIdleSidebarBody) {
        return;
      }

      if (!isBridgedTabKey(e)) {
        return;
      }

      if (!tabPageFocusEnabled) {
        return;
      }

      if (typeof activeTabId !== 'number' || !isInjectableWebUrl(effectiveActiveTabUrl)) {
        return;
      }

      if (!hasEdgeHostPermission) {
        if (!hasDismissedPageFocusTip) {
          e.preventDefault();
          setShowPageFocusPermissionHint(true);
        }
        return;
      }

      e.preventDefault();
      const now = Date.now();
      if (e.repeat && now - lastForwardedKeyAtRef.current < 40) {
        return;
      }
      lastForwardedKeyAtRef.current = now;

      void forwardKeyToTab(
        activeTabId,
        {
          key: e.key,
          code: e.code,
          shiftKey: e.shiftKey
        },
        effectiveActiveTabUrl
      );
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (!isTerminalBridgeActive()) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text) return;
      e.preventDefault();
      void forwardTerminalPasteToTab(activeTabId as number, text, effectiveActiveTabUrl);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [
    activeSpaceId,
    activeFolderIds.workspaceId,
    createNewTab,
    ensureTodayTabsExpanded,
    focusTab,
    goBackActiveTab,
    goForwardActiveTab,
    handleCloseTab,
    handleDuplicateActiveTab,
    handleQuickAccessClick,
    reloadActiveTab,
    reopenClosedTab,
    toggleMuteTab,
    toggleScratchpadOpen,
    triggerCopyActiveTabUrlShortcut,
    isSettingsOpen,
    isScratchpadOpen,
    isUrlEditorOpen,
    contextMenu,
    activeReminderTarget,
    showEdgeTriggerPrompt,
    editingTarget,
    isRenamingWorkspace,
    isCreatingRootFolder,
    tabPageFocusEnabled,
    activeTabId,
    activeTabHasTerminal,
    effectiveActiveTabUrl,
    hasEdgeHostPermission,
    hasDismissedPageFocusTip,
    selectedBookmarkIds,
    selectedTabIds
  ]);

  const handleOpenContextMenu = useCallback((e: React.MouseEvent, items: ContextMenuItem[]) => {
    e.preventDefault();
    let x = e.clientX;
    let y = e.clientY;
    if (x === 0 && y === 0 && e.currentTarget instanceof HTMLElement) {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        x = Math.round(rect.left + Math.min(24, rect.width * 0.5));
        y = Math.round(rect.bottom);
      }
    }
    setContextMenu({
      x,
      y,
      items
    });
  }, []);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleOpenReminderPopover = useCallback(
    (
      target: {
        type: 'bookmark' | 'tab';
        bookmarkId?: string;
        tabId?: number;
        url: string;
        title: string;
      },
      anchorRect: DOMRect
    ) => {
      setActiveReminderTarget({ target, anchorRect });
    },
    []
  );

  // Pin action handlers
  const handlePinTabToQuickAccess = useCallback(
    async (tab: chrome.tabs.Tab) => {
      if (activeFolderIds.quickAccessId) {
        await pinTab(tab, activeFolderIds.quickAccessId);
      }
    },
    [activeFolderIds.quickAccessId, pinTab]
  );

  const handlePinTabToWorkspace = useCallback(
    async (tab: chrome.tabs.Tab) => {
      if (activeFolderIds.workspaceId) {
        await pinTab(tab, activeFolderIds.workspaceId);
      }
    },
    [activeFolderIds.workspaceId, pinTab]
  );

  const handlePinTabToSpace = useCallback(
    async (tab: chrome.tabs.Tab, targetSpaceFolderId: string) => {
      if (targetSpaceFolderId) {
        await pinTab(tab, targetSpaceFolderId);
      }
    },
    [pinTab]
  );

  const handleMoveBookmarkToQuickAccess = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode) => {
      if (!activeFolderIds.quickAccessId || !bookmark.url) return;
      setSelectedBookmarkIds((prev) => {
        if (!prev.has(bookmark.id)) return prev;
        const next = new Set(prev);
        next.delete(bookmark.id);
        return next;
      });
      try {
        await moveBookmarks([bookmark.id], activeFolderIds.quickAccessId);
      } catch (err) {
        console.warn('[Arctic] Could not move bookmark to Quick Access:', err);
      }
    },
    [activeFolderIds.quickAccessId, moveBookmarks]
  );

  const handleMoveBookmarkToWorkspace = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode) => {
      if (!activeFolderIds.workspaceId || !bookmark.url) return;
      try {
        await moveBookmarks([bookmark.id], activeFolderIds.workspaceId);
      } catch (err) {
        console.warn('[Arctic] Could not move bookmark to Workspace:', err);
      }
    },
    [activeFolderIds.workspaceId, moveBookmarks]
  );

  const handleConfirmCreateRootFolder = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const title = rootFolderTitle.trim();
    if (title && activeFolderIds.workspaceId) {
      await createFolder(activeFolderIds.workspaceId, title);
    }
    setIsCreatingRootFolder(false);
    setRootFolderTitle('');
  };

  /**
   * Merge a newly created tab binding into the latest session storage snapshot (avoiding stale
   * render-closure overwrites) and evict any prior bookmark binding pointing to the same tabId.
   */
  const commitImmediateTabBinding = useCallback(async (newBinding: TabBinding) => {
    let currentByBm: Record<string, TabBinding> = { ...bindingsByBookmarkIdRef.current };
    let currentByTab: Record<number, string> = { ...bookmarkIdByTabIdRef.current };

    if (chrome?.storage?.session?.get) {
      try {
        const fresh = await chrome.storage.session.get([
          'bindingsByBookmarkId',
          'bookmarkIdByTabId'
        ]);
        if (fresh?.bindingsByBookmarkId && typeof fresh.bindingsByBookmarkId === 'object') {
          currentByBm = { ...(fresh.bindingsByBookmarkId as Record<string, TabBinding>) };
        }
        if (fresh?.bookmarkIdByTabId && typeof fresh.bookmarkIdByTabId === 'object') {
          currentByTab = { ...(fresh.bookmarkIdByTabId as Record<number, string>) };
        }
      } catch {
        // fall back to latest refs
      }
    }

    const prevBmId = currentByTab[newBinding.tabId];
    if (prevBmId && prevBmId !== newBinding.bookmarkId) {
      delete currentByBm[prevBmId];
    }
    for (const [bmId, existing] of Object.entries(currentByBm)) {
      if (bmId !== newBinding.bookmarkId && existing?.tabId === newBinding.tabId) {
        delete currentByBm[bmId];
      }
    }

    currentByBm[newBinding.bookmarkId] = newBinding;
    currentByTab[newBinding.tabId] = newBinding.bookmarkId;

    await chrome.storage.session.set({
      bindingsByBookmarkId: currentByBm,
      bookmarkIdByTabId: currentByTab
    });
    await upsertPersistedBindings({ [newBinding.bookmarkId]: newBinding });
  }, []);

  /**
   * Bookmark currently focused page directly into a given folder
   */
  const handleBookmarkCurrentPage = useCallback(
    async (targetFolderId: string) => {
      try {
        const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (currentTab && currentTab.url) {
          const title = currentTab.title || currentTab.url || 'New Tab';
          const newBookmark = await chrome.bookmarks.create({
            parentId: targetFolderId,
            title,
            url: currentTab.url
          });
          void captureVerifiedTabFavicon(currentTab, currentTab.url);

          // Bind tab immediately if present
          if (typeof currentTab.id === 'number') {
            const newBinding: TabBinding = {
              bookmarkId: newBookmark.id,
              tabId: currentTab.id,
              windowId: currentTab.windowId,
              originalUrl: currentTab.url,
              currentUrl: currentTab.url,
              currentTitle: title,
              isNavigatedAway: false
            };
            await commitImmediateTabBinding(newBinding);
          }
        }
      } catch (err) {
        console.warn('[Arctic] Could not bookmark current page:', err);
      }
    },
    [commitImmediateTabBinding]
  );

  /**
   * Replace an existing bookmark's URL with the currently focused page URL.
   * Keeps the user's custom title unchanged, updates the tab binding's originalUrl,
   * and clears isNavigatedAway so the row returns to standard styling.
   */
  const handleReplaceBookmarkUrl = useCallback(
    async (bookmarkId: string) => {
      try {
        const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (currentTab && currentTab.url) {
          // 1. Update bookmark URL without changing custom title
          await updateBookmarkUrl(bookmarkId, currentTab.url);
          // 2. Immediately update the tab binding's originalUrl and clear isNavigatedAway
          await updateBookmarkBindingUrl(bookmarkId, currentTab.url);
          // 3. Persist verified favicon for the updated bookmark URL
          void captureVerifiedTabFavicon(currentTab, currentTab.url);
        }
      } catch (err) {
        console.warn('[Arctic] Could not replace bookmark url:', err);
      }
    },
    [updateBookmarkUrl, updateBookmarkBindingUrl]
  );

  const openInputInNewTab = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;
      ensureTodayTabsExpanded();
      const normalized = normalizeNavigationInput(trimmed);
      if (normalized) {
        await createNewTab(normalized, activeSpaceId);
        return;
      }
      if (typeof chrome !== 'undefined' && typeof chrome.search?.query === 'function') {
        try {
          await chrome.search.query({ text: trimmed, disposition: 'NEW_TAB' });
          return;
        } catch {
          // fall back to Google search URL
        }
      }
      await createNewTab(
        `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`,
        activeSpaceId
      );
    },
    [activeSpaceId, createNewTab, ensureTodayTabsExpanded]
  );

  const handleOpenHeaderUrlEditor = useCallback(() => {
    const rawActiveUrl = activeTabUrlRef.current || '';
    const isBlankOrInternalNewTab =
      !rawActiveUrl ||
      rawActiveUrl === 'about:blank' ||
      rawActiveUrl.startsWith('chrome://newtab') ||
      rawActiveUrl.includes('/newtab.html') ||
      rawActiveUrl.includes('/command.html');

    void openUrlEditor({
      mode: 'addressBar',
      badgeLabel: 'Address Bar',
      title:
        !isBlankOrInternalNewTab && activeTabTitleRef.current
          ? activeTabTitleRef.current
          : 'Navigate or Search',
      initialUrl: isBlankOrInternalNewTab ? '' : rawActiveUrl,
      placeholder: 'Search or enter URL...',
      allowSearchQuery: true,
      primaryActionLabel: 'Go',
      secondaryActionLabel: 'Open in New Tab',
      selectAllOnOpen: true,
      onSubmit: async (action, resolvedValue) => {
        if (action === 'secondary') {
          await openInputInNewTab(resolvedValue);
        } else {
          await navigateActiveTab(resolvedValue);
        }
      }
    });
  }, [navigateActiveTab, openInputInNewTab, openUrlEditor]);

  const handleEditBookmarkUrl = useCallback(
    (bookmark: chrome.bookmarks.BookmarkTreeNode) => {
      if (!bookmark.url) return;
      const existingBinding = bindingsByBookmarkIdRef.current[bookmark.id];
      const liveTabUrl =
        existingBinding?.isNavigatedAway && existingBinding.currentUrl
          ? existingBinding.currentUrl
          : undefined;

      void openUrlEditor({
        mode: 'bookmark',
        badgeLabel: 'Saved URL',
        title: bookmark.title || 'Saved Tab',
        initialUrl: bookmark.url,
        placeholder: 'https://example.com',
        allowSearchQuery: false,
        primaryActionLabel: 'Save',
        secondaryActionLabel: existingBinding ? 'Save & Navigate' : 'Save & Open',
        liveTabUrl,
        selectAllOnOpen: false,
        onSubmit: async (action, resolvedUrl) => {
          await updateBookmarkUrl(bookmark.id, resolvedUrl);
          if (!hasTextFragment(resolvedUrl)) {
            void removeStoredHighlights([bookmark.id]);
          }

          if (action === 'primary') {
            await updateBookmarkBindingUrl(bookmark.id, resolvedUrl, false);
            return;
          }

          const latestBinding = bindingsByBookmarkIdRef.current[bookmark.id];
          if (latestBinding && typeof latestBinding.tabId === 'number') {
            await updateBookmarkBindingUrl(bookmark.id, resolvedUrl, true);
            try {
              await chrome.tabs.update(latestBinding.tabId, {
                url: resolvedUrl,
                active: true
              });
              if (hasTextFragment(resolvedUrl)) {
                void scrollToHighlightInTab(latestBinding.tabId, resolvedUrl);
              }
            } catch (err) {
              console.warn('[Arctic] Could not navigate bound tab after URL edit:', err);
            }
          } else {
            try {
              const newTab = await chrome.tabs.create({ url: resolvedUrl, active: true });
              if (typeof newTab?.id === 'number') {
                const newBinding: TabBinding = {
                  bookmarkId: bookmark.id,
                  tabId: newTab.id,
                  windowId: newTab.windowId,
                  originalUrl: resolvedUrl,
                  currentUrl: resolvedUrl,
                  currentTitle: bookmark.title || resolvedUrl,
                  isNavigatedAway: false
                };
                await commitImmediateTabBinding(newBinding);
                if (hasTextFragment(resolvedUrl)) {
                  void scrollToHighlightInTab(newTab.id, resolvedUrl);
                }
              }
            } catch (err) {
              console.warn('[Arctic] Could not open saved tab after URL edit:', err);
            }
          }
        }
      });
    },
    [commitImmediateTabBinding, openUrlEditor, updateBookmarkBindingUrl, updateBookmarkUrl]
  );

  const handleEditOpenTabUrl = useCallback(
    (tab: chrome.tabs.Tab) => {
      if (typeof tab.id !== 'number') return;
      const tabId = tab.id;
      const initialUrl = getEffectiveTabUrl(tab) || tab.url || '';
      const isTabActive = tabId === activeTabIdRef.current;

      void openUrlEditor({
        mode: 'openTab',
        badgeLabel: 'Tab URL',
        title: tab.title || 'Open Tab',
        initialUrl,
        placeholder: 'https://example.com',
        allowSearchQuery: true,
        primaryActionLabel: isTabActive ? 'Go' : 'Update URL',
        secondaryActionLabel: isTabActive ? 'Open in New Tab' : 'Update & Switch',
        selectAllOnOpen: false,
        onSubmit: async (action, resolvedValue) => {
          if (action === 'secondary') {
            if (isTabActive) {
              await openInputInNewTab(resolvedValue);
            } else {
              await navigateTabById(tabId, resolvedValue, true);
            }
          } else {
            await navigateTabById(tabId, resolvedValue, isTabActive);
          }
        }
      });
    },
    [navigateTabById, openInputInNewTab, openUrlEditor]
  );

  const handleCloseScratchpadDrawer = useCallback(() => {
    setIsScratchpadOpen(false);
  }, [setIsScratchpadOpen]);

  /**
   * Create a new document bookmark (.new shortcut) in a target folder and open it
   */
  const handleCreateGoogleDoc = useCallback(
    async (targetFolderId: string, docUrl = 'https://docs.new', docTitle = 'New Google Doc') => {
      try {
        const newBookmark = await chrome.bookmarks.create({
          parentId: targetFolderId,
          title: docTitle,
          url: docUrl
        });
        const newTab = await chrome.tabs.create({ url: docUrl, active: true });
        if (typeof newTab.id === 'number') {
          const newBinding: TabBinding = {
            bookmarkId: newBookmark.id,
            tabId: newTab.id,
            windowId: newTab.windowId,
            originalUrl: docUrl,
            currentUrl: docUrl,
            currentTitle: docTitle,
            isNavigatedAway: false
          };
          await commitImmediateTabBinding(newBinding);
        }
      } catch (err) {
        console.warn('[Arctic] Could not create document bookmark:', err);
      }
    },
    [commitImmediateTabBinding]
  );

  // Helper to collect all visible bookmark IDs under current space tree for range selection
  const getVisibleBookmarkIds = useCallback(
    (nodes: chrome.bookmarks.BookmarkTreeNode[]): string[] => {
      const result: string[] = [];
      const traverse = (list: chrome.bookmarks.BookmarkTreeNode[]) => {
        for (const node of list) {
          if (node.url) {
            result.push(node.id);
          } else {
            const isCollapsed = collapsedFolderIds[node.id] !== undefined ? Boolean(collapsedFolderIds[node.id]) : true;
            if (!isCollapsed && node.children) {
              traverse(node.children);
            }
          }
        }
      };
      traverse(nodes);
      return result;
    },
    [collapsedFolderIds]
  );

  const visibleWorkspaceBookmarkIds = useMemo(
    () => (isActiveSpaceCollapsed ? [] : getVisibleBookmarkIds(workspaceBookmarks)),
    [isActiveSpaceCollapsed, getVisibleBookmarkIds, workspaceBookmarks]
  );
  const visibleWorkspaceBookmarkIdsRef = React.useRef<string[]>(visibleWorkspaceBookmarkIds);
  visibleWorkspaceBookmarkIdsRef.current = visibleWorkspaceBookmarkIds;

  const visibleUnpinnedTabsRef = React.useRef<chrome.tabs.Tab[]>(visibleUnpinnedTabs);
  visibleUnpinnedTabsRef.current = visibleUnpinnedTabs;

  // Prune stale bookmark selections when bookmarks are deleted, moved, unpinned, or hidden inside collapsed folders
  useEffect(() => {
    if (loading) return;
    const visibleSet = new Set<string>(visibleWorkspaceBookmarkIds);
    setSelectedBookmarkIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const bid of prev) {
        if (visibleSet.has(bid)) {
          next.add(bid);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (
      lastSelectedBookmarkIdRef.current !== null &&
      !visibleSet.has(lastSelectedBookmarkIdRef.current)
    ) {
      lastSelectedBookmarkIdRef.current = null;
    }
  }, [loading, visibleWorkspaceBookmarkIds]);

  // Prune stale open-tab selections when tabs close externally, bind/pin to bookmarks, or move spaces
  useEffect(() => {
    if (!isInitialTabsLoaded) return;
    const visibleSet = new Set<number>();
    for (const tab of visibleUnpinnedTabs) {
      if (typeof tab.id === 'number') {
        visibleSet.add(tab.id);
      }
    }
    setSelectedTabIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const tid of prev) {
        if (visibleSet.has(tid)) {
          next.add(tid);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (
      lastSelectedTabIdRef.current !== null &&
      !visibleSet.has(lastSelectedTabIdRef.current)
    ) {
      lastSelectedTabIdRef.current = null;
    }
  }, [isInitialTabsLoaded, visibleUnpinnedTabs]);

  const handleSelectBookmark = useCallback(
    (bookmark: chrome.bookmarks.BookmarkTreeNode, e: React.MouseEvent) => {
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedTabIdRef.current = null;

      if (e.metaKey || e.ctrlKey) {
        setSelectedBookmarkIds((prev) => {
          const next = new Set(prev);
          if (next.has(bookmark.id)) {
            next.delete(bookmark.id);
          } else {
            next.add(bookmark.id);
          }
          return next;
        });
        lastSelectedBookmarkIdRef.current = bookmark.id;
      } else if (e.shiftKey) {
        const visibleIds = visibleWorkspaceBookmarkIdsRef.current;
        const currentSelected = selectedBookmarkIdsRef.current;
        const anchorId =
          lastSelectedBookmarkIdRef.current ||
          (currentSelected.size > 0 ? Array.from(currentSelected)[0] : null);

        const idxA = anchorId ? visibleIds.indexOf(anchorId) : -1;
        const idxB = visibleIds.indexOf(bookmark.id);

        if (idxA !== -1 && idxB !== -1) {
          const start = Math.min(idxA, idxB);
          const end = Math.max(idxA, idxB);
          const range = visibleIds.slice(start, end + 1);
          setSelectedBookmarkIds(new Set(range));
        } else {
          setSelectedBookmarkIds(new Set([bookmark.id]));
          lastSelectedBookmarkIdRef.current = bookmark.id;
        }
      } else {
        setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
        lastSelectedBookmarkIdRef.current = bookmark.id;
      }
    },
    []
  );

  const handleSelectTab = useCallback(
    (tab: chrome.tabs.Tab, e: React.MouseEvent) => {
      if (typeof tab.id !== 'number') return;
      const tid = tab.id;
      setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedBookmarkIdRef.current = null;

      if (e.metaKey || e.ctrlKey) {
        setSelectedTabIds((prev) => {
          const next = new Set(prev);
          if (next.has(tid)) {
            next.delete(tid);
          } else {
            next.add(tid);
          }
          return next;
        });
        lastSelectedTabIdRef.current = tid;
      } else if (e.shiftKey) {
        const visibleTabIds = visibleUnpinnedTabsRef.current
          .map((t) => t.id)
          .filter((id): id is number => typeof id === 'number');
        const currentSelected = selectedTabIdsRef.current;

        const anchorId =
          typeof lastSelectedTabIdRef.current === 'number'
            ? lastSelectedTabIdRef.current
            : currentSelected.size > 0
            ? Array.from(currentSelected)[0]
            : null;

        const idxA = typeof anchorId === 'number' ? visibleTabIds.indexOf(anchorId) : -1;
        const idxB = visibleTabIds.indexOf(tid);

        if (idxA !== -1 && idxB !== -1) {
          const start = Math.min(idxA, idxB);
          const end = Math.max(idxA, idxB);
          const range = visibleTabIds.slice(start, end + 1);
          setSelectedTabIds(new Set(range));
        } else {
          setSelectedTabIds(new Set([tid]));
          lastSelectedTabIdRef.current = tid;
        }
      } else {
        setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
        lastSelectedTabIdRef.current = tid;
      }
    },
    []
  );

  /**
   * Delete one or more bookmarks/folders and close any open running tabs bound to them or their children
   * in a single synchronous optimistic batch so rows never flicker unbound before disappearing.
   */
  const handleDeleteMultipleBookmarks = useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
      if (uniqueIds.length === 0) return;

      const targetIdSet = new Set(uniqueIds);
      setSelectedBookmarkIds((prev) => {
        if (prev.size === 0) return prev;
        let changed = false;
        const next = new Set<string>();
        for (const id of prev) {
          if (targetIdSet.has(id)) {
            changed = true;
          } else {
            next.add(id);
          }
        }
        return changed ? next : prev;
      });

      const bookmarkIdsSet = new Set<string>(uniqueIds);
      const missingSubtreeIds: string[] = [];
      const snapshotTrees = bookmarkTreesSnapshotRef.current;

      const findNode = (
        nodes: chrome.bookmarks.BookmarkTreeNode[],
        targetId: string
      ): chrome.bookmarks.BookmarkTreeNode | null => {
        for (const node of nodes) {
          if (node.id === targetId) return node;
          if (node.children) {
            const found = findNode(node.children, targetId);
            if (found) return found;
          }
        }
        return null;
      };

      const collectDescendants = (node: chrome.bookmarks.BookmarkTreeNode) => {
        if (node.id) {
          bookmarkIdsSet.add(node.id);
        }
        if (node.children) {
          for (const child of node.children) {
            collectDescendants(child);
          }
        }
      };

      for (const id of uniqueIds) {
        const found = findNode(snapshotTrees, id);
        if (found) {
          collectDescendants(found);
        } else {
          missingSubtreeIds.push(id);
        }
      }

      // If any target ID was not in our in-memory snapshot, resolve its subtree before closing tabs
      for (const missingId of missingSubtreeIds) {
        try {
          const [subtree] = await chrome.bookmarks.getSubTree(missingId);
          if (subtree) {
            collectDescendants(subtree);
          }
        } catch {
          // ignore if subtree cannot be queried
        }
      }

      const bookmarkIdsToClose = Array.from(bookmarkIdsSet);
      const tabIdsToCloseSet = new Set<number>();
      const latestBindings = bindingsByBookmarkIdRef.current;
      for (const bId of bookmarkIdsToClose) {
        const binding = latestBindings[bId];
        if (binding && typeof binding.tabId === 'number') {
          tabIdsToCloseSet.add(binding.tabId);
        }
      }
      const tabIdsToClose = Array.from(tabIdsToCloseSet);

      if (tabIdsToClose.length > 0) {
        setSelectedTabIds((prev) => {
          if (prev.size === 0) return prev;
          let changed = false;
          const next = new Set<number>();
          for (const tid of prev) {
            if (tabIdsToCloseSet.has(tid)) {
              changed = true;
            } else {
              next.add(tid);
            }
          }
          return changed ? next : prev;
        });
      }

      try {
        // Kick off both bookmark tree pruning and tab pruning synchronously in the same tick
        // so React batches them into one smooth render without an intermediate "unbound" flash.
        const removePromise = removeMultipleBookmarksOrFolders(uniqueIds);
        const closePromise =
          tabIdsToClose.length > 0 ? closeMultipleTabs(tabIdsToClose) : Promise.resolve();
        await Promise.all([
          removePromise,
          closePromise,
          removeStoredHighlights(bookmarkIdsToClose)
        ]);
      } catch (err) {
        console.warn('[Arctic] Error deleting bookmark(s) and closing tabs:', err);
        await removeMultipleBookmarksOrFolders(uniqueIds);
      }
    },
    [closeMultipleTabs, removeMultipleBookmarksOrFolders]
  );

  const handleMoveMultipleBookmarksToSpace = useCallback(
    async (ids: string[], targetSpaceFolderId: string) => {
      await moveBookmarks(ids, targetSpaceFolderId);
      setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedBookmarkIdRef.current = null;
    },
    [moveBookmarks]
  );

  const handleCloseMultipleTabs = useCallback(
    async (tabIds: number[]) => {
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedTabIdRef.current = null;
      await closeMultipleTabs(tabIds);
    },
    [closeMultipleTabs]
  );

  const handlePinMultipleTabsToWorkspace = useCallback(
    async (_tabs: chrome.tabs.Tab[]) => {
      const ids = Array.from(selectedTabIdsRef.current);
      const targetTabs = ids
        .map(
          (id) =>
            visibleUnpinnedTabsRef.current.find((t) => t.id === id) ||
            (!bookmarkIdByTabIdRef.current[id] ? tabsByTabIdRef.current[id] : undefined) ||
            unpinnedTabsRef.current.find((t) => t.id === id)
        )
        .filter((t): t is chrome.tabs.Tab => Boolean(t));
      if (activeFolderIds.workspaceId && targetTabs.length > 0) {
        await pinMultipleTabs(targetTabs, activeFolderIds.workspaceId);
      }
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedTabIdRef.current = null;
    },
    [activeFolderIds.workspaceId, pinMultipleTabs]
  );

  const handlePinMultipleTabsToSpace = useCallback(
    async (_tabs: chrome.tabs.Tab[], targetSpaceFolderId: string) => {
      const ids = Array.from(selectedTabIdsRef.current);
      const targetTabs = ids
        .map(
          (id) =>
            visibleUnpinnedTabsRef.current.find((t) => t.id === id) ||
            (!bookmarkIdByTabIdRef.current[id] ? tabsByTabIdRef.current[id] : undefined) ||
            unpinnedTabsRef.current.find((t) => t.id === id)
        )
        .filter((t): t is chrome.tabs.Tab => Boolean(t));
      if (targetTabs.length > 0) {
        await pinMultipleTabs(targetTabs, targetSpaceFolderId);
      }
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedTabIdRef.current = null;
    },
    [pinMultipleTabs]
  );

  const handleDiscardMultipleTabs = useCallback(
    async (tabIds: number[]) => {
      for (const tid of tabIds) {
        if (discardTab) await discardTab(tid);
      }
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
    },
    [discardTab]
  );

  /**
   * Handle drop of items (unpinned tab, bookmark, or folder) onto a folder, bookmark, or space
   */
  const handleDropItemToFolder = useCallback(
    async (data: { type: string; [key: string]: unknown }, targetFolderId: string, targetIndex?: number) => {
      if (data.type === 'openTab') {
        const tabIds: number[] =
          Array.isArray(data.tabIds) && data.tabIds.length > 0
            ? (data.tabIds as number[])
            : typeof data.tabId === 'number'
            ? [data.tabId as number]
            : [];

        const tabsToPin: chrome.tabs.Tab[] = [];
        for (const tid of tabIds) {
          const tab =
            visibleUnpinnedTabsRef.current.find((t) => t.id === tid) ||
            tabsByTabIdRef.current[tid] ||
            unpinnedTabsRef.current.find((t) => t.id === tid) || {
              id: tid,
              url: (data.url as string) || '',
              title: (data.title as string) || 'Pinned Tab',
              windowId: 0
            };
          tabsToPin.push(tab as chrome.tabs.Tab);
        }

        if (tabsToPin.length > 0) {
          await pinMultipleTabs(tabsToPin, targetFolderId, targetIndex, (createdNodes) => {
            insertOptimisticBookmarks(createdNodes, targetFolderId, targetIndex);
          });
        }
        setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
        lastSelectedTabIdRef.current = null;
      } else if (
        data.type === 'bookmark' ||
        data.type === 'folder' ||
        data.type === 'quickAccess'
      ) {
        const rawIds: string[] =
          Array.isArray(data.ids) && data.ids.length > 0
            ? (data.ids as string[])
            : typeof data.id === 'string'
            ? [data.id as string]
            : [];
        const ids = rawIds.filter((bid) => bid !== targetFolderId);
        if (ids.length > 0) {
          const visibleIds = visibleWorkspaceBookmarkIdsRef.current;
          const sortedIds = [...ids].sort((a, b) => {
            const idxA = visibleIds.indexOf(a);
            const idxB = visibleIds.indexOf(b);
            if (idxA === -1 && idxB === -1) return 0;
            if (idxA === -1) return 1;
            if (idxB === -1) return -1;
            return idxA - idxB;
          });
          await moveBookmarks(sortedIds, targetFolderId, targetIndex);
        }
        setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
        lastSelectedBookmarkIdRef.current = null;
      }
    },
    [pinMultipleTabs, insertOptimisticBookmarks, moveBookmarks]
  );

  /**
   * Reorder Quick Access tiles via drag and drop
   */
  const handleReorderQuickAccess = useCallback(
    async (draggedId: string, targetIndex: number) => {
      if (!activeFolderIds.quickAccessId) return;
      await moveBookmarks([draggedId], activeFolderIds.quickAccessId, targetIndex);
    },
    [activeFolderIds.quickAccessId, moveBookmarks]
  );

  const handleDropItemToQuickAccess = useCallback(
    (data: { type: string; [key: string]: unknown }, targetIndex?: number) => {
      if (!activeFolderIds.quickAccessId) return;
      void handleDropItemToFolder(data, activeFolderIds.quickAccessId, targetIndex);
    },
    [activeFolderIds.quickAccessId, handleDropItemToFolder]
  );

  /**
   * Handle reordering bookmarks within a folder
   */
  const handleMoveBookmarkToIndex = useCallback(
    async (draggedId: string, targetParentId: string, targetIndex?: number) => {
      try {
        const currentSelected = selectedBookmarkIdsRef.current;
        const ids =
          currentSelected.has(draggedId) && currentSelected.size > 1
            ? Array.from(currentSelected)
            : [draggedId];
        const visibleIds = visibleWorkspaceBookmarkIdsRef.current;
        const sortedIds = [...ids].sort((a, b) => {
          const idxA = visibleIds.indexOf(a);
          const idxB = visibleIds.indexOf(b);
          if (idxA === -1 && idxB === -1) return 0;
          if (idxA === -1) return 1;
          if (idxB === -1) return -1;
          return idxA - idxB;
        });
        await moveBookmarks(sortedIds, targetParentId, targetIndex);
        setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
        lastSelectedBookmarkIdRef.current = null;
      } catch (err) {
        console.warn('[Arctic] Could not reorder bookmark:', err);
      }
    },
    [moveBookmarks]
  );

  /**
   * Quick Unpin Bookmark:
   * Moves the tab to unpinned Today's Tabs (opens if not already open) and deletes the bookmark.
   */
  const handleUnpinBookmarkToTodayTabs = useCallback(
    async (bookmark: chrome.bookmarks.BookmarkTreeNode) => {
      setSelectedBookmarkIds((prev) => {
        if (!prev.has(bookmark.id)) return prev;
        const next = new Set(prev);
        next.delete(bookmark.id);
        return next;
      });
      try {
        const unpinPromise = unpinBookmarkTab(bookmark, activeSpaceId);
        const removePromise = removeBookmarkOrFolder(bookmark.id);
        await Promise.all([unpinPromise, removePromise]);
      } catch (err) {
        console.warn('[Arctic] Could not unpin bookmark:', err);
      }
    },
    [unpinBookmarkTab, activeSpaceId, removeBookmarkOrFolder]
  );

  /**
   * Delete bookmark or folder and close any open running tabs bound to it or its children.
   */
  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      await handleDeleteMultipleBookmarks([id]);
    },
    [handleDeleteMultipleBookmarks]
  );

  const rootBookmarkStartRenameById = useMemo(() => {
    const map: Record<string, () => void> = {};
    for (const child of workspaceBookmarks) {
      if (child.url) {
        const id = child.id;
        const title = child.title || '';
        map[id] = () => handleStartRename('bookmark', id, title);
      }
    }
    return map;
  }, [workspaceBookmarks, handleStartRename]);

  const handleToggleTodayTabsCollapse = useCallback(() => {
    toggleSectionCollapse('todayTabs');
  }, [toggleSectionCollapse]);

  const handleCloseAllVisibleUnpinnedTabs = useCallback(() => {
    const ids = visibleUnpinnedTabsRef.current
      .map((t) => t.id)
      .filter((id): id is number => typeof id === 'number');
    closeSpaceUnpinnedTabs(ids);
  }, [closeSpaceUnpinnedTabs]);

  const collectBookmarkIdsForSpace = useCallback(
    (targetSpaceId: string): Set<string> => {
      const ids = new Set<string>();
      const targetSpace = spaces.find((s) => s.id === targetSpaceId);
      const homeSpace = spaces.find((s) => s.id === 'home');
      const rootsToSearch: chrome.bookmarks.BookmarkTreeNode[] = [...allSpaceBookmarkNodes];
      if (workspaceNode) rootsToSearch.push(workspaceNode);
      if (quickAccessNode) rootsToSearch.push(quickAccessNode);

      const findNodeById = (
        nodes: chrome.bookmarks.BookmarkTreeNode[],
        targetId: string
      ): chrome.bookmarks.BookmarkTreeNode | null => {
        for (const node of nodes) {
          if (node.id === targetId) return node;
          if (node.children) {
            const nested = findNodeById(node.children, targetId);
            if (nested) return nested;
          }
        }
        return null;
      };

      const walkLeaves = (
        node: chrome.bookmarks.BookmarkTreeNode | null,
        skipFolderId?: string
      ) => {
        if (!node) return;
        if (skipFolderId && node.id === skipFolderId) return;
        if (node.url) {
          if (!isScratchpadUrl(node.url) && node.title !== 'Scratchpad Backup') {
            ids.add(node.id);
          }
          return;
        }
        if (node.children) {
          for (const child of node.children) {
            walkLeaves(child, skipFolderId);
          }
        }
      };

      if (targetSpace?.folderId) {
        const wsFolder = findNodeById(rootsToSearch, targetSpace.folderId);
        const skipHomeQa =
          targetSpace.id !== 'home' && homeSpace?.quickAccessFolderId
            ? homeSpace.quickAccessFolderId
            : undefined;
        walkLeaves(wsFolder, skipHomeQa);
      }

      const targetQaId = targetSpace?.quickAccessFolderId;
      const shouldIncludeQa =
        Boolean(targetQaId) &&
        (targetSpace?.id === 'home' || targetQaId !== homeSpace?.quickAccessFolderId);
      if (shouldIncludeQa && targetQaId) {
        const qaFolder = findNodeById(rootsToSearch, targetQaId);
        walkLeaves(qaFolder);
      }

      return ids;
    },
    [spaces, allSpaceBookmarkNodes, workspaceNode, quickAccessNode]
  );

  const activateSpaceMruTab = useCallback(
    async (spaceId: string) => {
      const spaceBookmarkIds = collectBookmarkIdsForSpace(spaceId);
      const mruTabId = getMostRecentTabIdForSpace(spaceId, spaceBookmarkIds);
      if (typeof mruTabId === 'number' && mruTabId !== activeTabId) {
        await focusTab(mruTabId);
      }
    },
    [activeTabId, collectBookmarkIdsForSpace, focusTab, getMostRecentTabIdForSpace]
  );
  activateSpaceMruTabRef.current = activateSpaceMruTab;

  const handleSelectSpace = useCallback(
    async (spaceId: string) => {
      const selectPromise = selectSpace(spaceId);
      await activateSpaceMruTab(spaceId);
      await selectPromise;
    },
    [activateSpaceMruTab, selectSpace]
  );

  const handleCreateNewTabInActiveSpace = useCallback(() => {
    createNewTab(undefined, activeSpaceId);
  }, [createNewTab, activeSpaceId]);

  const handleStartOpenTabRename = useCallback(
    (tab: chrome.tabs.Tab) => {
      if (typeof tab.id === 'number') {
        handleStartRename('openTab', tab.id, tab.title || '');
      }
    },
    [handleStartRename]
  );

  const handleDropItemToSpace = useCallback(
    (data: { type: string; [key: string]: unknown }, targetFolderId: string) => {
      if (data.type === 'openTab') {
        const targetSpace = spaces.find(
          (s) => s.folderId === targetFolderId || s.id === targetFolderId
        );
        if (targetSpace) {
          if (Array.isArray(data.tabIds) && data.tabIds.length > 0) {
            moveTabsToSpace(data.tabIds as number[], targetSpace.id);
          } else if (typeof data.tabId === 'number') {
            setTabSpace(data.tabId as number, targetSpace.id);
          }
          return;
        }
      }
      void handleDropItemToFolder(data, targetFolderId);
    },
    [spaces, moveTabsToSpace, setTabSpace, handleDropItemToFolder]
  );

  const handleOpenSettings = useCallback(() => {
    setIsSettingsOpen(true);
  }, []);

  const handleCloseSettings = useCallback(() => {
    setIsSettingsOpen(false);
  }, []);

  const discardedTabsCount = useMemo(() => {
    let count = 0;
    for (const tabIdStr of Object.keys(discardedTabsByTabId)) {
      if (discardedTabsByTabId[Number(tabIdStr)]) count++;
    }
    for (const tab of unpinnedTabs) {
      if (tab.discarded && !discardedTabsByTabId[tab.id!]) {
        count++;
      }
    }
    return count;
  }, [discardedTabsByTabId, unpinnedTabs]);

  const handleToggleBottomScratchpad = useCallback(() => {
    toggleScratchpadOpen();
  }, [toggleScratchpadOpen]);

  const handleContainerClick = useCallback((e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      setSelectedBookmarkIds((prev) => (prev.size === 0 ? prev : new Set()));
      setSelectedTabIds((prev) => (prev.size === 0 ? prev : new Set()));
      lastSelectedBookmarkIdRef.current = null;
      lastSelectedTabIdRef.current = null;
    }
  }, []);

  const handleContainerDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) {
        ensureTodayTabsExpanded();
        handleCreateNewTabInActiveSpace();
      }
    },
    [ensureTodayTabsExpanded, handleCreateNewTabInActiveSpace]
  );

  shortcutHandlersRef.current = {
    openHeaderUrlEditor: handleOpenHeaderUrlEditor,
    closeMultipleTabs: handleCloseMultipleTabs,
    deleteMultipleBookmarks: handleDeleteMultipleBookmarks,
    pinTabToWorkspace: handlePinTabToWorkspace,
    bookmarkCurrentPage: handleBookmarkCurrentPage,
    selectSpace: handleSelectSpace,
    startRename: handleStartRename
  };

  const showLeftSideTipRef = React.useRef(showLeftSideTip);
  showLeftSideTipRef.current = showLeftSideTip;

  const handleRootPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!chrome?.windows?.getCurrent || (e.screenX === 0 && e.clientX === 0)) {
        return;
      }
      const now = Date.now();
      if (
        lastDockPointerCheckAtRef.current > 0 &&
        now - lastDockPointerCheckAtRef.current < 2000
      ) {
        return;
      }
      lastDockPointerCheckAtRef.current = now;
      const screenX = e.screenX;
      const clientX = e.clientX;
      chrome.windows.getCurrent((win) => {
        if (
          win &&
          typeof win.left === 'number' &&
          typeof win.width === 'number' &&
          win.width > 0
        ) {
          const panelScreenLeft = screenX - clientX;
          const detectedSide: 'left' | 'right' =
            panelScreenLeft - win.left < win.width / 2 ? 'left' : 'right';
          setSidebarDockSide((prev) => {
            if (prev !== detectedSide) {
              chrome.storage.local.set({ sidebarDockSide: detectedSide } as LocalSettings);
            }
            return detectedSide;
          });
          if (showLeftSideTipRef.current && detectedSide === 'left') {
            dismissLeftSideTip();
          }
        }
      });
    },
    [dismissLeftSideTip]
  );

  return (
    <div
      style={{ background: 'var(--theme-bg-gradient)' }}
      onPointerDown={handleRootPointerDown}
      className="flex flex-col h-screen w-full text-zinc-800 dark:text-zinc-100 select-none overflow-hidden font-sans transition-colors duration-200"
    >
      {/* Header with Address Bar */}
      <Header
        activeTabUrl={activeTabUrl}
        isActiveTabLoading={isActiveTabLoading}
        onReloadActiveTab={reloadActiveTab}
        onDuplicateActiveTab={handleDuplicateActiveTab}
        onStopLoadingActiveTab={stopLoadingActiveTab}
        onNavigateActiveTab={navigateActiveTab}
        onOpenUrlEditor={handleOpenHeaderUrlEditor}
        onGoBackActiveTab={goBackActiveTab}
        onGoBackInNewTab={handleGoBackInNewTab}
        onCopyActiveTabUrl={handleCopyActiveTabUrl}
        copyFeedbackSignal={copyFeedbackSignal}
        onHideSidebar={handleHideSidebarClick}
        sidebarDockSide={sidebarDockSide}
      />

      {/* First-Run Left-Side Positioning Tip Banner */}
      {showLeftSideTip && (
        <div className="mx-2.5 mt-2 p-2.5 rounded-xl bg-cyan-500/10 dark:bg-cyan-500/15 border border-cyan-500/25 text-zinc-800 dark:text-zinc-200 flex items-start gap-2 text-xs shadow-xs animate-in fade-in slide-in-from-top-1">
          <PanelLeft className="w-4 h-4 text-cyan-600 dark:text-cyan-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
              Prefer Arctic on the Left?
            </div>
            <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
              Chrome opens sidebars on the right by default. You can switch sidebar alignment to the left anytime in Chrome Appearance Settings.
            </p>
            <div className="flex items-center gap-2 mt-2">
              <button
                type="button"
                onClick={() => {
                  dismissLeftSideTip();
                  chrome.tabs.create({ url: 'chrome://settings/appearance' });
                }}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-cyan-600 hover:bg-cyan-500 text-white transition-colors shadow-xs active:scale-95"
              >
                Open Settings
              </button>
              <button
                type="button"
                onClick={dismissLeftSideTip}
                className="px-2 py-1 rounded-lg text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissLeftSideTip}
            title="Dismiss"
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors -mr-1 -mt-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {fileAccessNoticeVisible && (
        <div
          data-testid="file-access-permission-hint"
          className="mx-2.5 mt-2 px-2.5 py-2 rounded-xl bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/25 flex items-center justify-between gap-2 text-[11px] text-zinc-700 dark:text-zinc-200 animate-in fade-in slide-in-from-top-1"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <FileWarning className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
            <span className="leading-snug">
              Enable <strong>Allow access to file URLs</strong> in Chrome to reload or reset local HTML files.
            </span>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                dismissFileAccessNotice();
                const extId = chrome?.runtime?.id;
                const targetUrl = extId
                  ? `chrome://extensions/?id=${extId}`
                  : 'chrome://extensions';
                chrome.tabs.create({ url: targetUrl });
              }}
              className="px-2 py-1 rounded-lg font-semibold text-[11px] text-white bg-amber-600 hover:bg-amber-500 transition-colors whitespace-nowrap"
            >
              Settings
            </button>
            <button
              type="button"
              aria-label="Dismiss local file access notice"
              onClick={dismissFileAccessNotice}
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {showPageFocusPermissionHint &&
        !hasEdgeHostPermission &&
        tabPageFocusEnabled &&
        !hasDismissedPageFocusTip && (
          <div
            data-testid="page-focus-permission-hint"
            className="mx-2.5 mt-2 px-2.5 py-2 rounded-xl bg-cyan-500/10 dark:bg-cyan-500/15 border border-cyan-500/25 flex items-center justify-between gap-2 text-[11px] text-zinc-700 dark:text-zinc-200 animate-in fade-in slide-in-from-top-1"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Keyboard className="w-3.5 h-3.5 theme-accent-text flex-shrink-0" />
              <span className="leading-snug">
                Allow page access to use media &amp; arrow keys right after switching tabs.
              </span>
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={() => handleToggleTabPageFocus(true)}
                className="px-2 py-1 rounded-lg font-semibold text-[11px] text-white theme-accent-bg hover:opacity-95 transition-opacity"
              >
                Enable
              </button>
              <button
                type="button"
                aria-label="Dismiss keyboard control tip"
                onClick={dismissPageFocusPermissionHint}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* Top Overdue Tab Reminders Banner */}
      {firedReminders.length > 0 && (
        <div className="mx-2.5 mt-2 flex flex-col space-y-2">
          {firedReminders.map((reminder) => (
            <div
              key={reminder.id}
              className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 flex flex-col space-y-1.5 text-xs shadow-sm animate-in fade-in slide-in-from-top-1"
            >
              {/* Header: Status, Title, Actions */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center space-x-1.5 min-w-0 flex-1">
                  <Bell className="w-3.5 h-3.5 stroke-[2.5] text-rose-500 animate-pulse flex-shrink-0" />
                  <span className="font-semibold text-xs text-rose-600 dark:text-rose-400 whitespace-nowrap">
                    Reminder Due
                  </span>
                  <span
                    className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate"
                    title={reminder.title || reminder.url}
                  >
                    • {reminder.title || reminder.url}
                  </span>
                </div>

                <div className="flex items-center space-x-1 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => openAndDismissReminder(reminder)}
                    className="px-2.5 py-1 rounded-xl font-semibold bg-rose-500 hover:bg-rose-600 text-white transition-colors text-[11px] whitespace-nowrap shadow-sm active:scale-95"
                  >
                    Open Tab
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissReminder(reminder.id)}
                    className="px-2 py-1 rounded-xl font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 transition-colors text-[11px] whitespace-nowrap"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              {/* Multi-line Message with Hover Tooltip & Click-to-Alert */}
              {reminder.note && (
                <div
                  title={`Full Message:\n${reminder.note}\n\n(Click to open in browser alert window)`}
                  onClick={() => {
                    window.alert(`🔔 Reminder for "${reminder.title}":\n\n${reminder.note}\n\nURL: ${reminder.url}`);
                  }}
                  className="text-xs text-zinc-800 dark:text-zinc-200 bg-white/60 dark:bg-black/30 rounded-xl p-2 break-words select-text font-normal leading-relaxed cursor-pointer hover:bg-white/80 dark:hover:bg-black/40 transition-colors border border-rose-500/10 shadow-xs"
                >
                  {reminder.note}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Fixed Quick Access Links (Pinned Favorites Grid) */}
      {quickAccessBookmarks.length > 0 && (
        <div
          ref={quickAccessScrollRef}
          className="px-2.5 pt-2 pb-2 flex-shrink-0 border-b border-black/[0.06] dark:border-white/[0.06] max-h-[35vh] overflow-y-auto no-scrollbar"
        >
          <QuickAccessGrid
            bookmarks={quickAccessBookmarks}
            bindingsByBookmarkId={bindingsByBookmarkId}
            tabsByTabId={tabsByTabId}
            activeTabId={activeTabId}
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            densityMode={quickAccessDensity}
            onTileClick={handleQuickAccessClick}
            onTileDoubleClick={handleFaviconDoubleClick}
            onOpenContextMenu={handleOpenContextMenu}
            onCloseTab={handleCloseTab}
            onToggleMuteTab={toggleMuteTab}
            onMoveToWorkspace={handleMoveBookmarkToWorkspace}
            onMoveToSpace={moveNodeToSpace}
            onReplaceUrl={handleReplaceBookmarkUrl}
            onEditUrl={handleEditBookmarkUrl}
            onRenameBookmark={renameBookmarkOrFolder}
            onRemoveBookmark={handleDeleteBookmark}
            onReorderQuickAccess={handleReorderQuickAccess}
            onDropItemToQuickAccess={handleDropItemToQuickAccess}
            onReloadTab={reloadTab}
            onDuplicateTab={handleDuplicateTab}
            onOpenInNewTab={handleOpenBookmarkInNewTab}
            getReminderForBookmark={getReminderForBookmark}
            onOpenReminderPopover={handleOpenReminderPopover}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div
        ref={mainScrollRef}
        onClick={handleContainerClick}
        onDoubleClick={handleContainerDoubleClick}
        onDragOverCapture={(e) => {
          const el = mainScrollRef.current;
          if (!el || el.scrollHeight <= el.clientHeight) return;
          const rect = el.getBoundingClientRect();
          if (rect.height <= 0) return;
          const edgeThreshold = 36;
          const distTop = e.clientY - rect.top;
          const distBottom = rect.bottom - e.clientY;
          if (distTop >= 0 && distTop < edgeThreshold) {
            const speed = Math.ceil(((edgeThreshold - distTop) / edgeThreshold) * 10);
            el.scrollTop = Math.max(0, el.scrollTop - speed);
          } else if (distBottom >= 0 && distBottom < edgeThreshold) {
            const speed = Math.ceil(((edgeThreshold - distBottom) / edgeThreshold) * 10);
            el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + speed);
          }
        }}
        className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 pt-3 pb-7 space-y-4"
      >
        {/* Section 2: Active Space / Home Vertical Tabs Tree (Permanent Bookmarks & Folders) */}
        <div className="flex flex-col space-y-1.5 rounded-xl">
          {/* Prominent Space / Home Title Header (also acts as root-level drop target) */}
          <div
            data-testid="workspace-header-dropzone"
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              if (!isWorkspaceHeaderDragOver) setIsWorkspaceHeaderDragOver(true);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              setIsWorkspaceHeaderDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsWorkspaceHeaderDragOver(false);
              endDragSession();
              if (!activeFolderIds.workspaceId) return;
              const data = parseDragPayload(e);
              if (data) {
                void handleDropItemToFolder(
                  data as { type: string; [key: string]: unknown },
                  activeFolderIds.workspaceId
                );
              }
            }}
            className={`flex items-center justify-between px-2 pt-1.5 pb-1 rounded-lg transition-colors ${
              isWorkspaceHeaderDragOver ? 'theme-drag-over-inside' : ''
            }`}
          >
            <div className="flex items-center space-x-1 min-w-0">
              <button
                type="button"
                onClick={() => toggleSectionCollapse('workspace')}
                title={
                  isActiveSpaceCollapsed
                    ? `Expand ${spaceDisplayTitle}`
                    : `Collapse ${spaceDisplayTitle}`
                }
                aria-label={
                  isActiveSpaceCollapsed
                    ? `Expand ${spaceDisplayTitle}`
                    : `Collapse ${spaceDisplayTitle}`
                }
                aria-expanded={!isActiveSpaceCollapsed}
                className="flex items-center p-1 -ml-1 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors flex-shrink-0"
              >
                <ChevronDown
                  className={`w-3 h-3 transition-transform duration-150 ${
                    isActiveSpaceCollapsed ? '-rotate-90' : 'rotate-0'
                  }`}
                />
              </button>

              {isRenamingWorkspace ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    finishWorkspaceRename(false);
                  }}
                  className="flex items-center space-x-1 min-w-0"
                >
                  <input
                    type="text"
                    value={workspaceRenameTitle}
                    onChange={(e) => setWorkspaceRenameTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.stopPropagation();
                        finishWorkspaceRename(true);
                      }
                    }}
                    onBlur={() => {
                      finishWorkspaceRename(false);
                    }}
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    className="bg-zinc-200 dark:bg-zinc-800 border border-cyan-500 rounded px-2 py-0.5 text-sm font-semibold text-zinc-900 dark:text-white focus:outline-none"
                  />
                </form>
              ) : (
                <span
                  title="Double-click to rename space"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (editingTarget) {
                      commitCurrentEdit(editingTarget);
                      setEditingTarget(null);
                    }
                    if (workspaceNode) {
                      workspaceRenameCommittedRef.current = false;
                      setWorkspaceRenameTitle(spaceDisplayTitle);
                      setIsRenamingWorkspace(true);
                    }
                  }}
                  className="text-[15.5px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100 select-none cursor-default truncate"
                >
                  {spaceDisplayTitle}
                </span>
              )}
            </div>

            {/* Folder creation action */}
            <div className="flex items-center flex-shrink-0">
              <button
                type="button"
                title={`Create New Folder in ${spaceDisplayTitle}`}
                aria-label="New folder"
                onClick={() => {
                  if (isActiveSpaceCollapsed) {
                    toggleSectionCollapse('workspace');
                  }
                  setIsCreatingRootFolder(true);
                }}
                className="p-1 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Render Vertical Tree in Grouped Card (5a) */}
          {!isActiveSpaceCollapsed && (
            <>
              <div
                ref={workspaceListRef}
                data-testid="workspace-list-card"
                className={`flex flex-col rounded-2xl border border-black/10 dark:border-white/10 bg-white/70 dark:bg-zinc-900/60 backdrop-blur-sm overflow-hidden p-1 gap-0.5 shadow-xs animate-in fade-in duration-100 transition-shadow ${
                  isEmptyWorkspaceDragOver ? 'theme-drag-over-inside' : ''
                }`}
              >
            {/* Inline New Folder Input Row */}
            {isCreatingRootFolder && (
              <form
                onSubmit={handleConfirmCreateRootFolder}
                className="flex items-center h-[34px] px-2.5 rounded-xl space-x-1.5 bg-black/[0.03] dark:bg-white/[0.04] animate-in fade-in slide-in-from-top-1 duration-100"
              >
                <Folder className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 flex-shrink-0" />
                <input
                  type="text"
                  value={rootFolderTitle}
                  onChange={(e) => setRootFolderTitle(e.target.value)}
                  placeholder="New folder name..."
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsCreatingRootFolder(false);
                      setRootFolderTitle('');
                    }
                  }}
                  autoFocus
                  className="flex-1 bg-white dark:bg-zinc-800 border border-black/10 dark:border-white/10 rounded px-2 py-0.5 text-xs text-zinc-900 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="submit"
                  title="Create Folder"
                  className="p-1 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                >
                  <Check className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Cancel"
                  onClick={() => {
                    setIsCreatingRootFolder(false);
                    setRootFolderTitle('');
                  }}
                  className="p-1 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              </form>
            )}

            {loading && workspaceBookmarks.length === 0 ? (
              <div className="flex items-center justify-center py-6 space-x-2 text-zinc-400 dark:text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin text-cyan-500 dark:text-cyan-400" />
                <span className="text-xs">Loading tabs...</span>
              </div>
            ) : workspaceBookmarks.length === 0 && !isCreatingRootFolder ? (
              <div
                data-testid="workspace-empty-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  if (!isEmptyWorkspaceDragOver) setIsEmptyWorkspaceDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                  setIsEmptyWorkspaceDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsEmptyWorkspaceDragOver(false);
                  endDragSession();
                  if (!activeFolderIds.workspaceId) return;
                  const data = parseDragPayload(e);
                  if (data) {
                    void handleDropItemToFolder(
                      data as { type: string; [key: string]: unknown },
                      activeFolderIds.workspaceId
                    );
                  }
                }}
                className="px-3 py-6 text-center text-zinc-500"
              >
                <p className="text-xs">
                  {`No tabs or folders in ${spaceDisplayTitle} yet.`}
                </p>
                <button
                  type="button"
                  onClick={() => setIsCreatingRootFolder(true)}
                  className="mt-2 inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-xs text-amber-600 dark:text-amber-300 font-medium transition-colors"
                >
                  <FolderPlus className="w-3 h-3" />
                  <span>+ Create a Folder</span>
                </button>
              </div>
            ) : (
              workspaceBookmarks.map((child) => {
                if (!child.url) {
                  return (
                    <FolderNode
                      key={child.id}
                      node={child}
                      depth={0}
                      collapsedFolderIds={collapsedFolderIds}
                      onToggleCollapse={toggleFolderCollapse}
                      bindingsByBookmarkId={bindingsByBookmarkId}
                      tabsByTabId={tabsByTabId}
                      discardedTabsByTabId={discardedTabsByTabId}
                      activeTabId={activeTabId}
                      spaces={spaces}
                      activeSpaceId={activeSpaceId}
                      onRowClick={handleRowClick}
                      onFaviconClick={handleFaviconClick}
                      onFaviconDoubleClick={handleFaviconDoubleClick}
                      onCloseTab={handleCloseTab}
                      onReloadTab={reloadTab}
                      onDuplicateTab={handleDuplicateTab}
                      onOpenInNewTab={handleOpenBookmarkInNewTab}
                      onDiscardTab={discardTab}
                      onToggleMuteTab={toggleMuteTab}
                      onMoveToSpace={moveNodeToSpace}
                      onReplaceUrl={handleReplaceBookmarkUrl}
                      onEditUrl={handleEditBookmarkUrl}
                      onCreateFolder={createFolder}
                      onBookmarkCurrentPage={handleBookmarkCurrentPage}
                      onRenameFolder={renameBookmarkOrFolder}
                      onRenameBookmark={renameBookmarkOrFolder}
                      onOpenContextMenu={handleOpenContextMenu}
                      onDeleteBookmark={handleDeleteBookmark}
                      onUnpinBookmark={handleUnpinBookmarkToTodayTabs}
                      onMoveToQuickAccess={handleMoveBookmarkToQuickAccess}
                      onDropItemToFolder={handleDropItemToFolder}
                      onMoveBookmarkToIndex={handleMoveBookmarkToIndex}
                      getReminderForBookmark={getReminderForBookmark}
                      onOpenReminderPopover={handleOpenReminderPopover}
                      densityMode={tabsDensity}
                      editingTarget={
                        editingTarget &&
                        (editingTarget.type === 'bookmark' || editingTarget.type === 'folder') &&
                        subtreeContainsNodeId(child, String(editingTarget.id))
                          ? editingTarget
                          : null
                      }
                      onStartRename={handleStartRename}
                      onChangeEditTitle={handleChangeEditTitle}
                      onSaveRename={handleSaveRename}
                      onCancelRename={handleCancelRename}
                      onCreateGoogleDoc={handleCreateGoogleDoc}
                      selectedBookmarkIds={selectedBookmarkIds}
                      onSelectBookmark={handleSelectBookmark}
                      onDeleteMultipleBookmarks={handleDeleteMultipleBookmarks}
                      onMoveMultipleBookmarksToSpace={handleMoveMultipleBookmarksToSpace}
                      treeRoots={workspaceTreeRoots}
                      highlightsByBookmarkId={highlightsByBookmarkId}
                    />
                  );
                }

                const binding = bindingsByBookmarkId[child.id];
                const boundTab = binding ? tabsByTabId[binding.tabId] : undefined;
                const isActive = Boolean(binding && binding.tabId === activeTabId);
                const isDiscarded = Boolean(binding && discardedTabsByTabId[binding.tabId]);
                const isEditing = Boolean(editingTarget && editingTarget.type === 'bookmark' && editingTarget.id === child.id);

                return (
                  <BookmarkRow
                    key={child.id}
                    bookmark={child}
                    depth={0}
                    binding={binding}
                    boundTab={boundTab}
                    isActive={isActive}
                    isDiscarded={isDiscarded}
                    spaces={spaces}
                    activeSpaceId={activeSpaceId}
                    onRowClick={handleRowClick}
                    onFaviconClick={handleFaviconClick}
                    onFaviconDoubleClick={handleFaviconDoubleClick}
                    onCloseTab={handleCloseTab}
                    onReloadTab={reloadTab}
                    onDuplicateTab={handleDuplicateTab}
                    onOpenInNewTab={handleOpenBookmarkInNewTab}
                    onDiscardTab={discardTab}
                    onToggleMuteTab={toggleMuteTab}
                    onMoveToSpace={moveNodeToSpace}
                    onReplaceUrl={handleReplaceBookmarkUrl}
                    onEditUrl={handleEditBookmarkUrl}
                    onRenameBookmark={renameBookmarkOrFolder}
                    onOpenContextMenu={handleOpenContextMenu}
                    onDeleteBookmark={handleDeleteBookmark}
                    onUnpinBookmark={handleUnpinBookmarkToTodayTabs}
                    onMoveToQuickAccess={handleMoveBookmarkToQuickAccess}
                    onMoveBookmarkToIndex={handleMoveBookmarkToIndex}
                    onDropItemToFolder={handleDropItemToFolder}
                    reminder={getReminderForBookmark(child.id)}
                    onOpenReminderPopover={handleOpenReminderPopover}
                    densityMode={tabsDensity}
                    isEditing={isEditing}
                    editTitle={isEditing && editingTarget ? editingTarget.title : (child.title || '')}
                    onStartRename={rootBookmarkStartRenameById[child.id]}
                    onChangeEditTitle={handleChangeEditTitle}
                    onSaveRename={handleSaveRename}
                    onCancelRename={handleCancelRename}
                    isSelected={Boolean(selectedBookmarkIds.has(child.id))}
                    selectedBookmarkIds={selectedBookmarkIds}
                    onSelectBookmark={handleSelectBookmark}
                    onDeleteMultipleBookmarks={handleDeleteMultipleBookmarks}
                    onMoveMultipleBookmarksToSpace={handleMoveMultipleBookmarksToSpace}
                    treeRoots={workspaceTreeRoots}
                    highlightQuote={highlightsByBookmarkId[child.id]?.quote}
                  />
                );
              })
            )}
          </div>

          {/* Root Tail Drop Zone: lets users drop tabs/folders at the very end of Active Space outside any trailing collapsed or expanded folder */}
          {workspaceBookmarks.length > 0 && (
            <div
              data-testid="workspace-tail-dropzone"
              onDragOver={(e) => {
                const lastRootItem = workspaceBookmarks[workspaceBookmarks.length - 1];
                if (
                  activeDrag &&
                  activeDrag.type !== 'openTab' &&
                  (!activeDrag.ids || activeDrag.ids.length <= 1) &&
                  activeDrag.parentId === activeFolderIds.workspaceId &&
                  lastRootItem?.id === activeDrag.id
                ) {
                  if (isWorkspaceTailDragOver) setIsWorkspaceTailDragOver(false);
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                if (!isWorkspaceTailDragOver) setIsWorkspaceTailDragOver(true);
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                setIsWorkspaceTailDragOver(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsWorkspaceTailDragOver(false);
                endDragSession();
                if (!activeFolderIds.workspaceId) return;
                const data = parseDragPayload(e);
                if (data) {
                  void handleDropItemToFolder(
                    data as { type: string; [key: string]: unknown },
                    activeFolderIds.workspaceId
                  );
                }
              }}
              style={{ '--drop-indent': '12px' } as React.CSSProperties}
              className={`relative h-4 -mt-1 -mb-3 z-20 rounded-b-xl ${
                isWorkspaceTailDragOver ? 'theme-drag-over-top' : ''
              }`}
            />
          )}
            </>
          )}
        </div>

        {/* Section 3: Today's Tabs / Open Tabs (Ephemeral Unpinned Tabs) */}
        <OpenTabsSection
          unpinnedTabs={visibleUnpinnedTabs}
          hasOpenActiveSpaceTabs={hasOpenActiveSpaceTabs}
          activeTabId={activeTabId}
          suppressActiveTabAutoScroll={suppressActiveTabAutoScroll}
          activeSpaceId={activeSpaceId}
          isInitialTabsLoaded={isInitialTabsLoaded}
          spaces={spaces}
          isCollapsed={collapsedSections.todayTabs}
          densityMode={tabsDensity}
          onToggleCollapse={handleToggleTodayTabsCollapse}
          onFocusTab={focusTab}
          onCloseTab={handleCloseTab}
          onCloseAll={handleCloseAllVisibleUnpinnedTabs}
          onCloseAllWindowTabs={closeAllWindowTabs}
          onNewTab={handleCreateNewTabInActiveSpace}
          onCreateNewTabWithUrl={handleOpenBookmarkInNewTab}
          onPinToQuickAccess={handlePinTabToQuickAccess}
          onPinToWorkspace={handlePinTabToWorkspace}
          onPinToSpace={handlePinTabToSpace}
          onMoveTabToSpace={setTabSpace}
          onMoveMultipleTabsToSpace={moveTabsToSpace}
          onDuplicateTab={handleDuplicateTab}
          onReloadTab={reloadTab}
          onDiscardTab={discardTab}
          onToggleMuteTab={toggleMuteTab}
          onRenameTab={renameOpenTab}
          onEditTabUrl={handleEditOpenTabUrl}
          onOpenContextMenu={handleOpenContextMenu}
          onMoveOpenTab={moveOpenTab}
          onMoveOpenTabs={moveOpenTabs}
          getReminderForTab={getReminderForTab}
          onOpenReminderPopover={handleOpenReminderPopover}
          editingTabId={editingTarget?.type === 'openTab' ? Number(editingTarget.id) : null}
          editingTitle={editingTarget?.type === 'openTab' ? editingTarget.title : ''}
          onStartRename={handleStartOpenTabRename}
          onChangeEditTitle={handleChangeEditTitle}
          onSaveRename={handleSaveRename}
          onCancelRename={handleCancelRename}
          selectedTabIds={selectedTabIds}
          onSelectTab={handleSelectTab}
          onCloseMultipleTabs={handleCloseMultipleTabs}
          onPinMultipleTabsToWorkspace={handlePinMultipleTabsToWorkspace}
          onPinMultipleTabsToSpace={handlePinMultipleTabsToSpace}
          onDiscardMultipleTabs={handleDiscardMultipleTabs}
          revealRequest={revealRequest}
        />
      </div>

      {/* Floating Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={handleCloseContextMenu}
        />
      )}

      {/* Slide-Up Scratchpad Drawer */}
      <ScratchpadPanel
        isOpen={isScratchpadOpen}
        onClose={handleCloseScratchpadDrawer}
        onHasTextChange={setHasScratchpadText}
      />

      {/* Bottom Multiple Spaces Switcher Dock / Footer Bar */}
      <SpacesSwitcher
        spaces={spaces}
        activeSpaceId={activeSpaceId}
        onSelectSpace={handleSelectSpace}
        onCreateSpace={createSpace}
        onRenameSpace={renameSpace}
        onDeleteSpace={deleteSpace}
        onDropItemToSpace={handleDropItemToSpace}
        onOpenContextMenu={handleOpenContextMenu}
        isScratchpadOpen={isScratchpadOpen}
        onToggleScratchpad={handleToggleBottomScratchpad}
        hasScratchpadText={hasScratchpadText}
        onOpenSettings={handleOpenSettings}
        showMemorySaverBar={showMemorySaverBar}
        discardedTabsCount={discardedTabsCount}
      />

      {/* Settings & Appearance Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={handleCloseSettings}
        theme={theme}
        colorTheme={colorTheme}
        quickAccessDensity={quickAccessDensity}
        tabsDensity={tabsDensity}
        showMemorySaverBar={showMemorySaverBar}
        edgeTriggerEnabled={edgeTriggerEnabled && hasEdgeHostPermission}
        edgeTriggerMode={edgeTriggerMode}
        tabPageFocusEnabled={tabPageFocusEnabled && hasEdgeHostPermission}
        highlightPillEnabled={highlightPillEnabled && hasEdgeHostPermission}
        highlightPillActions={highlightPillActions}
        allFolders={allFolders}
        activeFolderIds={activeFolderIds}
        autoArchiveInterval={autoArchiveInterval}
        onToggleTheme={toggleTheme}
        onSelectThemeMode={handleSelectThemeMode}
        onSelectColorTheme={handleSelectColorTheme}
        onToggleQuickAccessDensity={handleToggleQuickAccessDensity}
        onToggleTabsDensity={handleToggleTabsDensity}
        onToggleMemorySaverBar={handleToggleMemorySaverBar}
        onToggleEdgeTrigger={handleToggleEdgeTrigger}
        onChangeEdgeTriggerMode={handleChangeEdgeTriggerMode}
        onToggleTabPageFocus={handleToggleTabPageFocus}
        onToggleHighlightPill={handleToggleHighlightPill}
        onChangeHighlightPillActions={handleChangeHighlightPillActions}
        onSelectQuickAccessFolder={setQuickAccessFolderId}
        onSelectWorkspaceFolder={setWorkspaceFolderId}
        onResetFolders={resetToDefaultFolders}
        onSetAutoArchiveInterval={setAutoArchiveInterval}
        onDiscardAllBackgroundTabs={discardAllBackgroundTabs}
      />

      {/* First-Time Edge Trigger Opt-In Confirmation Modal */}
      {showEdgeTriggerPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            style={{
              backgroundColor: 'var(--theme-header-bg)',
              borderColor: 'var(--theme-border-subtle)'
            }}
            className="w-full max-w-xs rounded-2xl border shadow-2xl p-4 flex flex-col space-y-3 text-zinc-800 dark:text-zinc-200 text-xs animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-cyan-500/10 dark:bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
                  <PanelLeftClose className="w-4 h-4" />
                </div>
                <span className="font-bold text-sm text-zinc-900 dark:text-white">
                  Hide to Screen Edge?
                </span>
              </div>
              <button
                type="button"
                aria-label="Cancel"
                onClick={() => setShowEdgeTriggerPrompt(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-[11.5px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Arctic can show a slim vertical stripe with your <strong>Quick Access &amp; Space tabs</strong> on the screen edge <strong>only while hidden</strong> so you can switch tabs, browse folders, or reopen your sidebar in one click.
            </p>

            {activeTabUrl &&
              ((!/^https?:\/\//i.test(activeTabUrl) &&
                !activeTabUrl.startsWith('chrome://newtab') &&
                !activeTabUrl.includes('/command.html') &&
                !activeTabUrl.includes('/newtab.html')) ||
                activeTabUrl.startsWith('https://chromewebstore.google.com') ||
                activeTabUrl.startsWith('https://chrome.google.com/webstore')) && (
                <p className="text-[10.5px] px-2.5 py-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 leading-snug">
                  Note: Chrome blocks overlays on internal <code>chrome://</code> pages. The handle will appear on any regular webpage or New Tab.
                </p>
              )}

            <div className="flex flex-col space-y-1.5 pt-1">
              <button
                type="button"
                onClick={handleEnableEdgeTriggerAndHide}
                className="w-full py-2 px-3 rounded-xl font-semibold text-xs text-white theme-accent-bg hover:opacity-95 active:scale-[0.98] transition-all shadow-sm"
              >
                Enable Edge Trigger &amp; Hide
              </button>
              <button
                type="button"
                onClick={handleHideWithoutEdgeTrigger}
                className="w-full py-1.5 px-3 rounded-xl font-medium text-[11.5px] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                Just Close Sidebar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Active Reminder Popover */}
      {activeReminderTarget && (
        <ReminderPopover
          target={activeReminderTarget.target}
          activeReminder={
            activeReminderTarget.target.type === 'bookmark' && activeReminderTarget.target.bookmarkId
              ? getReminderForBookmark(activeReminderTarget.target.bookmarkId)
              : activeReminderTarget.target.tabId !== undefined
              ? getReminderForTab(activeReminderTarget.target.tabId, activeReminderTarget.target.url)
              : undefined
          }
          anchorRect={activeReminderTarget.anchorRect}
          onSave={(params) => {
            createOrUpdateReminder({
              targetType: activeReminderTarget.target.type,
              bookmarkId: activeReminderTarget.target.bookmarkId,
              tabId: activeReminderTarget.target.tabId,
              url: activeReminderTarget.target.url,
              title: activeReminderTarget.target.title,
              note: params.note,
              triggerAt: params.triggerAt,
              reminderId: params.reminderId
            });
          }}
          onDelete={deleteReminder}
          onSnooze={snoozeReminder}
          onClose={() => setActiveReminderTarget(null)}
        />
      )}

      {/* Keyboard focus bridge for active Center-Screen URL Editor overlay */}
      {renderFocusProxy()}

      {/* Multi-line Sidebar URL Editor Modal (fallback on chrome:// or unpermitted tabs) */}
      <UrlEditorModal
        request={sidebarUrlEditorRequest}
        variant="sidebar"
        canPromoteToCenterScreen={canPromoteToCenterScreen}
        onPromoteToCenterScreen={promoteSidebarToCenterScreen}
        onSubmit={handleSidebarUrlEditorSubmit}
        onCancel={handleSidebarUrlEditorCancel}
      />
    </div>
  );
};
