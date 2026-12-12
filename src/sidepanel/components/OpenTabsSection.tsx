import React, { useState, useEffect, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Trash2,
  ChevronDown,
  X,
  Plus,
  FileText,
  Table,
  Presentation,
  BookOpen,
  Code
} from 'lucide-react';
import { OpenTabRow } from './OpenTabRow';
import { scrollElementIntoContainerView } from '../utils/scrollIntoView';
import { useFlipAnimation } from '../hooks/useFlipAnimation';
import type { SpaceItem, TabReminder } from '../../types';
import { spawnFloatingMenuExitGhost, type ContextMenuItem } from './ContextMenu';

interface DropdownPlacement {
  top: number;
  right: number;
  origin: string;
  placementY: 'above' | 'below';
}

function computeDropdownPlacement(
  triggerEl: HTMLElement | null,
  menuHeight: number
): DropdownPlacement {
  if (!triggerEl || typeof window === 'undefined') {
    return { top: 0, right: 8, origin: 'top right', placementY: 'below' };
  }
  const triggerRect = triggerEl.getBoundingClientRect();
  const winW = window.innerWidth > 0 ? window.innerWidth : 320;
  const winH = window.innerHeight > 0 ? window.innerHeight : 600;
  // Leave at least 52px margin from the bottom so it never overlaps the bottom Spaces dock
  const bottomSafeBoundary = winH - 52;

  let top = triggerRect.bottom + 6;
  let placementY: 'above' | 'below' = 'below';
  if (top + menuHeight > bottomSafeBoundary && triggerRect.top - menuHeight - 6 > 8) {
    top = triggerRect.top - menuHeight - 6;
    placementY = 'above';
  } else if (top + menuHeight > winH - 12) {
    top = Math.max(8, winH - menuHeight - 12);
    if (top < triggerRect.top) {
      placementY = 'above';
    }
  }

  const right = Math.max(8, winW - triggerRect.right);
  return {
    top,
    right,
    origin: placementY === 'above' ? 'bottom right' : 'top right',
    placementY
  };
}

function removeStaleFloatingExitGhosts(): void {
  if (typeof document === 'undefined') return;
  document
    .querySelectorAll('[data-floating-menu-exit="true"]')
    .forEach((n) => n.remove());
}

interface OpenTabsSectionProps {
  unpinnedTabs: chrome.tabs.Tab[];
  hasOpenActiveSpaceTabs?: boolean;
  activeTabId: number | null;
  suppressActiveTabAutoScroll?: boolean;
  activeSpaceId?: string;
  isInitialTabsLoaded?: boolean;
  spaces?: SpaceItem[];
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onFocusTab: (tabId: number) => void;
  onCloseTab: (tabId: number, e: React.MouseEvent) => void;
  onCloseAll: () => void;
  onCloseAllWindowTabs?: () => void;
  onNewTab?: () => void;
  onCreateNewTabWithUrl?: (url: string) => void;
  onPinToQuickAccess: (tab: chrome.tabs.Tab) => void;
  onPinToWorkspace: (tab: chrome.tabs.Tab) => void;
  onPinToSpace?: (tab: chrome.tabs.Tab, targetSpaceFolderId: string) => void;
  onMoveTabToSpace?: (tabId: number, targetSpaceId: string) => void;
  onDuplicateTab: (tabId: number) => void;
  onReloadTab: (tabId: number) => void;
  onDiscardTab?: (tabId: number) => void;
  onToggleMuteTab: (tab: chrome.tabs.Tab) => void;
  onRenameTab?: (tabId: number, title: string) => void;
  onEditTabUrl?: (tab: chrome.tabs.Tab) => void;
  onOpenContextMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  onMoveOpenTab?: (tabId: number, targetIndex: number) => void;
  onMoveOpenTabs?: (tabIds: number[], targetSlotIndex: number) => void;
  getReminderForTab?: (tabId: number, url?: string) => TabReminder | undefined;
  onOpenReminderPopover?: (target: { type: 'tab'; tabId: number; url: string; title: string }, anchorRect: DOMRect) => void;
  densityMode?: 'relaxed' | 'compact';
  selectedTabIds?: Set<number>;
  onSelectTab?: (tab: chrome.tabs.Tab, e: React.MouseEvent) => void;
  onCloseMultipleTabs?: (tabIds: number[]) => void;
  onPinMultipleTabsToWorkspace?: (tabs: chrome.tabs.Tab[]) => void;
  onPinMultipleTabsToSpace?: (tabs: chrome.tabs.Tab[], targetSpaceFolderId: string) => void;
  onMoveMultipleTabsToSpace?: (tabIds: number[], targetSpaceId: string) => void;
  onDiscardMultipleTabs?: (tabIds: number[]) => void;
  editingTabId?: number | null;
  editingTitle?: string;
  onStartRename?: (tab: chrome.tabs.Tab) => void;
  onChangeEditTitle?: (newTitle: string) => void;
  onSaveRename?: () => void;
  onCancelRename?: () => void;
  revealRequest?: { tabId?: number; nonce: number } | null;
}

export const OpenTabsSection: React.FC<OpenTabsSectionProps> = React.memo(({
  unpinnedTabs,
  hasOpenActiveSpaceTabs = false,
  activeTabId,
  suppressActiveTabAutoScroll = false,
  activeSpaceId,
  isInitialTabsLoaded = true,
  spaces = [],
  isCollapsed = false,
  onToggleCollapse,
  onFocusTab,
  onCloseTab,
  onCloseAll,
  onCloseAllWindowTabs,
  onNewTab,
  onCreateNewTabWithUrl,
  onPinToQuickAccess,
  onPinToWorkspace,
  onPinToSpace,
  onMoveTabToSpace,
  onDuplicateTab,
  onReloadTab,
  onDiscardTab,
  onToggleMuteTab,
  onRenameTab,
  onEditTabUrl,
  onOpenContextMenu,
  onMoveOpenTab,
  onMoveOpenTabs,
  getReminderForTab,
  onOpenReminderPopover,
  densityMode = 'compact',
  selectedTabIds,
  onSelectTab,
  onCloseMultipleTabs,
  onPinMultipleTabsToWorkspace,
  onPinMultipleTabsToSpace,
  onMoveMultipleTabsToSpace,
  onDiscardMultipleTabs,
  editingTabId: controlledEditingTabId,
  editingTitle: controlledEditingTitle,
  onStartRename: controlledOnStartRename,
  onChangeEditTitle: controlledOnChangeEditTitle,
  onSaveRename: controlledOnSaveRename,
  onCancelRename: controlledOnCancelRename,
  revealRequest = null
}) => {
  const [localEditingTabId, setLocalEditingTabId] = useState<number | null>(null);
  const [localEditingTitle, setLocalEditingTitle] = useState<string>('');
  const [isClearMenuOpen, setIsClearMenuOpen] = useState(false);
  const [isNewMenuOpen, setIsNewMenuOpen] = useState(false);
  const sectionRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const openTabsOrderSignature = React.useMemo(
    () => unpinnedTabs.map((t) => String(t.id ?? '')).join(','),
    [unpinnedTabs]
  );
  const flipResetKey = `${activeSpaceId ?? ''}:${densityMode}:${isCollapsed ? '1' : '0'}`;
  useFlipAnimation(listRef, openTabsOrderSignature, flipResetKey);
  const prevTabIdsRef = React.useRef<Set<number> | null>(null);
  const prevSpaceIdRef = React.useRef<string | undefined>(activeSpaceId);
  const prevActiveTabIdRef = React.useRef<number | null | undefined>(undefined);
  const pendingScrollTabIdRef = React.useRef<number | null>(null);
  const pendingFromRevealRef = React.useRef<boolean>(false);
  const lastHandledRevealNonceRef = React.useRef<number>(0);
  const justScrolledAddedTabIdRef = React.useRef<number | null>(null);
  const clearDropdownRef = React.useRef<HTMLDivElement>(null);
  const dropdownMenuRef = React.useRef<HTMLDivElement>(null);
  const [clearMenuCoords, setClearMenuCoords] = useState<DropdownPlacement>({
    top: 0,
    right: 8,
    origin: 'top right',
    placementY: 'below'
  });
  const newDropdownRef = React.useRef<HTMLDivElement>(null);
  const newDropdownMenuRef = React.useRef<HTMLDivElement>(null);
  const newMenuTriggerBtnRef = React.useRef<HTMLButtonElement>(null);
  const [newMenuCoords, setNewMenuCoords] = useState<DropdownPlacement>({
    top: 0,
    right: 8,
    origin: 'top right',
    placementY: 'below'
  });

  const unpinnedTabsRef = React.useRef<chrome.tabs.Tab[]>(unpinnedTabs);
  unpinnedTabsRef.current = unpinnedTabs;
  const selectedTabIdsRef = React.useRef<Set<number> | undefined>(selectedTabIds);
  selectedTabIdsRef.current = selectedTabIds;
  const localEditingTabIdRef = React.useRef<number | null>(localEditingTabId);
  localEditingTabIdRef.current = localEditingTabId;
  const localEditingTitleRef = React.useRef<string>(localEditingTitle);
  localEditingTitleRef.current = localEditingTitle;
  const onRenameTabRef = React.useRef(onRenameTab);
  onRenameTabRef.current = onRenameTab;
  const controlledOnStartRenameRef = React.useRef(controlledOnStartRename);
  controlledOnStartRenameRef.current = controlledOnStartRename;
  const controlledOnSaveRenameRef = React.useRef(controlledOnSaveRename);
  controlledOnSaveRenameRef.current = controlledOnSaveRename;
  const controlledOnCancelRenameRef = React.useRef(controlledOnCancelRename);
  controlledOnCancelRenameRef.current = controlledOnCancelRename;
  const controlledOnChangeEditTitleRef = React.useRef(controlledOnChangeEditTitle);
  controlledOnChangeEditTitleRef.current = controlledOnChangeEditTitle;

  const toggleClearMenu = useCallback(() => {
    setIsNewMenuOpen(false);
    setIsClearMenuOpen((prev) => {
      const nextOpen = !prev;
      if (nextOpen) {
        removeStaleFloatingExitGhosts();
        setClearMenuCoords(
          computeDropdownPlacement(clearDropdownRef.current, onCloseAllWindowTabs ? 76 : 42)
        );
      }
      return nextOpen;
    });
  }, [onCloseAllWindowTabs]);

  const toggleNewMenu = useCallback(() => {
    setIsClearMenuOpen(false);
    setIsNewMenuOpen((prev) => {
      const nextOpen = !prev;
      if (nextOpen) {
        removeStaleFloatingExitGhosts();
        setNewMenuCoords(computeDropdownPlacement(newDropdownRef.current, 212));
      }
      return nextOpen;
    });
  }, []);

  useLayoutEffect(() => {
    if (!isClearMenuOpen || !clearDropdownRef.current) return;
    const menuEl = dropdownMenuRef.current;
    const menuHeight = menuEl ? menuEl.offsetHeight || menuEl.getBoundingClientRect().height : 76;
    const next = computeDropdownPlacement(clearDropdownRef.current, menuHeight);
    setClearMenuCoords((prev) =>
      Math.abs(prev.top - next.top) > 0.5 ||
      Math.abs(prev.right - next.right) > 0.5 ||
      prev.placementY !== next.placementY
        ? next
        : prev
    );
    return () => {
      spawnFloatingMenuExitGhost(menuEl, 'floatingMenuExit');
    };
  }, [isClearMenuOpen]);

  useEffect(() => {
    if (!isClearMenuOpen) return;

    let leaveTimer: ReturnType<typeof setTimeout> | null = null;

    const handleClose = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      setIsClearMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        clearDropdownRef.current &&
        !clearDropdownRef.current.contains(target) &&
        dropdownMenuRef.current &&
        !dropdownMenuRef.current.contains(target)
      ) {
        handleClose();
      }
    };

    const handleScroll = (e: Event) => {
      if (dropdownMenuRef.current && e.target instanceof Node && dropdownMenuRef.current.contains(e.target)) {
        return;
      }
      handleClose();
    };

    const handleMouseLeaveDocument = () => {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = setTimeout(() => {
        handleClose();
      }, 80);
    };

    const handleMouseEnterDocument = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) handleClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleClose);
    window.addEventListener('resize', handleClose);
    window.addEventListener('scroll', handleScroll, true);
    document.addEventListener('mousedown', handleClickOutside, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.documentElement.addEventListener('mouseleave', handleMouseLeaveDocument);
    document.documentElement.addEventListener('mouseenter', handleMouseEnterDocument);

    if (chrome?.tabs?.onActivated) {
      chrome.tabs.onActivated.addListener(handleClose);
    }
    if (chrome?.windows?.onFocusChanged) {
      chrome.windows.onFocusChanged.addListener(handleClose);
    }
    if (chrome?.tabs?.onHighlighted) {
      chrome.tabs.onHighlighted.addListener(handleClose);
    }

    return () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleClose);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('mousedown', handleClickOutside, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.documentElement.removeEventListener('mouseleave', handleMouseLeaveDocument);
      document.documentElement.removeEventListener('mouseenter', handleMouseEnterDocument);

      if (chrome?.tabs?.onActivated) {
        chrome.tabs.onActivated.removeListener(handleClose);
      }
      if (chrome?.windows?.onFocusChanged) {
        chrome.windows.onFocusChanged.removeListener(handleClose);
      }
      if (chrome?.tabs?.onHighlighted) {
        chrome.tabs.onHighlighted.removeListener(handleClose);
      }
    };
  }, [isClearMenuOpen]);

  const hasClearableTabs = unpinnedTabs.length > 0 || hasOpenActiveSpaceTabs;

  useEffect(() => {
    if (!hasClearableTabs) {
      setIsClearMenuOpen(false);
    }
  }, [hasClearableTabs]);

  useLayoutEffect(() => {
    if (!isNewMenuOpen || !newDropdownRef.current) return;
    const menuEl = newDropdownMenuRef.current;
    const menuHeight = menuEl ? menuEl.offsetHeight || menuEl.getBoundingClientRect().height : 212;
    const next = computeDropdownPlacement(newDropdownRef.current, menuHeight);
    setNewMenuCoords((prev) =>
      Math.abs(prev.top - next.top) > 0.5 ||
      Math.abs(prev.right - next.right) > 0.5 ||
      prev.placementY !== next.placementY
        ? next
        : prev
    );
    return () => {
      spawnFloatingMenuExitGhost(menuEl, 'floatingMenuExit');
    };
  }, [isNewMenuOpen]);

  useEffect(() => {
    if (!isNewMenuOpen) return;

    let leaveTimer: ReturnType<typeof setTimeout> | null = null;

    const handleClose = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      setIsNewMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
        newMenuTriggerBtnRef.current?.focus({ preventScroll: true });
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const menuEl = newDropdownMenuRef.current;
        if (!menuEl) return;
        const buttons = Array.from(
          menuEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        );
        if (buttons.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const activeBtn =
          document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
        const currentIdx = activeBtn ? buttons.indexOf(activeBtn) : -1;
        let nextIdx = 0;
        if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = buttons.length - 1;
        } else if (e.key === 'ArrowDown') {
          nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % buttons.length;
        } else {
          nextIdx =
            currentIdx === -1
              ? buttons.length - 1
              : (currentIdx - 1 + buttons.length) % buttons.length;
        }
        buttons[nextIdx]?.focus({ preventScroll: true });
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        newDropdownRef.current &&
        !newDropdownRef.current.contains(target) &&
        newDropdownMenuRef.current &&
        !newDropdownMenuRef.current.contains(target)
      ) {
        handleClose();
      }
    };

    const handleScroll = (e: Event) => {
      if (
        newDropdownMenuRef.current &&
        e.target instanceof Node &&
        newDropdownMenuRef.current.contains(e.target)
      ) {
        return;
      }
      handleClose();
    };

    const handleMouseLeaveDocument = () => {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = setTimeout(() => {
        handleClose();
      }, 180);
    };

    const handleMouseEnterDocument = () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) handleClose();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', handleClose);
    window.addEventListener('resize', handleClose);
    window.addEventListener('scroll', handleScroll, true);
    document.addEventListener('mousedown', handleClickOutside, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.documentElement.addEventListener('mouseleave', handleMouseLeaveDocument);
    document.documentElement.addEventListener('mouseenter', handleMouseEnterDocument);

    if (chrome?.tabs?.onActivated) {
      chrome.tabs.onActivated.addListener(handleClose);
    }
    if (chrome?.windows?.onFocusChanged) {
      chrome.windows.onFocusChanged.addListener(handleClose);
    }
    if (chrome?.tabs?.onHighlighted) {
      chrome.tabs.onHighlighted.addListener(handleClose);
    }

    return () => {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = null;
      }
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleClose);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('mousedown', handleClickOutside, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.documentElement.addEventListener('mouseleave', handleMouseLeaveDocument);
      document.documentElement.addEventListener('mouseenter', handleMouseEnterDocument);

      if (chrome?.tabs?.onActivated) {
        chrome.tabs.onActivated.removeListener(handleClose);
      }
      if (chrome?.windows?.onFocusChanged) {
        chrome.windows.onFocusChanged.removeListener(handleClose);
      }
      if (chrome?.tabs?.onHighlighted) {
        chrome.tabs.onHighlighted.removeListener(handleClose);
      }
    };
  }, [isNewMenuOpen]);

  const handleOpenDocumentUrl = useCallback(
    (url: string) => {
      if (onCreateNewTabWithUrl) {
        onCreateNewTabWithUrl(url);
      } else {
        Promise.resolve(chrome?.tabs?.create?.({ url, active: true })).catch(() => {});
      }
      setIsNewMenuOpen(false);
    },
    [onCreateNewTabWithUrl]
  );

  const isControlled = typeof controlledOnStartRename === 'function';
  const canSectionRename = Boolean(onRenameTab || isControlled);
  const effectiveEditingTabId = isControlled ? controlledEditingTabId : localEditingTabId;
  const effectiveEditingTitle = isControlled && controlledEditingTitle !== undefined ? controlledEditingTitle : localEditingTitle;

  const commitEdit = useCallback((tabId: number, newTitle: string) => {
    const tab = unpinnedTabsRef.current.find((t) => t.id === tabId);
    const originalTitle = tab?.title || '';
    const trimmed = newTitle.trim();
    if (trimmed && trimmed !== originalTitle && onRenameTabRef.current) {
      onRenameTabRef.current(tabId, trimmed);
    }
  }, []);

  const localHandleStartRename = useCallback(
    (tab: chrome.tabs.Tab) => {
      if (typeof tab.id !== 'number') return;
      const currentEditingId = localEditingTabIdRef.current;
      if (currentEditingId !== null && currentEditingId !== tab.id) {
        commitEdit(currentEditingId, localEditingTitleRef.current);
      }
      localEditingTabIdRef.current = tab.id;
      localEditingTitleRef.current = tab.title || '';
      setLocalEditingTabId(tab.id);
      setLocalEditingTitle(tab.title || '');
    },
    [commitEdit]
  );

  const localHandleSaveRename = useCallback(
    (tabId: number) => {
      if (localEditingTabIdRef.current !== tabId) return;
      commitEdit(tabId, localEditingTitleRef.current);
      localEditingTabIdRef.current = null;
      localEditingTitleRef.current = '';
      setLocalEditingTabId(null);
      setLocalEditingTitle('');
    },
    [commitEdit]
  );

  const localHandleCancelRename = useCallback(() => {
    localEditingTabIdRef.current = null;
    localEditingTitleRef.current = '';
    setLocalEditingTabId(null);
    setLocalEditingTitle('');
  }, []);

  const handleStartRenameForTab = useCallback(
    (tab: chrome.tabs.Tab) => {
      if (controlledOnStartRenameRef.current) {
        controlledOnStartRenameRef.current(tab);
      } else {
        localHandleStartRename(tab);
      }
    },
    [localHandleStartRename]
  );

  const handleSaveRenameForTab = useCallback(
    (tabId: number) => {
      if (controlledOnSaveRenameRef.current) {
        controlledOnSaveRenameRef.current();
      } else {
        localHandleSaveRename(tabId);
      }
    },
    [localHandleSaveRename]
  );

  const handleCancelRenameStable = useCallback(() => {
    if (controlledOnCancelRenameRef.current) {
      controlledOnCancelRenameRef.current();
    } else {
      localHandleCancelRename();
    }
  }, [localHandleCancelRename]);

  const handleChangeEditTitleStable = useCallback((newTitle: string) => {
    if (controlledOnChangeEditTitleRef.current) {
      controlledOnChangeEditTitleRef.current(newTitle);
    } else {
      localEditingTitleRef.current = newTitle;
      setLocalEditingTitle(newTitle);
    }
  }, []);

  const getSelectedTabIds = useCallback(() => selectedTabIdsRef.current, []);

  const resolveSelectedTabs = useCallback((tabIds: number[]) => {
    const idSet = new Set(tabIds);
    return unpinnedTabsRef.current.filter((t) => typeof t.id === 'number' && idSet.has(t.id));
  }, []);

  // Cleanup if edited tab is closed or removed
  useEffect(() => {
    if (localEditingTabId !== null && !unpinnedTabs.some((t) => t.id === localEditingTabId)) {
      localEditingTabIdRef.current = null;
      localEditingTitleRef.current = '';
      setLocalEditingTabId(null);
      setLocalEditingTitle('');
    }
  }, [localEditingTabId, unpinnedTabs]);

  // Automatically scroll down so the latest tab is in view when a new tab is opened
  useEffect(() => {
    if (!isInitialTabsLoaded) return;

    const currentIds = unpinnedTabs
      .map((t) => t.id)
      .filter((id): id is number => typeof id === 'number');

    if (prevTabIdsRef.current === null || prevSpaceIdRef.current !== activeSpaceId) {
      prevTabIdsRef.current = new Set(currentIds);
      prevSpaceIdRef.current = activeSpaceId;
      return;
    }

    const prevIds = prevTabIdsRef.current;
    const addedIds = currentIds.filter((id) => !prevIds.has(id));
    prevTabIdsRef.current = new Set(currentIds);

    if (addedIds.length > 0 && !isCollapsed) {
      const latestTabId = addedIds[addedIds.length - 1];
      const isAppendedAtBottom = currentIds[currentIds.length - 1] === latestTabId;
      const sectionEl = sectionRef.current;
      if (sectionEl) {
        if (isAppendedAtBottom) {
          justScrolledAddedTabIdRef.current = latestTabId;
          const rowEl = sectionEl.querySelector(
            `[data-tab-id="${latestTabId}"]`
          ) as HTMLElement | null;
          if (rowEl && typeof rowEl.scrollIntoView === 'function') {
            rowEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
          const scrollContainer = sectionEl.closest('.overflow-y-auto') as HTMLElement | null;
          if (scrollContainer) {
            if (typeof scrollContainer.scrollTo === 'function') {
              scrollContainer.scrollTo({
                top: scrollContainer.scrollHeight,
                behavior: 'smooth'
              });
            }
            scrollContainer.scrollTop = scrollContainer.scrollHeight;
          }
        } else if (latestTabId === activeTabId) {
          justScrolledAddedTabIdRef.current = latestTabId;
          const rowEl = sectionEl.querySelector(
            `[data-tab-id="${latestTabId}"]`
          ) as HTMLElement | null;
          if (rowEl) {
            scrollElementIntoContainerView(rowEl);
          }
        }
      }
    }
  }, [unpinnedTabs, activeSpaceId, activeTabId, isInitialTabsLoaded, isCollapsed]);

  // Automatically scroll an already-open Today's Tab into view when it becomes active
  // (e.g. switched via Command Bar, keyboard shortcut, or tab strip)
  useEffect(() => {
    if (!isInitialTabsLoaded) return;

    if (
      revealRequest &&
      revealRequest.nonce !== lastHandledRevealNonceRef.current
    ) {
      lastHandledRevealNonceRef.current = revealRequest.nonce;
      if (typeof revealRequest.tabId === 'number') {
        pendingScrollTabIdRef.current = revealRequest.tabId;
        pendingFromRevealRef.current = true;
      }
    }

    if (prevActiveTabIdRef.current === undefined) {
      // Seed initial active tab without scrolling away from top on sidebar open
      prevActiveTabIdRef.current = activeTabId;
    } else if (activeTabId !== prevActiveTabIdRef.current) {
      prevActiveTabIdRef.current = activeTabId;
      if (typeof activeTabId === 'number') {
        if (suppressActiveTabAutoScroll && !pendingFromRevealRef.current) {
          justScrolledAddedTabIdRef.current = null;
          pendingScrollTabIdRef.current = null;
          return;
        }
        if (justScrolledAddedTabIdRef.current === activeTabId) {
          justScrolledAddedTabIdRef.current = null;
          if (!pendingFromRevealRef.current) {
            pendingScrollTabIdRef.current = null;
            return;
          }
        } else {
          justScrolledAddedTabIdRef.current = null;
          pendingScrollTabIdRef.current = activeTabId;
          pendingFromRevealRef.current = Boolean(
            revealRequest && revealRequest.tabId === activeTabId
          );
        }
      } else {
        justScrolledAddedTabIdRef.current = null;
        pendingScrollTabIdRef.current = null;
        pendingFromRevealRef.current = false;
      }
    }

    const targetTabId = pendingScrollTabIdRef.current;
    if (typeof targetTabId !== 'number' || isCollapsed) return;
    if (!unpinnedTabs.some((t) => t.id === targetTabId)) {
      if (!pendingFromRevealRef.current) {
        pendingScrollTabIdRef.current = null;
      }
      return;
    }

    const sectionEl = sectionRef.current;
    if (!sectionEl) return;
    const rowEl = sectionEl.querySelector(
      `[data-tab-id="${targetTabId}"]`
    ) as HTMLElement | null;
    if (!rowEl) return;

    pendingScrollTabIdRef.current = null;
    pendingFromRevealRef.current = false;
    justScrolledAddedTabIdRef.current = null;
    scrollElementIntoContainerView(rowEl);
  }, [
    activeTabId,
    suppressActiveTabAutoScroll,
    unpinnedTabs,
    activeSpaceId,
    isInitialTabsLoaded,
    isCollapsed,
    revealRequest
  ]);

  return (
    <div
      ref={sectionRef}
      className="flex flex-col space-y-1 pt-2 pb-2 border-t border-black/[0.06] dark:border-white/[0.06]"
    >
      {/* Header Bar */}
      <div className="flex items-center justify-between px-1 pb-1">
        {onToggleCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            title={isCollapsed ? 'Expand open tabs' : 'Collapse open tabs'}
            aria-label={isCollapsed ? 'Expand open tabs' : 'Collapse open tabs'}
            aria-expanded={!isCollapsed}
            className="flex items-center p-1 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
          >
            <ChevronDown
              className={`w-3 h-3 transition-transform duration-150 ${
                isCollapsed ? '-rotate-90' : 'rotate-0'
              }`}
            />
          </button>
        ) : (
          <div />
        )}

        {/* Action Buttons: Clear with Chevron & New Tab */}
        <div className="flex items-center space-x-1">
          {hasClearableTabs && (
            <div
              ref={clearDropdownRef}
              className={`relative flex items-center rounded-md transition-colors ${
                isClearMenuOpen
                  ? 'bg-black/10 dark:bg-white/10'
                  : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <button
                type="button"
                title="Close unpinned tabs"
                aria-label="Close unpinned tabs"
                onClick={() => {
                  onCloseAll();
                  if (unpinnedTabs.length === 0 && onCloseAllWindowTabs) {
                    toggleClearMenu();
                  }
                }}
                onContextMenu={(e) => {
                  if (onCloseAllWindowTabs) {
                    e.preventDefault();
                    toggleClearMenu();
                  }
                }}
                className="p-1 pl-1.5 rounded-l text-zinc-400 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {onCloseAllWindowTabs && (
                <>
                  <span className="w-[1px] h-3 bg-black/10 dark:bg-white/10 my-auto" />
                  <button
                    type="button"
                    title="Clear options"
                    aria-label="Clear options"
                    aria-expanded={isClearMenuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleClearMenu();
                    }}
                    className="p-1 pr-1.5 rounded-r text-zinc-400 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                  >
                    <ChevronDown
                      className={`w-3 h-3 stroke-[2.2] transition-transform duration-200 ${
                        isClearMenuOpen ? 'rotate-180 text-zinc-800 dark:text-zinc-100' : ''
                      }`}
                    />
                  </button>
                </>
              )}

              {/* Clear Dropdown Menu rendered in portal so it is never clipped by the scroll container */}
              {isClearMenuOpen &&
                createPortal(
                  <div
                    ref={dropdownMenuRef}
                    data-placement-y={clearMenuCoords.placementY}
                    style={{
                      position: 'fixed',
                      top: `${clearMenuCoords.top}px`,
                      right: `${clearMenuCoords.right}px`,
                      transformOrigin: clearMenuCoords.origin,
                      zIndex: 99999
                    }}
                    className="arctic-clear-dropdown-menu w-44 rounded-xl border p-1 select-none text-xs text-zinc-800 dark:text-zinc-200"
                  >
                    <button
                      type="button"
                      disabled={unpinnedTabs.length === 0}
                      onClick={() => {
                        onCloseAll();
                        setIsClearMenuOpen(false);
                      }}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white disabled:opacity-45 disabled:pointer-events-none transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <Trash2 className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>Clear unpinned tabs</span>
                    </button>

                    {onCloseAllWindowTabs && (
                      <button
                        type="button"
                        title="Close all tabs in current window"
                        onClick={() => {
                          onCloseAllWindowTabs();
                          setIsClearMenuOpen(false);
                        }}
                        className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-rose-500/50"
                      >
                        <X className="w-3.5 h-3.5 text-rose-500 flex-shrink-0" />
                        <span>Clear all tabs</span>
                      </button>
                    )}
                  </div>,
                  document.body
                )}
            </div>
          )}

          {onNewTab && (
            <div
              ref={newDropdownRef}
              className={`relative flex items-center rounded-md transition-colors ${
                isNewMenuOpen
                  ? 'bg-black/10 dark:bg-white/10'
                  : 'hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <button
                type="button"
                title="New tab (Cmd+T)"
                aria-label="New tab"
                onClick={() => {
                  setIsNewMenuOpen(false);
                  onNewTab();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  toggleNewMenu();
                }}
                className="p-1 pl-1.5 rounded-l text-zinc-400 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              <span className="w-[1px] h-3 bg-black/10 dark:bg-white/10 my-auto" />

              <button
                ref={newMenuTriggerBtnRef}
                type="button"
                title="Create options"
                aria-label="Create options"
                aria-expanded={isNewMenuOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleNewMenu();
                }}
                className="p-1 pr-1.5 rounded-r text-zinc-400 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
              >
                <ChevronDown
                  className={`w-3 h-3 stroke-[2.2] transition-transform duration-200 ${
                    isNewMenuOpen ? 'rotate-180 text-zinc-800 dark:text-zinc-100' : ''
                  }`}
                />
              </button>

              {isNewMenuOpen &&
                createPortal(
                  <div
                    ref={newDropdownMenuRef}
                    data-placement-y={newMenuCoords.placementY}
                    style={{
                      position: 'fixed',
                      top: `${newMenuCoords.top}px`,
                      right: `${newMenuCoords.right}px`,
                      transformOrigin: newMenuCoords.origin,
                      zIndex: 99999
                    }}
                    className="arctic-new-tab-dropdown-menu w-44 rounded-xl border p-1 select-none text-xs text-zinc-800 dark:text-zinc-200"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setIsNewMenuOpen(false);
                        onNewTab();
                      }}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <Plus className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>New Tab</span>
                    </button>

                    <hr
                      aria-hidden="true"
                      className="my-1 border-0 border-t border-black/[0.08] dark:border-white/[0.08]"
                    />

                    <button
                      type="button"
                      onClick={() => handleOpenDocumentUrl('https://docs.new')}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <FileText className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>Google Doc</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenDocumentUrl('https://sheets.new')}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <Table className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>Google Sheet</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenDocumentUrl('https://slides.new')}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <Presentation className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>Google Slides</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenDocumentUrl('https://notion.new')}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <BookOpen className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>Notion Page</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenDocumentUrl('https://gist.new')}
                      className="w-full flex items-center space-x-2 px-2.5 py-1.5 rounded-lg text-left text-xs font-normal text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-zinc-900 dark:hover:text-white transition-colors duration-150 outline-none focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--theme-accent)]"
                    >
                      <Code className="w-3.5 h-3.5 opacity-80 flex-shrink-0" />
                      <span>GitHub Gist</span>
                    </button>
                  </div>,
                  document.body
                )}
            </div>
          )}
        </div>
      </div>

      {/* Unpinned Tabs List */}
      {!isCollapsed && (
        <div ref={listRef} className="flex flex-col -mx-1 animate-in fade-in duration-100">
          {unpinnedTabs.length === 0 ? (
            <div className="px-3 py-3 text-center text-zinc-500 rounded-lg border border-dashed border-black/5 dark:border-white/5 bg-black/[0.01] dark:bg-white/[0.01]">
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500">No unpinned tabs open.</p>
              <button
                type="button"
                onClick={onNewTab}
                className="mt-1 text-xs theme-accent-text hover:underline"
              >
                + Open a new tab
              </button>
            </div>
          ) : (
            unpinnedTabs.map((tab) => {
              const isActive = Boolean(tab.id && tab.id === activeTabId);
              const isEditing = typeof tab.id === 'number' && effectiveEditingTabId === tab.id;
              return (
                <OpenTabRow
                  key={tab.id}
                  tab={tab}
                  isActive={isActive}
                  spaces={spaces}
                  activeSpaceId={activeSpaceId}
                  onFocus={onFocusTab}
                  onClose={onCloseTab}
                  onPinToQuickAccess={onPinToQuickAccess}
                  onPinToWorkspace={onPinToWorkspace}
                  onPinToSpace={onPinToSpace}
                  onDuplicate={onDuplicateTab}
                  onReload={onReloadTab}
                  onDiscardTab={onDiscardTab}
                  onToggleMute={onToggleMuteTab}
                  onRenameTab={onRenameTab}
                  onEditUrl={onEditTabUrl}
                  onOpenContextMenu={onOpenContextMenu}
                  onMoveOpenTab={onMoveOpenTab}
                  onMoveOpenTabs={onMoveOpenTabs}
                  reminder={typeof tab.id === 'number' ? getReminderForTab?.(tab.id, tab.url) : undefined}
                  onOpenReminderPopover={onOpenReminderPopover}
                  densityMode={densityMode}
                  isSelected={typeof tab.id === 'number' && Boolean(selectedTabIds?.has(tab.id))}
                  getSelectedTabIds={getSelectedTabIds}
                  resolveSelectedTabs={resolveSelectedTabs}
                  onSelectTab={onSelectTab}
                  onCloseMultipleTabs={onCloseMultipleTabs}
                  onPinMultipleTabsToWorkspace={onPinMultipleTabsToWorkspace}
                  onPinMultipleTabsToSpace={onPinMultipleTabsToSpace}
                  onMoveTabToSpace={onMoveTabToSpace}
                  onMoveMultipleTabsToSpace={onMoveMultipleTabsToSpace}
                  onDiscardMultipleTabs={onDiscardMultipleTabs}
                  isEditing={isEditing}
                  editTitle={isEditing ? (effectiveEditingTitle || '') : (tab.title || '')}
                  onStartRenameTab={canSectionRename ? handleStartRenameForTab : undefined}
                  onChangeEditTitle={handleChangeEditTitleStable}
                  onSaveRenameTab={handleSaveRenameForTab}
                  onCancelRename={handleCancelRenameStable}
                />
              );
            })
          )}
        </div>
      )}
    </div>
  );
});
