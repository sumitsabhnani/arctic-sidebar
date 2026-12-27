import React, { useState, useRef, useEffect } from 'react';
import {
  Globe,
  RotateCcw,
  RotateCw,
  CopyPlus,
  X,
  Link2,
  Check,
  Trash2,
  Sparkles,
  Moon,
  RefreshCw,
  Edit2,
  PenLine,
  Volume2,
  VolumeX,
  ArrowRightLeft,
  Folder,
  Bell,
  PinOff,
  Quote
} from 'lucide-react';
import type { TabBinding, SpaceItem, TabReminder, TabWithFaviconMeta } from '../../types';
import { useResolvedFavicon } from '../utils/faviconCache';
import { isScratchpadUrl } from '../utils/url';
import { markKeyboardRowActivation } from '../utils/tabPageFocus';
import { parseHighlightBookmarkDisplay, stripTextFragmentFromUrl } from '../utils/highlight';
import {
  attachMultiDragPreview,
  endDragSession,
  getActiveDrag,
  getPreferredDropEffect,
  isFolderSelfOrDescendant,
  parseDragPayload,
  startDragSession,
  useIsDraggedBookmark,
  useIsRecentlyMoved,
  useResetOnDragEnd
} from '../utils/dnd';
import { buildMenuSections, type ContextMenuItem } from './ContextMenu';

function formatSubdomain(rawUrl?: string): string {
  if (!rawUrl) return '';
  const cleaned = stripTextFragmentFromUrl(rawUrl);
  try {
    const u = new URL(cleaned);
    const host = u.host.replace(/^www\./, '');
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${host}${path}`;
  } catch {
    return cleaned;
  }
}

interface BookmarkRowProps {
  bookmark: chrome.bookmarks.BookmarkTreeNode;
  depth?: number;
  binding?: TabBinding;
  boundTab?: chrome.tabs.Tab;
  isActive: boolean;
  isDiscarded?: boolean;
  spaces?: SpaceItem[];
  activeSpaceId?: string;
  densityMode?: 'relaxed' | 'compact';
  onRowClick: (bookmark: chrome.bookmarks.BookmarkTreeNode) => void;
  onFaviconClick: (bookmark: chrome.bookmarks.BookmarkTreeNode, e: React.MouseEvent) => void;
  onFaviconDoubleClick?: (bookmark: chrome.bookmarks.BookmarkTreeNode, e: React.MouseEvent) => void;
  onCloseTab: (tabId: number, e: React.MouseEvent) => void;
  onReloadTab?: (tabId: number) => void;
  onDuplicateTab?: (tabId: number) => void;
  onOpenInNewTab?: (url: string, options?: { active?: boolean }) => void;
  onDiscardTab?: (tabId: number) => void;
  onToggleMuteTab?: (tabOrId: chrome.tabs.Tab | number) => void;
  onMoveToSpace?: (nodeId: string, targetSpaceFolderId: string) => void;
  onRenameBookmark?: (id: string, title: string) => void;
  onReplaceUrl?: (bookmarkId: string) => void;
  onEditUrl?: (bookmark: chrome.bookmarks.BookmarkTreeNode) => void;
  onOpenContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  onDeleteBookmark?: (id: string) => void;
  onUnpinBookmark?: (bookmark: chrome.bookmarks.BookmarkTreeNode) => void;
  onMoveToQuickAccess?: (bookmark: chrome.bookmarks.BookmarkTreeNode) => void;
  onMoveBookmarkToIndex?: (draggedId: string, targetParentId: string, targetIndex?: number) => void;
  onDropItemToFolder?: (data: { type: string; [key: string]: unknown }, targetFolderId: string, targetIndex?: number) => void;
  reminder?: TabReminder;
  onOpenReminderPopover?: (target: { type: 'bookmark'; bookmarkId: string; url: string; title: string }, anchorRect: DOMRect) => void;
  isSelected?: boolean;
  selectedBookmarkIds?: Set<string>;
  onSelectBookmark?: (bookmark: chrome.bookmarks.BookmarkTreeNode, e: React.MouseEvent) => void;
  onDeleteMultipleBookmarks?: (ids: string[]) => void;
  onMoveMultipleBookmarksToSpace?: (ids: string[], targetSpaceFolderId: string) => void;
  treeRoots?: chrome.bookmarks.BookmarkTreeNode[];
  highlightQuote?: string;
  isEditing?: boolean;
  editTitle?: string;
  onStartRename?: (
    type: 'openTab' | 'bookmark' | 'folder',
    id: string | number,
    currentTitle: string
  ) => void;
  onChangeEditTitle?: (newTitle: string) => void;
  onSaveRename?: () => void;
  onCancelRename?: () => void;
}

export const BookmarkRow: React.FC<BookmarkRowProps> = React.memo(({
  bookmark,
  depth = 0,
  binding,
  boundTab,
  isActive,
  isDiscarded = false,
  spaces = [],
  activeSpaceId,
  onRowClick,
  onFaviconClick,
  onFaviconDoubleClick,
  onCloseTab,
  onReloadTab,
  onDuplicateTab,
  onOpenInNewTab,
  onDiscardTab,
  onToggleMuteTab,
  onMoveToSpace,
  onRenameBookmark,
  onReplaceUrl,
  onEditUrl,
  onOpenContextMenu,
  onDeleteBookmark,
  onUnpinBookmark,
  onMoveToQuickAccess,
  onMoveBookmarkToIndex,
  onDropItemToFolder,
  reminder,
  onOpenReminderPopover,
  densityMode = 'compact',
  isSelected = false,
  selectedBookmarkIds,
  onSelectBookmark,
  onDeleteMultipleBookmarks,
  onMoveMultipleBookmarksToSpace,
  treeRoots,
  highlightQuote,
  isEditing: controlledIsEditing,
  editTitle: controlledEditTitle,
  onStartRename,
  onChangeEditTitle,
  onSaveRename,
  onCancelRename
}) => {
  const [isHoveringFavicon, setIsHoveringFavicon] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dropPosition, setDropPosition] = useState<'top' | 'bottom' | null>(null);
  const lastDragOverYRef = useRef<number | null>(null);
  const isInActiveBookmarkDrag = useIsDraggedBookmark(bookmark.id);
  const isPartOfActiveDrag = isDragging || isInActiveBookmarkDrag;
  const isRecentlyMoved = useIsRecentlyMoved(bookmark.id);
  useResetOnDragEnd(isDragging || dropPosition !== null, () => {
    setIsDragging(false);
    setDropPosition(null);
    lastDragOverYRef.current = null;
  });
  const [localIsEditing, setLocalIsEditing] = useState(false);
  const [localEditTitle, setLocalEditTitle] = useState(bookmark.title || '');
  const renameHandledRef = useRef(false);
  const [isCopied, setIsCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const isControlled = typeof onStartRename === 'function';
  const effectiveIsEditing = isControlled ? Boolean(controlledIsEditing) : localIsEditing;
  const effectiveEditTitle = isControlled && typeof controlledEditTitle === 'string' ? controlledEditTitle : localEditTitle;

  useEffect(() => {
    if (effectiveIsEditing) {
      renameHandledRef.current = false;
    }
  }, [effectiveIsEditing]);

  const isNavAway = binding?.isNavigatedAway ?? false;
  const isRunning = Boolean(binding);
  const isAudible = Boolean(boundTab?.audible);
  const isMuted = Boolean(boundTab?.mutedInfo?.muted);
  const isBoundTabLoading = boundTab?.status === 'loading';
  const { displayTitle, quoteText, isHighlight } = parseHighlightBookmarkDisplay(
    bookmark.title || '',
    bookmark.url,
    highlightQuote
  );
  const titleText = isHighlight
    ? displayTitle
    : bookmark.title || bookmark.url || 'Untitled Tab';

  let tooltip = titleText;
  if (isHighlight && quoteText) {
    tooltip += `\n“${quoteText}”`;
  }
  if (isNavAway && binding) {
    tooltip += `\n↳ Current: ${binding.currentTitle || binding.currentUrl}\n(Click favicon to reset to saved URL)`;
  } else if (bookmark.url) {
    tooltip += `\n${stripTextFragmentFromUrl(bookmark.url)}`;
  }
  if (isDiscarded) {
    tooltip += '\n(Sleeping to save memory - click to wake)';
  }

  const { faviconSrc, handleFaviconError, handleFaviconLoad } = useResolvedFavicon({
    pageUrl: bookmark.url,
    tab: boundTab as TabWithFaviconMeta | undefined,
    size: 32
  });

  const handleContextMenu = (e: React.MouseEvent) => {
    if (!onOpenContextMenu) return;
    e.preventDefault();

    const anchorRect = e.currentTarget.getBoundingClientRect();
    const otherSpaces = spaces.filter((s) => s.id !== activeSpaceId && Boolean(s.folderId));
    const isMultiSelected = Boolean(selectedBookmarkIds && selectedBookmarkIds.has(bookmark.id) && selectedBookmarkIds.size > 1);

    if (isMultiSelected) {
      const selectedIds = Array.from(selectedBookmarkIds!);
      const multiItems = buildMenuSections([
        [
          ...(onMoveMultipleBookmarksToSpace && otherSpaces.length > 0
            ? [
                {
                  label: `Move ${selectedIds.length} Tabs to Space`,
                  icon: <ArrowRightLeft className="w-3.5 h-3.5" />,
                  submenu: otherSpaces.map((sp) => ({
                    label: sp.name,
                    icon: <Folder className="w-3.5 h-3.5" />,
                    action: () => onMoveMultipleBookmarksToSpace(selectedIds, sp.folderId)
                  }))
                }
              ]
            : [])
        ],
        [
          ...(onDeleteMultipleBookmarks
            ? [
                {
                  label: `Delete ${selectedIds.length} Selected Tabs`,
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  action: () => onDeleteMultipleBookmarks(selectedIds),
                  danger: true
                }
              ]
            : [])
        ]
      ]);
      onOpenContextMenu(e, multiItems);
      return;
    }

    const editItems: ContextMenuItem[] = [
      ...(onReplaceUrl && bookmark.url
        ? [
            {
              label: 'Replace with Current URL',
              icon: <RefreshCw className="w-3.5 h-3.5" />,
              action: () => onReplaceUrl(bookmark.id)
            }
          ]
        : []),
      ...(onRenameBookmark
        ? [
            {
              label: 'Rename Tab',
              icon: <Edit2 className="w-3.5 h-3.5" />,
              action: () => {
                if (onStartRename) {
                  onStartRename('bookmark', bookmark.id, bookmark.title || '');
                } else {
                  setLocalEditTitle(bookmark.title || '');
                  setLocalIsEditing(true);
                }
              }
            }
          ]
        : []),
      ...(onEditUrl && bookmark.url && !isScratchpadUrl(bookmark.url)
        ? [
            {
              label: 'Edit URL',
              icon: <PenLine className="w-3.5 h-3.5" />,
              action: () => onEditUrl(bookmark)
            }
          ]
        : [])
    ];

    const moveOtherSpacesSubmenu: ContextMenuItem[] =
      onMoveToSpace && otherSpaces.length > 0
        ? otherSpaces.map((sp) => ({
            label: `Move to ${sp.name}`,
            icon: <Folder className="w-3.5 h-3.5" />,
            action: () => onMoveToSpace(bookmark.id, sp.folderId)
          }))
        : [];

    const pinMoveItems: ContextMenuItem[] = onMoveToQuickAccess
      ? [
          {
            label: 'Move to Quick Access',
            icon: <Sparkles className="w-3.5 h-3.5" />,
            action: () => onMoveToQuickAccess(bookmark),
            submenu: moveOtherSpacesSubmenu.length > 0 ? moveOtherSpacesSubmenu : undefined,
            submenuToggleLabel: 'Move to another space'
          }
        ]
      : moveOtherSpacesSubmenu.length > 0
      ? [
          {
            label: 'Move to Space',
            icon: <ArrowRightLeft className="w-3.5 h-3.5" />,
            submenu: moveOtherSpacesSubmenu
          }
        ]
      : [];

    const items = buildMenuSections([
      [
        {
          label: 'Copy Link',
          icon: <Link2 className="w-3.5 h-3.5" />,
          disabled: !bookmark.url,
          action: () => {
            if (bookmark.url) {
              Promise.resolve(navigator.clipboard?.writeText(bookmark.url)).catch(() => {});
            }
          }
        },
        ...(isHighlight && quoteText
          ? [
              {
                label: 'Copy Highlight Quote',
                icon: <Quote className="w-3.5 h-3.5" />,
                action: () => {
                  Promise.resolve(navigator.clipboard?.writeText(quoteText)).catch(() => {});
                }
              }
            ]
          : []),
        {
          label: 'Duplicate Tab',
          icon: <CopyPlus className="w-3.5 h-3.5" />,
          action: () => {
            if (binding && typeof binding.tabId === 'number') {
              if (onDuplicateTab) {
                onDuplicateTab(binding.tabId);
              } else {
                Promise.resolve(chrome.tabs.duplicate(binding.tabId)).catch(() => {});
              }
            } else if (bookmark.url && !/^\s*javascript:/i.test(bookmark.url)) {
              if (onOpenInNewTab) {
                onOpenInNewTab(bookmark.url);
              } else {
                Promise.resolve(chrome.tabs.create({ url: bookmark.url, active: true })).catch(
                  () => {}
                );
              }
            }
          }
        }
      ],
      editItems,
      pinMoveItems,
      [
        ...(onOpenReminderPopover && bookmark.url
          ? [
              {
                label: reminder ? 'Edit Reminder' : 'Set Reminder',
                icon: <Bell className="w-3.5 h-3.5" />,
                action: () =>
                  onOpenReminderPopover(
                    {
                      type: 'bookmark',
                      bookmarkId: bookmark.id,
                      url: bookmark.url || '',
                      title: bookmark.title || ''
                    },
                    anchorRect
                  )
              }
            ]
          : []),
        ...(isRunning && binding && (isAudible || isMuted) && onToggleMuteTab
          ? [
              {
                label: isMuted ? 'Unmute Tab' : 'Mute Tab',
                icon: isMuted ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                ),
                action: () => onToggleMuteTab(binding.tabId)
              }
            ]
          : []),
        ...(!isActive && isRunning && binding && !isDiscarded && onDiscardTab
          ? [
              {
                label: 'Hibernate Tab',
                icon: <Moon className="w-3.5 h-3.5" />,
                action: () => onDiscardTab(binding.tabId)
              }
            ]
          : [])
      ],
      [
        ...(isRunning && binding
          ? [
              {
                label: 'Close Running Tab',
                icon: <X className="w-3.5 h-3.5" />,
                action: () => onCloseTab(binding.tabId, e)
              }
            ]
          : []),
        ...(onDeleteBookmark
          ? [
              {
                label: 'Delete Tab',
                icon: <Trash2 className="w-3.5 h-3.5" />,
                action: () => onDeleteBookmark(bookmark.id),
                danger: true
              }
            ]
          : [])
      ]
    ]);

    onOpenContextMenu(e, items);
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    setIsDragging(true);
    const hasCurrent = Boolean(selectedBookmarkIds && selectedBookmarkIds.has(bookmark.id));
    const isMulti = Boolean(
      selectedBookmarkIds &&
        ((hasCurrent && selectedBookmarkIds.size > 1) ||
          (!hasCurrent && (e.metaKey || e.ctrlKey) && selectedBookmarkIds.size >= 1))
    );
    const idsToDrag = isMulti
      ? Array.from(new Set([...Array.from(selectedBookmarkIds!), bookmark.id]))
      : [bookmark.id];
    const payload = {
      type: 'bookmark' as const,
      id: bookmark.id,
      ids: idsToDrag,
      title: bookmark.title,
      url: bookmark.url,
      parentId: bookmark.parentId,
      index: bookmark.index
    };
    e.dataTransfer.setData('application/json', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copyMove';
    startDragSession(payload);
    attachMultiDragPreview(e, idsToDrag.length, 'tab');
  };

  const handleDragEnd = () => {
    setIsDragging(false);
    setDropPosition(null);
    lastDragOverYRef.current = null;
    endDragSession();
  };

  const handleDragOver = (e: React.DragEvent) => {
    const activeDrag = getActiveDrag();
    if (
      activeDrag?.type === 'bookmark' &&
      (!activeDrag.ids || activeDrag.ids.length <= 1) &&
      activeDrag.id === bookmark.id
    ) {
      if (dropPosition !== null) setDropPosition(null);
      return;
    }
    if (
      activeDrag?.type === 'folder' &&
      (activeDrag.id === bookmark.parentId ||
        Boolean(
          treeRoots &&
            isFolderSelfOrDescendant(treeRoots, activeDrag.id, bookmark.parentId)
        ))
    ) {
      if (dropPosition !== null) setDropPosition(null);
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = getPreferredDropEffect(e, Boolean(activeDrag));
    if (lastDragOverYRef.current === e.clientY && dropPosition !== null) {
      return;
    }
    lastDragOverYRef.current = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    const isTop = e.clientY - rect.top < rect.height / 2;
    const nextPos = isTop ? 'top' : 'bottom';
    setDropPosition((prev) => (prev === nextPos ? prev : nextPos));
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) {
      return;
    }
    lastDragOverYRef.current = null;
    setDropPosition(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    lastDragOverYRef.current = null;
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = dropPosition || (e.clientY - rect.top < rect.height / 2 ? 'top' : 'bottom');
    setDropPosition(null);

    const data = parseDragPayload(e);
    endDragSession();

    if (!data) return;

    if (data.id === bookmark.id && (!Array.isArray(data.ids) || data.ids.length <= 1)) return;

    const targetParentId = bookmark.parentId;
    if (!targetParentId) return;

    if (
      data.type === 'folder' &&
      (String(data.id) === targetParentId ||
        Boolean(
          treeRoots &&
            isFolderSelfOrDescendant(treeRoots, String(data.id), targetParentId)
        ))
    ) {
      return;
    }

    let targetIndex = typeof bookmark.index === 'number' ? bookmark.index : 0;
    if (pos === 'bottom') {
      targetIndex += 1;
    }

    if (
      data.type === 'bookmark' ||
      data.type === 'folder' ||
      data.type === 'quickAccess'
    ) {
      if (onDropItemToFolder) {
        onDropItemToFolder(data as { type: string; [key: string]: unknown }, targetParentId, targetIndex);
      } else if (onMoveBookmarkToIndex && typeof data.id === 'string') {
        onMoveBookmarkToIndex(data.id, targetParentId, targetIndex);
      }
    } else if ((data.type === 'openTab' || data.type === 'externalLink') && onDropItemToFolder) {
      onDropItemToFolder(data as { type: string; [key: string]: unknown }, targetParentId, targetIndex);
    }
  };

  const handleCommitRename = () => {
    if (renameHandledRef.current) return;
    renameHandledRef.current = true;
    if (onSaveRename) {
      onSaveRename();
    } else {
      const trimmed = effectiveEditTitle.trim();
      if (trimmed && trimmed !== (bookmark.title || '').trim() && onRenameBookmark) {
        void onRenameBookmark(bookmark.id, trimmed);
      }
      setLocalIsEditing(false);
    }
  };

  const handleCancelRename = () => {
    if (renameHandledRef.current) return;
    renameHandledRef.current = true;
    if (onCancelRename) {
      onCancelRename();
    } else {
      setLocalIsEditing(false);
      setLocalEditTitle(bookmark.title || '');
    }
  };

  if (effectiveIsEditing) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleCommitRename();
        }}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        className="flex items-center h-[34px] pr-2 space-x-1.5 bg-zinc-200/50 dark:bg-white/[0.06] rounded-xl border border-cyan-500/60"
      >
        <input
          type="text"
          value={effectiveEditTitle}
          onChange={(e) => {
            if (onChangeEditTitle) {
              onChangeEditTitle(e.target.value);
            } else {
              setLocalEditTitle(e.target.value);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              if (e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.stopPropagation();
              handleCancelRename();
            }
          }}
          onBlur={(e) => {
            if (renameHandledRef.current) return;
            if (
              e.currentTarget.form &&
              e.relatedTarget &&
              e.currentTarget.form.contains(e.relatedTarget as Node)
            ) {
              return;
            }
            void handleCommitRename();
          }}
          autoFocus
          onFocus={(e) => e.target.select()}
          className="flex-1 bg-transparent px-1.5 py-0.5 text-xs text-zinc-900 dark:text-white focus:outline-none"
        />
        <button
          type="submit"
          title="Save Title"
          onMouseDown={(e) => e.preventDefault()}
          className="p-1 rounded text-emerald-500 hover:bg-emerald-500/20"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="Cancel"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCancelRename}
          className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </form>
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-flip-id={`bm-${bookmark.id}`}
      data-bookmark-id={bookmark.id}
      data-bound-tab-id={binding?.tabId}
      title={tooltip}
      draggable={true}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onMouseDown={(e) => {
        if (e.shiftKey || e.button === 1) {
          e.preventDefault();
        }
      }}
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        if ((e.target as HTMLElement).closest('button')) return;
        e.preventDefault();
        e.stopPropagation();
        if (isRunning && binding) {
          onCloseTab(binding.tabId, e);
        } else if (bookmark.url && !/^\s*javascript:/i.test(bookmark.url)) {
          if (onOpenInNewTab) {
            onOpenInNewTab(bookmark.url, { active: false });
          } else {
            Promise.resolve(chrome.tabs.create({ url: bookmark.url, active: false })).catch(
              () => {}
            );
          }
        }
      }}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          onSelectBookmark?.(bookmark, e);
          return;
        }
        if (e.detail > 1) return;
        onSelectBookmark?.(bookmark, e);
        onRowClick(bookmark);
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        onFaviconDoubleClick?.(bookmark, e);
      }}
      onContextMenu={handleContextMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          markKeyboardRowActivation();
          onRowClick(bookmark);
        }
      }}
      style={
        {
          paddingLeft: `${8 + depth * 14}px`,
          '--drop-indent': `${8 + depth * 14}px`
        } as React.CSSProperties
      }
      className={`group relative flex items-center justify-between ${
        isHighlight && quoteText
          ? 'min-h-[46px] py-1.5'
          : densityMode === 'relaxed'
          ? 'min-h-[38px] py-1.5'
          : 'h-[34px]'
      } pr-2 rounded-xl cursor-pointer select-none transition-[background-color,color,opacity] duration-150 outline-none ${
        isPartOfActiveDrag ? 'opacity-40' : ''
      } ${isRecentlyMoved ? 'arctic-drop-settle' : ''} ${
        dropPosition === 'top'
          ? 'theme-drag-over-top'
          : dropPosition === 'bottom'
          ? 'theme-drag-over-bottom'
          : ''
      } ${
        isSelected
          ? 'bg-cyan-500/15 dark:bg-cyan-400/20 border-l-2 border-cyan-500 text-zinc-900 dark:text-white font-medium'
          : isActive
          ? 'theme-active-card text-zinc-900 dark:text-white font-medium'
          : isRunning
          ? 'text-zinc-800 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10'
          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/5'
      }`}
    >
      {/* Left: Favicon & Title */}
      <div className="flex items-center min-w-0 flex-1 space-x-2 mr-2">
        {/* Favicon Button Container with Reset Overlay */}
        <div
          role="button"
          tabIndex={0}
          title={isNavAway ? 'Reset tab to saved URL (Double-click to reload)' : `${titleText} (Double-click to reload original page)`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) {
              return;
            }
            if (e.detail > 1) {
              e.stopPropagation();
              return;
            }
            onFaviconClick(bookmark, e);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onFaviconDoubleClick?.(bookmark, e);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              markKeyboardRowActivation();
              onFaviconClick(bookmark, e as unknown as React.MouseEvent);
            }
          }}
          onMouseEnter={() => setIsHoveringFavicon(true)}
          onMouseLeave={() => setIsHoveringFavicon(false)}
          className="relative flex-shrink-0 w-4 h-4 flex items-center justify-center rounded transition-transform active:scale-90"
        >
          <div className="relative w-4 h-4 flex items-center justify-center pointer-events-none">
            {isBoundTabLoading ? (
              <RotateCw className="w-3.5 h-3.5 animate-spin theme-accent-text flex-shrink-0" />
            ) : faviconSrc ? (
              <img
                src={faviconSrc}
                alt=""
                draggable={false}
                onError={handleFaviconError}
                onLoad={handleFaviconLoad}
                className={`w-4 h-4 object-contain rounded-sm transition-opacity duration-150 ${
                  isNavAway && isHoveringFavicon ? 'opacity-0' : 'opacity-100'
                } ${isDiscarded ? 'opacity-60 grayscale' : ''}`}
              />
            ) : (
              <Globe
                className={`w-3.5 h-3.5 text-zinc-400 transition-opacity duration-150 ${
                  isNavAway && isHoveringFavicon ? 'opacity-0' : 'opacity-100'
                }`}
              />
            )}

            {/* Sleep icon overlay on favicon if hibernated */}
            {isDiscarded && !isBoundTabLoading && (
              <Moon className="absolute -bottom-1 -right-1 w-2.5 h-2.5 text-indigo-400 fill-indigo-400/30" />
            )}

            {/* Reset Icon Overlay on Favicon Hover when Navigated Away */}
            {isNavAway && !isBoundTabLoading && (
              <div
                className={`absolute inset-0 flex items-center justify-center rounded-sm transition-all duration-150 ${
                  isHoveringFavicon
                    ? 'opacity-100 scale-105 bg-amber-400/20 text-amber-500 dark:text-amber-300'
                    : 'opacity-0 scale-95 text-transparent'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5 stroke-[2.5]" />
              </div>
            )}
          </div>
        </div>

        {/* Title / Description (Double-click to rename) & Subdomain Subtitle */}
        <div
          className="flex flex-col min-w-0 flex-1 justify-center py-0.5"
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (onStartRename) {
              onStartRename('bookmark', bookmark.id, bookmark.title || '');
            } else {
              setLocalEditTitle(bookmark.title || '');
              setLocalIsEditing(true);
            }
          }}
        >
          <span
            title={tooltip}
            className={`truncate text-[12.5px] leading-tight transition-colors duration-150 select-none ${
              isNavAway
                ? 'italic text-amber-600 dark:text-amber-200/90 font-normal'
                : isActive
                ? 'font-semibold text-zinc-900 dark:text-white'
                : isRunning
                ? 'font-medium text-zinc-800 dark:text-zinc-200'
                : 'text-zinc-700 dark:text-zinc-300 group-hover:text-zinc-900 dark:group-hover:text-zinc-100'
            }`}
          >
            {titleText}
          </span>
          {isHighlight && quoteText && (
            <span
              data-testid="bookmark-highlight-quote"
              className="truncate text-[11px] leading-snug text-zinc-600 dark:text-zinc-300 italic border-l-2 border-amber-400/90 dark:border-amber-400/75 pl-1.5 mt-0.5 select-none"
            >
              “{quoteText}”
            </span>
          )}
          {densityMode === 'relaxed' && bookmark.url && (
            <span className="truncate text-[10px] text-zinc-400 dark:text-zinc-500 leading-none select-none pt-0.5 font-mono">
              {formatSubdomain(bookmark.url)}
            </span>
          )}
        </div>
      </div>

      {/* Right: Audio Mute Indicator, Active Reminder Badge & Cohesive Hover Actions (Unpin, Copy, Reload, Close) */}
      <div className="flex items-center gap-0.5 flex-shrink-0 ml-1">
        {/* Quick Audio Mute Indicator on Pinned Bookmark Tab */}
        {isRunning && binding && (isAudible || isMuted) && (
          <button
            type="button"
            data-tooltip={isMuted ? 'Tab is muted (Click to unmute)' : 'Tab is playing audio (Click to mute)'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleMuteTab?.(binding.tabId);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`flex items-center justify-center w-5 h-5 rounded-md transition-colors ${
              isMuted
                ? 'text-rose-500 dark:text-rose-400 bg-rose-500/15 hover:bg-rose-500/25'
                : 'text-cyan-500 dark:text-cyan-400 bg-cyan-500/15 hover:bg-cyan-500/25'
            }`}
          >
            {isMuted ? (
              <VolumeX className="w-3 h-3 stroke-[2.2]" />
            ) : (
              <Volume2 className="w-3 h-3 stroke-[2.2] animate-pulse" />
            )}
          </button>
        )}

        {/* Active / Overdue Tab Reminder Badge (only shown when a reminder is scheduled/fired) */}
        {reminder && onOpenReminderPopover && bookmark.url && (
          <button
            type="button"
            data-tooltip={
              reminder.status === 'fired' || reminder.triggerAt <= Date.now()
                ? `Overdue Reminder: ${reminder.note || 'Check tab'}`
                : `Reminder at ${new Date(reminder.triggerAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} — ${reminder.note || 'Check tab'}`
            }
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              onOpenReminderPopover(
                {
                  type: 'bookmark',
                  bookmarkId: bookmark.id,
                  url: bookmark.url || '',
                  title: bookmark.title || ''
                },
                rect
              );
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`flex items-center justify-center w-5 h-5 rounded-md transition-colors ${
              reminder.status === 'fired' || reminder.triggerAt <= Date.now()
                ? 'text-rose-500 bg-rose-500/15 hover:bg-rose-500/25 animate-pulse'
                : 'text-amber-500 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20'
            }`}
          >
            <Bell className="w-3 h-3 stroke-[2]" />
          </button>
        )}

        {/* Unpin Tab Button (on hover) */}
        {onUnpinBookmark && (
          <button
            type="button"
            data-tooltip="Unpin tab"
            data-tooltip-pos="bottom-right"
            onClick={(e) => {
              e.stopPropagation();
              onUnpinBookmark(bookmark);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className="hidden group-hover:flex items-center justify-center w-5 h-5 rounded-md text-zinc-400/80 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <PinOff className="w-3 h-3 stroke-[2]" />
          </button>
        )}

        {/* Copy Link Button (visible on hover) */}
        {bookmark.url && (
          <button
            type="button"
            data-tooltip={isCopied ? 'Copied!' : 'Copy link'}
            data-tooltip-pos="bottom-right"
            onClick={(e) => {
              e.stopPropagation();
              if (bookmark.url) {
                Promise.resolve(navigator.clipboard?.writeText(bookmark.url)).catch(() => {});
                setIsCopied(true);
                if (copiedTimerRef.current) {
                  clearTimeout(copiedTimerRef.current);
                }
                copiedTimerRef.current = setTimeout(() => {
                  copiedTimerRef.current = null;
                  setIsCopied(false);
                }, 1500);
              }
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`hidden group-hover:flex items-center justify-center w-5 h-5 rounded-md transition-colors ${
              isCopied
                ? 'text-emerald-500 bg-emerald-500/15'
                : 'text-zinc-400/80 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
            }`}
          >
            {isCopied ? (
              <Check className="w-3 h-3 stroke-[2.2]" />
            ) : (
              <Link2 className="w-3 h-3 stroke-[2]" />
            )}
          </button>
        )}

        {/* Reload / Refresh Running Tab Button (visible on hover) */}
        {isRunning && binding && onReloadTab && (
          <button
            type="button"
            data-tooltip="Reload tab"
            data-tooltip-pos="bottom-right"
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                e.stopPropagation();
                if (onDuplicateTab) {
                  onDuplicateTab(binding.tabId);
                } else {
                  Promise.resolve(chrome.tabs.duplicate(binding.tabId)).catch(() => {});
                }
              }
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (e.metaKey || e.ctrlKey) {
                if (onDuplicateTab) {
                  onDuplicateTab(binding.tabId);
                } else {
                  Promise.resolve(chrome.tabs.duplicate(binding.tabId)).catch(() => {});
                }
                return;
              }
              onReloadTab(binding.tabId);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className="hidden group-hover:flex items-center justify-center w-5 h-5 rounded-md text-zinc-400/80 dark:text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <RotateCw className="w-3 h-3 stroke-[2]" />
          </button>
        )}

        {/* Running status / close tab button */}
        {isRunning && (
          <>
            <div
              className={`w-1.5 h-1.5 rounded-full transition-opacity duration-150 ${
                isActive
                  ? 'theme-active-indicator group-hover:hidden'
                  : 'bg-zinc-400 dark:bg-zinc-400/70 group-hover:hidden'
              }`}
            />

            <button
              type="button"
              data-tooltip="Close running tab"
              onClick={(e) => binding && onCloseTab(binding.tabId, e)}
              onDoubleClick={(e) => e.stopPropagation()}
              className="hidden group-hover:flex items-center justify-center w-5 h-5 rounded-md text-zinc-400/80 dark:text-zinc-500 hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
            >
              <X className="w-3 h-3 stroke-[2.2]" />
            </button>
          </>
        )}
      </div>
    </div>
  );
});
