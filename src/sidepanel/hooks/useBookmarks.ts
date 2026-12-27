import { useState, useEffect, useCallback, useRef } from 'react';
import {
  QUICK_ACCESS_FOLDER_NAME,
  type BookmarkFolderOption,
  type LocalSettings,
  type SpaceItem
} from '../../types';
import { isScratchpadUrl } from '../utils/url';
import { removePersistedBindings } from '../utils/reconcileBindings';
import {
  findNodeInTrees,
  isFolderSelfOrDescendant,
  markRecentlyMoved,
  optimisticallyInsertIntoTree,
  optimisticallyMoveInTree,
  stampBookmarkTreeIndices
} from '../utils/dnd';
import {
  areSyncedSpacesEqual,
  inferSpaceIcon,
  mergeRemoteSyncedSpaces,
  nextMonotonicSpacesTimestamp,
  parseSyncedSpaces,
  toSyncedSpaces
} from '../utils/spaceSync';
import {
  clearSidebarBootstrap,
  persistSidebarBootstrap,
  readSidebarBootstrap
} from '../utils/sidebarBootstrap';

function areSpacesEqual(a: SpaceItem[] | undefined, b: SpaceItem[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const sa = a[i];
    const sb = b[i];
    if (
      sa.id !== sb.id ||
      sa.name !== sb.name ||
      sa.folderId !== sb.folderId ||
      sa.icon !== sb.icon ||
      sa.quickAccessFolderId !== sb.quickAccessFolderId
    ) {
      return false;
    }
  }
  return true;
}

function isLegacyNamedQuickAccessTitle(lower: string): boolean {
  return lower.startsWith('quick access (') && lower.endsWith(')');
}

function isReservedSpaceName(
  name: string,
  options?: { allowHome?: boolean }
): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) return true;
  if (
    lower === QUICK_ACCESS_FOLDER_NAME.toLowerCase() ||
    isLegacyNamedQuickAccessTitle(lower) ||
    lower === 'workspace'
  ) {
    return true;
  }
  if (!options?.allowHome && lower === 'home') {
    return true;
  }
  return false;
}

function collectSubtreeIdsFromNode(node: chrome.bookmarks.BookmarkTreeNode): {
  bookmarkIds: string[];
  folderIds: string[];
} {
  const bookmarkIds: string[] = [];
  const folderIds: string[] = [];
  const walk = (n: chrome.bookmarks.BookmarkTreeNode) => {
    if (n.url) {
      bookmarkIds.push(n.id);
    } else {
      folderIds.push(n.id);
    }
    if (n.children) {
      for (const child of n.children) {
        walk(child);
      }
    }
  };
  walk(node);
  return { bookmarkIds, folderIds };
}

async function collectSubtreeIds(nodeId: string): Promise<{
  bookmarkIds: string[];
  folderIds: string[];
}> {
  try {
    const [sub] = await chrome.bookmarks.getSubTree(nodeId);
    if (!sub) return { bookmarkIds: [nodeId], folderIds: [nodeId] };
    return collectSubtreeIdsFromNode(sub);
  } catch {
    return { bookmarkIds: [nodeId], folderIds: [nodeId] };
  }
}

async function getShallowBookmarkNode(
  id: string
): Promise<chrome.bookmarks.BookmarkTreeNode | undefined> {
  if (typeof chrome.bookmarks?.get === 'function') {
    const nodes = await chrome.bookmarks.get(id);
    if (Array.isArray(nodes) && nodes.length > 0) {
      return nodes[0];
    }
  }
  if (typeof chrome.bookmarks?.getSubTree === 'function') {
    const nodes = await chrome.bookmarks.getSubTree(id);
    if (Array.isArray(nodes) && nodes.length > 0) {
      return nodes[0];
    }
  }
  return undefined;
}

async function isFolderOwnedByArctic(
  folderId: string | undefined,
  defaultRootId: string | null,
  ownedSpaceFolderId?: string
): Promise<boolean> {
  if (!folderId || !defaultRootId) return false;
  if (folderId === '0' || folderId === '1' || folderId === '2' || folderId === '3') {
    return false;
  }
  try {
    const node = await getShallowBookmarkNode(folderId);
    if (!node || node.url || !node.parentId) return false;
    if (node.parentId === defaultRootId) return true;
    if (ownedSpaceFolderId && node.parentId === ownedSpaceFolderId) return true;
    return false;
  } catch {
    return false;
  }
}

function reuseUnchangedBookmarkNode(
  prev: chrome.bookmarks.BookmarkTreeNode | null,
  next: chrome.bookmarks.BookmarkTreeNode | null
): chrome.bookmarks.BookmarkTreeNode | null {
  if (!next) return null;
  if (!prev || prev.id !== next.id) return next;

  const sameMeta =
    prev.parentId === next.parentId &&
    prev.index === next.index &&
    prev.title === next.title &&
    prev.url === next.url;

  const prevChildren = prev.children;
  const nextChildren = next.children;

  if (!nextChildren) {
    return sameMeta && !prevChildren ? prev : next;
  }

  const prevById = new Map<string, chrome.bookmarks.BookmarkTreeNode>();
  if (prevChildren) {
    for (const child of prevChildren) {
      prevById.set(child.id, child);
    }
  }

  let allChildrenIdentical =
    Boolean(prevChildren) && prevChildren!.length === nextChildren.length;
  const mergedChildren: chrome.bookmarks.BookmarkTreeNode[] = new Array(nextChildren.length);

  for (let i = 0; i < nextChildren.length; i++) {
    const nextChild = nextChildren[i];
    const prevChild = prevById.get(nextChild.id) || null;
    const reconciled = reuseUnchangedBookmarkNode(prevChild, nextChild)!;
    mergedChildren[i] = reconciled;
    if (allChildrenIdentical && prevChildren![i] !== reconciled) {
      allChildrenIdentical = false;
    }
  }

  if (sameMeta && allChildrenIdentical) {
    return prev;
  }
  return { ...next, children: mergedChildren };
}

let activeArcticInitLock: Promise<void> | null = null;

async function withArcticInitLock<T>(fn: () => Promise<T>): Promise<T> {
  const locksApi = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locksApi && typeof locksApi.request === 'function') {
    return locksApi.request('arctic-bookmarks-ensure-default', async () => fn());
  }
  const prevLock = activeArcticInitLock;
  let release!: () => void;
  const myLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tailLock = prevLock ? prevLock.then(() => myLock, () => myLock) : myLock;
  activeArcticInitLock = tailLock;
  if (prevLock) {
    await prevLock;
  }
  try {
    return await fn();
  } finally {
    release();
    if (activeArcticInitLock === tailLock) {
      activeArcticInitLock = null;
    }
  }
}

function pruneIdsFromBookmarkNode(
  node: chrome.bookmarks.BookmarkTreeNode | null,
  removeSet: ReadonlySet<string>
): chrome.bookmarks.BookmarkTreeNode | null {
  if (!node) return null;
  if (removeSet.has(node.id)) return null;
  if (!node.children || removeSet.size === 0) return node;

  let changed = false;
  const nextChildren: chrome.bookmarks.BookmarkTreeNode[] = [];
  for (const child of node.children) {
    if (removeSet.has(child.id)) {
      changed = true;
      continue;
    }
    const prunedChild = pruneIdsFromBookmarkNode(child, removeSet);
    if (!prunedChild) {
      changed = true;
      continue;
    }
    if (prunedChild !== child) {
      changed = true;
    }
    nextChildren.push(prunedChild);
  }
  return changed ? { ...node, children: nextChildren } : node;
}

export interface UseBookmarksOptions {
  includeAllFolders?: boolean;
  enableBootstrap?: boolean;
}

export function useBookmarks(hookOptions?: UseBookmarksOptions) {
  const includeAllFolders = hookOptions?.includeAllFolders !== false;
  const enableBootstrap = hookOptions?.enableBootstrap === true;
  const initialBootstrap = enableBootstrap ? readSidebarBootstrap() : null;
  const hasWarmBookmarkBootstrap = Boolean(
    initialBootstrap &&
      (initialBootstrap.workspaceNode || initialBootstrap.quickAccessNode) &&
      Array.isArray(initialBootstrap.spaces) &&
      initialBootstrap.spaces.length > 0
  );

  const [quickAccessNode, setQuickAccessNode] = useState<chrome.bookmarks.BookmarkTreeNode | null>(
    () => (hasWarmBookmarkBootstrap ? initialBootstrap?.quickAccessNode ?? null : null)
  );
  const [workspaceNode, setWorkspaceNode] = useState<chrome.bookmarks.BookmarkTreeNode | null>(
    () => (hasWarmBookmarkBootstrap ? initialBootstrap?.workspaceNode ?? null : null)
  );
  const [allSpaceBookmarkNodes, setAllSpaceBookmarkNodes] = useState<chrome.bookmarks.BookmarkTreeNode[]>(
    () => {
      if (!hasWarmBookmarkBootstrap) return [];
      const seeded: chrome.bookmarks.BookmarkTreeNode[] = [];
      if (initialBootstrap?.quickAccessNode) seeded.push(initialBootstrap.quickAccessNode);
      if (
        initialBootstrap?.workspaceNode &&
        initialBootstrap.workspaceNode.id !== initialBootstrap?.quickAccessNode?.id
      ) {
        seeded.push(initialBootstrap.workspaceNode);
      }
      return seeded;
    }
  );
  const [allFolders, setAllFolders] = useState<BookmarkFolderOption[]>([]);
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Record<string, boolean>>(
    () => (enableBootstrap && initialBootstrap?.collapsedFolderIds ? initialBootstrap.collapsedFolderIds : {})
  );
  const [spaces, setSpaces] = useState<SpaceItem[]>(() =>
    hasWarmBookmarkBootstrap && initialBootstrap?.spaces
      ? initialBootstrap.spaces
      : [{ id: 'home', name: 'Home', folderId: '', icon: 'home' }]
  );
  const [activeSpaceId, setActiveSpaceId] = useState<string>(() =>
    hasWarmBookmarkBootstrap && initialBootstrap?.activeSpaceId
      ? initialBootstrap.activeSpaceId
      : 'home'
  );
  const [activeFolderIds, setActiveFolderIds] = useState<{
    quickAccessId: string | null;
    workspaceId: string | null;
    defaultRootId: string | null;
  }>(() =>
    hasWarmBookmarkBootstrap && initialBootstrap?.activeFolderIds
      ? initialBootstrap.activeFolderIds
      : {
          quickAccessId: null,
          workspaceId: null,
          defaultRootId: null
        }
  );
  const [loading, setLoading] = useState<boolean>(() => !hasWarmBookmarkBootstrap);

  const isMountedRef = useRef<boolean>(true);
  const internalMutationCountRef = useRef<number>(0);
  const deletingNodeIdsRef = useRef<Set<string>>(new Set());
  const isLoadingRef = useRef<boolean>(false);
  const pendingReloadRef = useRef<boolean>(false);
  const pendingFolderListRefreshRef = useRef<boolean>(false);
  const folderListReqIdRef = useRef<number>(0);
  const bookmarkDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storageDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedSpacesTsRef = useRef<number>(0);
  const spaceSelectEpochRef = useRef<number>(0);
  const pendingSelectedSpaceIdRef = useRef<string | null>(null);
  const hasUserMutatedCollapsedRef = useRef<boolean>(false);
  const spacesRef = useRef<SpaceItem[]>(spaces);
  spacesRef.current = spaces;
  const activeSpaceIdRef = useRef<string>(activeSpaceId);
  activeSpaceIdRef.current = activeSpaceId;
  const activeFolderIdsRef = useRef(activeFolderIds);
  activeFolderIdsRef.current = activeFolderIds;
  const allFoldersRef = useRef<BookmarkFolderOption[]>(allFolders);
  allFoldersRef.current = allFolders;
  const allSpaceBookmarkNodesRef = useRef<chrome.bookmarks.BookmarkTreeNode[]>(allSpaceBookmarkNodes);
  allSpaceBookmarkNodesRef.current = allSpaceBookmarkNodes;
  const treesSnapshotRef = useRef<chrome.bookmarks.BookmarkTreeNode[]>([]);
  treesSnapshotRef.current = [
    ...(quickAccessNode ? [quickAccessNode] : []),
    ...(workspaceNode ? [workspaceNode] : []),
    ...allSpaceBookmarkNodes
  ];

  const beginInternalMutation = useCallback(() => {
    internalMutationCountRef.current += 1;
  }, []);

  const endInternalMutation = useCallback(() => {
    internalMutationCountRef.current = Math.max(0, internalMutationCountRef.current - 1);
  }, []);

  const withInternalMutation = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      beginInternalMutation();
      try {
        return await fn();
      } finally {
        endInternalMutation();
      }
    },
    [beginInternalMutation, endInternalMutation]
  );

  const persistSpaces = useCallback(
    async (
      newSpaces: SpaceItem[],
      newActiveSpaceId?: string,
      options?: {
        syncRemote?: boolean;
        prevNamesById?: Record<string, string>;
        spacesUpdatedAt?: number;
        extraLocalFields?: Record<string, unknown>;
      }
    ) => {
      const shouldSyncRemote = options?.syncRemote !== false;
      let resolvedUpdatedAt = options?.spacesUpdatedAt;

      if (shouldSyncRemote && typeof resolvedUpdatedAt !== 'number') {
        let prevLocalTs = 0;
        let prevSyncTs = 0;
        try {
          const [localMeta, syncMeta] = await Promise.all([
            chrome.storage.local.get(['spacesUpdatedAt']),
            chrome.storage?.sync?.get
              ? chrome.storage.sync.get(['spacesUpdatedAt']).catch(() => ({}))
              : Promise.resolve({})
          ]);
          if (typeof localMeta.spacesUpdatedAt === 'number') {
            prevLocalTs = localMeta.spacesUpdatedAt;
          }
          if (typeof (syncMeta as { spacesUpdatedAt?: unknown }).spacesUpdatedAt === 'number') {
            prevSyncTs = (syncMeta as { spacesUpdatedAt: number }).spacesUpdatedAt;
          }
        } catch {
          // ignore
        }
        resolvedUpdatedAt = nextMonotonicSpacesTimestamp(
          Math.max(prevLocalTs, lastPersistedSpacesTsRef.current),
          prevSyncTs
        );
      }
      if (typeof resolvedUpdatedAt === 'number') {
        lastPersistedSpacesTsRef.current = Math.max(
          lastPersistedSpacesTsRef.current,
          resolvedUpdatedAt
        );
      }

      const localPayload: Record<string, unknown> = {
        ...(options?.extraLocalFields || {}),
        spaces: newSpaces
      };
      if (typeof resolvedUpdatedAt === 'number') {
        localPayload.spacesUpdatedAt = resolvedUpdatedAt;
      }
      if (newActiveSpaceId) {
        localPayload.activeSpaceId = newActiveSpaceId;
      }
      await withInternalMutation(() => chrome.storage.local.set(localPayload));

      if (shouldSyncRemote && chrome.storage && chrome.storage.sync) {
        const syncPayload: Record<string, unknown> = {
          spaces: toSyncedSpaces(newSpaces, options?.prevNamesById),
          ...(typeof resolvedUpdatedAt === 'number'
            ? { spacesUpdatedAt: resolvedUpdatedAt }
            : {}),
          ...(newActiveSpaceId ? { activeSpaceId: newActiveSpaceId } : {})
        };
        try {
          await withInternalMutation(() => chrome.storage.sync.set(syncPayload));
        } catch (e) {
          console.warn('[Arctic] Could not sync spaces to storage.sync:', e);
        }
      }
    },
    [withInternalMutation]
  );

  // Load collapsed folders from storage.local
  useEffect(() => {
    isMountedRef.current = true;
    chrome.storage.local.get(['collapsedFolderIds'], (res) => {
      if (isMountedRef.current && res.collapsedFolderIds) {
        const nextCollapsed = res.collapsedFolderIds as Record<string, boolean>;
        setCollapsedFolderIds((prev) => {
          const merged = hasUserMutatedCollapsedRef.current
            ? { ...nextCollapsed, ...prev }
            : nextCollapsed;
          if (enableBootstrap) {
            persistSidebarBootstrap({ collapsedFolderIds: merged });
          }
          return merged;
        });
      }
    });
    return () => {
      isMountedRef.current = false;
    };
  }, [enableBootstrap]);

  const pruneCollapsedFolderIds = useCallback(
    (folderIds: string[]) => {
      if (folderIds.length === 0) return;
      const removeSet = new Set(folderIds);
      setCollapsedFolderIds((prev) => {
        let changed = false;
        const updated: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (removeSet.has(k)) {
            changed = true;
          } else {
            updated[k] = v;
          }
        }
        if (!changed) return prev;
        chrome.storage.local.set({ collapsedFolderIds: updated });
        if (enableBootstrap) {
          persistSidebarBootstrap({ collapsedFolderIds: updated });
        }
        return updated;
      });
    },
    [enableBootstrap]
  );

  const toggleFolderCollapse = useCallback(
    (folderId: string, options?: { recursive?: boolean }) => {
      hasUserMutatedCollapsedRef.current = true;
      setCollapsedFolderIds((prev) => {
        const currentCollapsed = prev[folderId] !== undefined ? prev[folderId] : true;
        const nextCollapsed = !currentCollapsed;
        const updated: Record<string, boolean> = {
          ...prev,
          [folderId]: nextCollapsed
        };

        if (options?.recursive) {
          const findFolderNode = (
            nodes: chrome.bookmarks.BookmarkTreeNode[]
          ): chrome.bookmarks.BookmarkTreeNode | null => {
            for (const n of nodes) {
              if (!n.url && n.id === folderId) return n;
              if (n.children && n.children.length > 0) {
                const found = findFolderNode(n.children);
                if (found) return found;
              }
            }
            return null;
          };

          const collectSubfolderIds = (node: chrome.bookmarks.BookmarkTreeNode) => {
            if (!node.url) {
              updated[node.id] = nextCollapsed;
            }
            if (node.children) {
              for (const child of node.children) {
                if (!child.url) {
                  collectSubfolderIds(child);
                }
              }
            }
          };

          const targetNode = findFolderNode(treesSnapshotRef.current);
          if (targetNode) {
            collectSubfolderIds(targetNode);
          }
        }

        chrome.storage.local.set({ collapsedFolderIds: updated });
        if (enableBootstrap) {
          persistSidebarBootstrap({ collapsedFolderIds: updated });
        }
        return updated;
      });
    },
    [enableBootstrap]
  );

  const setAllFoldersCollapsed = useCallback(
    (collapsed: boolean) => {
      hasUserMutatedCollapsedRef.current = true;
      setCollapsedFolderIds((prev) => {
        const updated = { ...prev };
        const seen = new Set<string>();
        const walkFolders = (node: chrome.bookmarks.BookmarkTreeNode) => {
          if (!node.url && !seen.has(node.id)) {
            seen.add(node.id);
            updated[node.id] = collapsed;
          }
          if (node.children) {
            for (const child of node.children) {
              if (!child.url) {
                walkFolders(child);
              }
            }
          }
        };
        for (const root of treesSnapshotRef.current) {
          walkFolders(root);
        }
        chrome.storage.local.set({ collapsedFolderIds: updated });
        if (enableBootstrap) {
          persistSidebarBootstrap({ collapsedFolderIds: updated });
        }
        return updated;
      });
    },
    [enableBootstrap]
  );

  const expandFoldersById = useCallback(
    (folderIds: string[]) => {
      if (folderIds.length === 0) return;
      hasUserMutatedCollapsedRef.current = true;
      setCollapsedFolderIds((prev) => {
        let changed = false;
        const updated = { ...prev };
        for (const fId of folderIds) {
          const isCurrentlyCollapsed = updated[fId] !== undefined ? updated[fId] : true;
          if (isCurrentlyCollapsed) {
            updated[fId] = false;
            changed = true;
          }
        }
        if (!changed) return prev;
        chrome.storage.local.set({ collapsedFolderIds: updated });
        if (enableBootstrap) {
          persistSidebarBootstrap({ collapsedFolderIds: updated });
        }
        return updated;
      });
    },
    [enableBootstrap]
  );

  /**
   * Traverse bookmark tree to collect all folders with path names for dropdown
   */
  const collectFolderOptions = (tree: chrome.bookmarks.BookmarkTreeNode[]): BookmarkFolderOption[] => {
    const list: BookmarkFolderOption[] = [];

    const traverse = (node: chrome.bookmarks.BookmarkTreeNode, currentPath: string) => {
      // It's a folder if it has no url (or has children)
      if (!node.url) {
        const title = node.title || (node.id === '0' ? 'Root' : 'Folder');
        const nextPath = currentPath ? `${currentPath} / ${title}` : title;

        // Skip root container node 0 from the dropdown list itself
        if (node.id !== '0') {
          list.push({
            id: node.id,
            title: node.title || 'Untitled Folder',
            path: nextPath
          });
        }

        if (node.children) {
          for (const child of node.children) {
            traverse(child, nextPath);
          }
        }
      }
    };

    for (const root of tree) {
      traverse(root, '');
    }

    return list;
  };

  /**
   * Merge all children (bookmarks and subfolders) from sourceFolder into targetFolder,
   * avoiding duplicate bookmarks with the same URL or duplicate subfolders with the same title,
   * and then remove sourceFolder.
   */
  const mergeAndRemoveFolder = async (
    targetFolder: chrome.bookmarks.BookmarkTreeNode,
    sourceFolder: chrome.bookmarks.BookmarkTreeNode
  ) => {
    if (targetFolder.id === sourceFolder.id) return;
    const sourceChildren =
      sourceFolder.children || (await chrome.bookmarks.getChildren(sourceFolder.id));
    let targetChildren =
      targetFolder.children || (await chrome.bookmarks.getChildren(targetFolder.id));

    for (const child of sourceChildren) {
      if (child.url) {
        const alreadyExists = targetChildren.some(
          (tc) => tc.url && tc.url.toLowerCase() === child.url!.toLowerCase()
        );
        if (!alreadyExists) {
          const moved = await withInternalMutation(() =>
            chrome.bookmarks.move(child.id, { parentId: targetFolder.id })
          );
          targetChildren = [...targetChildren, moved];
        }
      } else {
        const matchingTargetSub = targetChildren.find(
          (tc) => !tc.url && tc.title.toLowerCase() === child.title.toLowerCase()
        );
        if (matchingTargetSub) {
          await mergeAndRemoveFolder(matchingTargetSub, child);
        } else {
          const moved = await withInternalMutation(() =>
            chrome.bookmarks.move(child.id, { parentId: targetFolder.id })
          );
          targetChildren = [...targetChildren, moved];
        }
      }
    }

    try {
      await withInternalMutation(() => chrome.bookmarks.removeTree(sourceFolder.id));
    } catch {
      // ignore if already removed
    }
  };

  /**
   * Ensure a `Quick Access` subfolder exists directly inside `spaceFolder`,
   * migrating any legacy root-level `Quick Access` or `Quick Access (<SpaceName>)` folder into it.
   */
  const ensureSpaceQuickAccessChild = async (
    spaceFolder: chrome.bookmarks.BookmarkTreeNode,
    legacyRootQaFolders: chrome.bookmarks.BookmarkTreeNode[],
    populateStarterBookmarks: boolean = false,
    onMutated?: () => void
  ): Promise<chrome.bookmarks.BookmarkTreeNode> => {
    const spaceChildren =
      spaceFolder.children || (await chrome.bookmarks.getChildren(spaceFolder.id));
    const existingQaSubfolders = spaceChildren.filter(
      (c) => !c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()
    );

    let qaFolder = existingQaSubfolders[0];
    let mutatedQa = false;
    if (!qaFolder) {
      mutatedQa = true;
      onMutated?.();
      qaFolder = await withInternalMutation(() =>
        chrome.bookmarks.create({
          parentId: spaceFolder.id,
          title: QUICK_ACCESS_FOLDER_NAME,
          index: 0
        })
      );

      if (populateStarterBookmarks && legacyRootQaFolders.length === 0) {
        await withInternalMutation(() =>
          Promise.all([
            chrome.bookmarks.create({
              parentId: qaFolder.id,
              title: 'Google',
              url: 'https://www.google.com'
            }),
            chrome.bookmarks.create({
              parentId: qaFolder.id,
              title: 'GitHub',
              url: 'https://github.com'
            }),
            chrome.bookmarks.create({
              parentId: qaFolder.id,
              title: 'YouTube',
              url: 'https://www.youtube.com'
            }),
            chrome.bookmarks.create({
              parentId: qaFolder.id,
              title: 'Reddit',
              url: 'https://www.reddit.com'
            })
          ])
        );
      }
    } else if (qaFolder.title !== QUICK_ACCESS_FOLDER_NAME) {
      mutatedQa = true;
      onMutated?.();
      try {
        await withInternalMutation(() =>
          chrome.bookmarks.update(qaFolder.id, { title: QUICK_ACCESS_FOLDER_NAME })
        );
        qaFolder.title = QUICK_ACCESS_FOLDER_NAME;
      } catch {
        // ignore
      }
    }

    // Merge any duplicate Quick Access subfolders inside the same space
    for (let i = 1; i < existingQaSubfolders.length; i++) {
      mutatedQa = true;
      onMutated?.();
      try {
        await mergeAndRemoveFolder(qaFolder, existingQaSubfolders[i]);
      } catch {
        // ignore
      }
    }

    // Migrate and remove any legacy root-level Quick Access folders for this space
    for (const legacyQa of legacyRootQaFolders) {
      if (legacyQa.id === qaFolder.id) continue;
      mutatedQa = true;
      onMutated?.();
      try {
        await mergeAndRemoveFolder(qaFolder, legacyQa);
      } catch {
        // ignore
      }
    }

    // Optimization: skip redundant getSubTree IPC when Quick Access subfolder already existed untouched with loaded children
    if (!mutatedQa && Array.isArray(qaFolder.children)) {
      return qaFolder;
    }

    const [updatedQa] = await chrome.bookmarks.getSubTree(qaFolder.id);
    return updatedQa || qaFolder;
  };

  /**
   * Find or create the default 'Arctic' structure in 'Other Bookmarks'
   * and automatically clean up / consolidate any duplicate or empty legacy folders.
   */
  const ensureDefaultFolders = async (
    activeSpaceNamesLower: Set<string> = new Set(),
    knownHomeFolderId?: string,
    knownHomeName?: string
  ): Promise<{
    rootId: string;
    quickAccessId: string;
    workspaceId: string;
    arcticSidebarSubtree: chrome.bookmarks.BookmarkTreeNode;
    quickAccessSubtree: chrome.bookmarks.BookmarkTreeNode;
    homeSubtree: chrome.bookmarks.BookmarkTreeNode;
    isNewSidebar: boolean;
  }> => {
    // Only fetch top children of root ('0') first instead of the entire bookmark tree
    const rootChildren = await chrome.bookmarks.getChildren('0');

    // Find "Other Bookmarks" node (standard ID is '2', or match title)
    let otherBookmarksNode = rootChildren.find(
      (c) => c.id === '2' || c.title.toLowerCase().includes('other')
    );

    if (!otherBookmarksNode && rootChildren.length > 1) {
      otherBookmarksNode = rootChildren[1];
    } else if (!otherBookmarksNode && rootChildren.length > 0) {
      otherBookmarksNode = rootChildren[0];
    }

    const otherId = otherBookmarksNode ? otherBookmarksNode.id : '1';
    const otherChildren = await chrome.bookmarks.getChildren(otherId);

    // Check if 'Arctic' or 'Arctic Sidebar' exists inside Other Bookmarks
    const legacyPrefix = 'Ar' + 'c Sidebar';
    const arcticFolders = otherChildren.filter(
      (c) =>
        !c.url &&
        (c.title === 'Arctic' || c.title === 'Arctic Sidebar' || c.title === legacyPrefix)
    );

    let arcticSidebar = arcticFolders[0];
    let isNewSidebar = false;
    if (!arcticSidebar) {
      arcticSidebar = await withInternalMutation(() =>
        chrome.bookmarks.create({
          parentId: otherId,
          title: 'Arctic'
        })
      );
      isNewSidebar = true;
    } else {
      if (arcticSidebar.title !== 'Arctic') {
        await withInternalMutation(() =>
          chrome.bookmarks.update(arcticSidebar.id, { title: 'Arctic' })
        );
        arcticSidebar.title = 'Arctic';
      }
      // If multiple Arctic root folders exist, merge them into the primary one
      for (let i = 1; i < arcticFolders.length; i++) {
        try {
          const [dupRootSub] = await chrome.bookmarks.getSubTree(arcticFolders[i].id);
          const [primaryRootSub] = await chrome.bookmarks.getSubTree(arcticSidebar.id);
          await mergeAndRemoveFolder(primaryRootSub, dupRootSub);
        } catch {
          // ignore
        }
      }
    }

    // Fetch sub-tree of Arctic Sidebar to inspect and deduplicate children
    const [arcticSidebarSubtree] = await chrome.bookmarks.getSubTree(arcticSidebar.id);
    const rawChildren = arcticSidebarSubtree.children || [];

    // 1. Consolidate & deduplicate all child folders under Arctic by normalized title
    // ('workspace' is normalized to 'home' so Home and legacy Workspace merge cleanly)
    const groupsByKey = new Map<string, chrome.bookmarks.BookmarkTreeNode[]>();
    for (const child of rawChildren) {
      if (child.url) continue;
      const lower = child.title.trim().toLowerCase();
      const key = lower === 'workspace' ? 'home' : lower;
      const list = groupsByKey.get(key) || [];
      list.push(child);
      groupsByKey.set(key, list);
    }

    let mutatedStep1 = false;
    for (const [key, group] of groupsByKey.entries()) {
      if (group.length > 1) {
        mutatedStep1 = true;
        // Prefer the folder that actually has children (or 'Home' over 'Workspace'), otherwise the first
        const primary =
          group.find(
            (g) =>
              (key === 'home' ? g.title.toLowerCase() === 'home' : true) &&
              g.children &&
              g.children.length > 0
          ) ||
          group.find((g) => g.children && g.children.length > 0) ||
          group[0];

        if (key === 'home' && primary.title !== 'Home') {
          try {
            await withInternalMutation(() =>
              chrome.bookmarks.update(primary.id, { title: 'Home' })
            );
            primary.title = 'Home';
          } catch {
            // ignore
          }
        }

        for (const dup of group) {
          if (dup.id === primary.id) continue;
          try {
            await mergeAndRemoveFolder(primary, dup);
          } catch {
            // ignore
          }
        }
      } else if (key === 'home' && group[0].title.toLowerCase() === 'workspace') {
        mutatedStep1 = true;
        try {
          await withInternalMutation(() =>
            chrome.bookmarks.update(group[0].id, { title: 'Home' })
          );
          group[0].title = 'Home';
        } catch {
          // ignore
        }
      }
    }

    // Re-fetch subtree only if step 1 merged or renamed any folders
    const dedupedSubtree = mutatedStep1
      ? (await chrome.bookmarks.getSubTree(arcticSidebar.id))[0]
      : arcticSidebarSubtree;
    const dedupedChildren = dedupedSubtree.children || [];

    // 2. Remove empty legacy 'Work', 'Personal', and orphaned empty 'Quick Access (...)' folders
    // that do not belong to any currently active space
    const removedIds = new Set<string>();
    const isSpaceFolderEffectivelyEmpty = (folder?: chrome.bookmarks.BookmarkTreeNode): boolean => {
      if (!folder || !folder.children || folder.children.length === 0) return true;
      return folder.children.every((ch) => {
        if (!ch.url && ch.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()) {
          return !ch.children || ch.children.length === 0;
        }
        return false;
      });
    };

    for (const child of dedupedChildren) {
      if (child.url || removedIds.has(child.id)) continue;
      const lower = child.title.trim().toLowerCase();
      const isEmpty = !child.children || child.children.length === 0;

      if (isLegacyNamedQuickAccessTitle(lower)) {
        const spaceNameLower = lower.slice('quick access ('.length, -1).trim();
        if (activeSpaceNamesLower.has(spaceNameLower)) continue;

        const matchingSpaceFolder = dedupedChildren.find(
          (c) => !c.url && c.title.trim().toLowerCase() === spaceNameLower
        );
        const spaceFolderEmpty = isSpaceFolderEffectivelyEmpty(matchingSpaceFolder);

        if (
          isEmpty &&
          (!matchingSpaceFolder ||
            ((spaceNameLower === 'work' || spaceNameLower === 'personal') && spaceFolderEmpty))
        ) {
          try {
            await withInternalMutation(() => chrome.bookmarks.removeTree(child.id));
            removedIds.add(child.id);
          } catch {
            // ignore
          }
        }
      } else if (
        (lower === 'work' || lower === 'personal') &&
        isSpaceFolderEffectivelyEmpty(child) &&
        !activeSpaceNamesLower.has(lower)
      ) {
        const matchingQa = dedupedChildren.find(
          (c) => !c.url && c.title.trim().toLowerCase() === `quick access (${lower})`
        );
        const qaEmpty = !matchingQa || !matchingQa.children || matchingQa.children.length === 0;
        if (qaEmpty) {
          try {
            await withInternalMutation(() => chrome.bookmarks.removeTree(child.id));
            removedIds.add(child.id);
          } catch {
            // ignore
          }
          if (matchingQa) {
            try {
              await withInternalMutation(() => chrome.bookmarks.removeTree(matchingQa.id));
              removedIds.add(matchingQa.id);
            } catch {
              // ignore
            }
          }
        }
      }
    }

    // Find or create 'Home' (respecting knownHomeFolderId and synced knownHomeName so renaming Home never spawns a duplicate folder)
    const normalizedKnownHomeName =
      knownHomeName &&
      knownHomeName.trim() &&
      knownHomeName.trim().toLowerCase() !== 'home' &&
      knownHomeName.trim().toLowerCase() !== 'workspace'
        ? knownHomeName.trim()
        : '';

    let homeFolder =
      (knownHomeFolderId
        ? dedupedChildren.find(
            (c) => !c.url && !removedIds.has(c.id) && c.id === knownHomeFolderId
          )
        : undefined) ||
      (normalizedKnownHomeName
        ? dedupedChildren.find(
            (c) =>
              !c.url &&
              !removedIds.has(c.id) &&
              c.title.trim().toLowerCase() === normalizedKnownHomeName.toLowerCase()
          )
        : undefined) ||
      dedupedChildren.find(
        (c) =>
          !c.url &&
          !removedIds.has(c.id) &&
          (c.title.trim().toLowerCase() === 'home' || c.title.trim().toLowerCase() === 'workspace')
      );
    let mutatedLater = false;
    const markLaterMutated = () => {
      mutatedLater = true;
    };
    if (!homeFolder) {
      mutatedLater = true;
      homeFolder = await withInternalMutation(() =>
        chrome.bookmarks.create({
          parentId: arcticSidebar.id,
          title: normalizedKnownHomeName || 'Home'
        })
      );
    }

    // Ensure 'Home / Quick Access' exists and migrate any root-level 'Quick Access' or 'Quick Access (Home)' into it
    const legacyHomeQaFolders = dedupedChildren.filter(
      (c) =>
        !c.url &&
        !removedIds.has(c.id) &&
        c.id !== homeFolder!.id &&
        (c.title.trim().toLowerCase() === 'quick access' ||
          c.title.trim().toLowerCase() === 'quick access (home)')
    );
    const homeQuickAccess = await ensureSpaceQuickAccessChild(
      homeFolder,
      legacyHomeQaFolders,
      isNewSidebar,
      markLaterMutated
    );
    for (const lqa of legacyHomeQaFolders) {
      removedIds.add(lqa.id);
    }

    // Ensure every other space folder under Arctic has its own '<Space> / Quick Access' subfolder,
    // migrating any root-level 'Quick Access (<Space>)' into '<Space> / Quick Access'
    const remainingSpaceFolders = dedupedChildren.filter(
      (c) =>
        !c.url &&
        !removedIds.has(c.id) &&
        c.id !== homeFolder!.id &&
        c.title.trim().toLowerCase() !== 'quick access' &&
        !isLegacyNamedQuickAccessTitle(c.title.trim().toLowerCase())
    );

    for (const spFolder of remainingSpaceFolders) {
      const spLower = spFolder.title.trim().toLowerCase();
      const matchingLegacyQa = dedupedChildren.filter(
        (c) =>
          !c.url &&
          !removedIds.has(c.id) &&
          c.title.trim().toLowerCase() === `quick access (${spLower})`
      );
      await ensureSpaceQuickAccessChild(spFolder, matchingLegacyQa, false, markLaterMutated);
      for (const mqa of matchingLegacyQa) {
        removedIds.add(mqa.id);
      }
    }

    // Clean up any leftover orphaned 'Quick Access (<Space>)' folders at root that had no space folder
    const leftoverQaFolders = dedupedChildren.filter(
      (c) =>
        !c.url &&
        !removedIds.has(c.id) &&
        isLegacyNamedQuickAccessTitle(c.title.trim().toLowerCase())
    );
    for (const orphanQa of leftoverQaFolders) {
      const lowerTitle = orphanQa.title.trim().toLowerCase();
      const spaceName = orphanQa.title.trim().slice('quick access ('.length, -1).trim();
      const hasItems = orphanQa.children && orphanQa.children.length > 0;
      if (hasItems && spaceName && lowerTitle !== 'quick access (work)' && lowerTitle !== 'quick access (personal)') {
        try {
          mutatedLater = true;
          const recoveredSpaceFolder = await withInternalMutation(() =>
            chrome.bookmarks.create({
              parentId: arcticSidebar.id,
              title: spaceName
            })
          );
          await ensureSpaceQuickAccessChild(recoveredSpaceFolder, [orphanQa], false, markLaterMutated);
          removedIds.add(orphanQa.id);
        } catch {
          // ignore
        }
      } else {
        try {
          mutatedLater = true;
          await withInternalMutation(() => chrome.bookmarks.removeTree(orphanQa.id));
          removedIds.add(orphanQa.id);
        } catch {
          // ignore
        }
      }
    }

    // Re-fetch sub-tree of Arctic Sidebar only when migrations/creations/removals actually mutated it
    const finalSubtree =
      mutatedLater || removedIds.size > 0
        ? (await chrome.bookmarks.getSubTree(arcticSidebar.id))[0]
        : dedupedSubtree;
    const finalHome =
      finalSubtree.children?.find((c) => c.id === homeFolder!.id) || homeFolder;
    const finalQa =
      finalHome.children?.find(
        (c) =>
          c.id === homeQuickAccess.id ||
          (!c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase())
      ) || homeQuickAccess;

    return {
      rootId: arcticSidebar.id,
      quickAccessId: finalQa.id,
      workspaceId: finalHome.id,
      arcticSidebarSubtree: finalSubtree,
      quickAccessSubtree: finalQa,
      homeSubtree: finalHome,
      isNewSidebar
    };
  };

  /**
   * Core function to reload bookmarks from Chrome
   */
  const loadBookmarks = useCallback(async (options?: { skipFolderListRefresh?: boolean }) => {
    if (isLoadingRef.current) {
      pendingReloadRef.current = true;
      if (!options?.skipFolderListRefresh) {
        pendingFolderListRefreshRef.current = true;
      }
      return;
    }
    isLoadingRef.current = true;
    const loadStartEpoch = spaceSelectEpochRef.current;

    try {
      // Read local settings and cross-machine synced space metadata in parallel
      const [settings, syncRaw] = await Promise.all([
        chrome.storage.local.get([
          'quickAccessFolderId',
          'workspaceFolderId',
          'spaces',
          'activeSpaceId',
          'spacesUpdatedAt',
          'tabSpaceByTabId'
        ]) as Promise<LocalSettings>,
        chrome.storage?.sync?.get
          ? chrome.storage.sync
              .get(['spaces', 'spacesUpdatedAt', 'activeSpaceId'])
              .catch(() => ({} as Record<string, unknown>))
          : Promise.resolve({} as Record<string, unknown>)
      ]);

      let currentSpaces: SpaceItem[] = Array.isArray(settings.spaces) ? [...settings.spaces] : [];
      const localSpacesUpdatedAt =
        typeof settings.spacesUpdatedAt === 'number' ? settings.spacesUpdatedAt : 0;
      const remoteSpaces = parseSyncedSpaces(syncRaw.spaces);
      const remoteSpacesUpdatedAt =
        typeof syncRaw.spacesUpdatedAt === 'number'
          ? syncRaw.spacesUpdatedAt
          : remoteSpaces.length > 0 && currentSpaces.length === 0
          ? 1
          : 0;
      const hasRemoteSyncUpdate =
        remoteSpaces.length > 0 &&
        (remoteSpacesUpdatedAt > localSpacesUpdatedAt ||
          (currentSpaces.length === 0 && localSpacesUpdatedAt === 0));

      let prevNameBySpaceId: Record<string, string> = {};
      let idRedirects: Record<string, string> = {};
      const prevNamesForSync: Record<string, string> = {};

      if (hasRemoteSyncUpdate) {
        const merged = mergeRemoteSyncedSpaces({
          localSpaces: currentSpaces,
          remoteSpaces
        });
        currentSpaces = merged.mergedSpaces;
        prevNameBySpaceId = merged.prevNameBySpaceId;
        idRedirects = merged.idRedirects;
      }

      const activeSpaceNamesLower = new Set<string>();
      for (const s of currentSpaces) {
        if (s.name.trim()) activeSpaceNamesLower.add(s.name.trim().toLowerCase());
      }
      for (const rs of remoteSpaces) {
        if (rs.name.trim()) activeSpaceNamesLower.add(rs.name.trim().toLowerCase());
        if (rs.prevName?.trim()) activeSpaceNamesLower.add(rs.prevName.trim().toLowerCase());
      }

      const homeEntry = currentSpaces.find(
        (s) =>
          s.id === 'home' ||
          s.name.trim().toLowerCase() === 'home' ||
          s.name.trim().toLowerCase() === 'workspace'
      );
      const knownHomeFolderId = settings.workspaceFolderId || homeEntry?.folderId;
      const knownHomeName = homeEntry?.name?.trim();

      const defaultIds = await withArcticInitLock(() =>
        ensureDefaultFolders(activeSpaceNamesLower, knownHomeFolderId, knownHomeName)
      );
      const homeFolderId = settings.workspaceFolderId || defaultIds.workspaceId;
      const children = defaultIds.arcticSidebarSubtree.children || [];

      // Ensure home space is present and valid, and automatically discover any Space folders under Arctic root
      let hasHome = false;
      const ensuredSpaces: SpaceItem[] = [];
      const seenSpaceIds = new Set<string>();
      const seenSpaceNamesLower = new Set<string>();
      const seenFolderIds = new Set<string>();

      for (const s of currentSpaces) {
        let updated = { ...s };
        if (s.id === 'home' || s.name.toLowerCase() === 'home' || s.name.toLowerCase() === 'workspace') {
          if (hasHome) continue; // deduplicate multiple home entries
          hasHome = true;
          const trimmedHomeName = s.name.trim();
          let resolvedHomeName =
            s.id === 'home' && trimmedHomeName && trimmedHomeName.toLowerCase() !== 'workspace'
              ? trimmedHomeName
              : 'Home';

          const homeInArctic = children.find((c) => !c.url && c.id === homeFolderId);
          if (homeInArctic) {
            const folderTitle = homeInArctic.title.trim();
            if (hasRemoteSyncUpdate) {
              if (folderTitle !== resolvedHomeName) {
                try {
                  await withInternalMutation(() =>
                    chrome.bookmarks.update(homeInArctic.id, { title: resolvedHomeName })
                  );
                  homeInArctic.title = resolvedHomeName;
                  if (defaultIds.homeSubtree?.id === homeInArctic.id) {
                    defaultIds.homeSubtree.title = resolvedHomeName;
                  }
                } catch {
                  // ignore
                }
              }
            } else if (folderTitle && folderTitle.toLowerCase() !== 'workspace') {
              if (folderTitle !== resolvedHomeName) {
                prevNamesForSync.home = resolvedHomeName;
              }
              resolvedHomeName = folderTitle;
            }
          }

          const resolvedHomeQaId = settings.quickAccessFolderId || defaultIds.quickAccessId;
          updated = {
            ...updated,
            id: 'home',
            name: resolvedHomeName,
            folderId: homeFolderId,
            icon: updated.icon || 'home',
            quickAccessFolderId: resolvedHomeQaId
          };
          seenSpaceIds.add('home');
          seenSpaceNamesLower.add('home');
          seenSpaceNamesLower.add(resolvedHomeName.toLowerCase());
          seenFolderIds.add(homeFolderId);
          seenFolderIds.add(defaultIds.workspaceId);
          ensuredSpaces.push(updated);
        } else {
          // Ensure unique space ID
          if (seenSpaceIds.has(updated.id)) {
            updated.id = `space-${updated.folderId || Date.now()}-${ensuredSpaces.length}`;
          }

          // Reconcile folderId with actual bookmark tree while respecting custom external folders
          const prevNameLower = prevNameBySpaceId[updated.id]?.trim().toLowerCase();
          const matchingFolders = children.filter((c) => {
            if (c.url || seenFolderIds.has(c.id)) return false;
            const cLower = c.title.trim().toLowerCase();
            return (
              cLower === updated.name.trim().toLowerCase() ||
              (Boolean(prevNameLower) && cLower === prevNameLower)
            );
          });
          const inArcticById = updated.folderId
            ? children.find((c) => !c.url && c.id === updated.folderId)
            : undefined;
          let primaryFolder: chrome.bookmarks.BookmarkTreeNode | undefined;

          if (inArcticById) {
            primaryFolder = inArcticById;
            const folderTitle = inArcticById.title.trim();
            if (hasRemoteSyncUpdate) {
              if (folderTitle !== updated.name.trim()) {
                try {
                  await withInternalMutation(() =>
                    chrome.bookmarks.update(inArcticById.id, { title: updated.name.trim() })
                  );
                  inArcticById.title = updated.name.trim();
                } catch {
                  // ignore
                }
              }
            } else if (folderTitle && folderTitle !== updated.name) {
              prevNamesForSync[updated.id] = updated.name;
              updated.name = folderTitle;
            }

            // Merge any duplicate folders of the same space name under Arctic into primaryFolder
            for (const dup of matchingFolders) {
              if (dup.id === primaryFolder.id) continue;
              try {
                await mergeAndRemoveFolder(primaryFolder, dup);
              } catch {
                // ignore
              }
            }
          } else {
            let customExternalFolder: chrome.bookmarks.BookmarkTreeNode | undefined;
            if (updated.folderId) {
              try {
                const sub = await chrome.bookmarks.getSubTree(updated.folderId);
                if (sub && sub.length > 0 && !sub[0].url) {
                  customExternalFolder = sub[0];
                }
              } catch {
                customExternalFolder = undefined;
              }
            }

            if (customExternalFolder) {
              primaryFolder = customExternalFolder;
            } else if (matchingFolders.length > 0) {
              primaryFolder = matchingFolders[0];
              updated.folderId = primaryFolder.id;

              if (hasRemoteSyncUpdate && primaryFolder.title.trim() !== updated.name.trim()) {
                try {
                  await withInternalMutation(() =>
                    chrome.bookmarks.update(primaryFolder!.id, { title: updated.name.trim() })
                  );
                  primaryFolder.title = updated.name.trim();
                } catch {
                  // ignore
                }
              }

              for (const dup of matchingFolders) {
                if (dup.id === primaryFolder.id) continue;
                try {
                  await mergeAndRemoveFolder(primaryFolder, dup);
                } catch {
                  // ignore
                }
              }
            } else if (hasRemoteSyncUpdate) {
              try {
                const createdFolder = await withInternalMutation(() =>
                  chrome.bookmarks.create({
                    parentId: defaultIds.rootId,
                    title: updated.name.trim()
                  })
                );
                const createdQa = await ensureSpaceQuickAccessChild(createdFolder, [], false);
                primaryFolder = { ...createdFolder, children: [createdQa] };
                updated.folderId = createdFolder.id;
                updated.quickAccessFolderId = createdQa.id;
                children.push(primaryFolder);
              } catch {
                continue;
              }
            } else {
              // Stale space entry whose bookmark folder was already deleted — skip it!
              continue;
            }
          }

          // Preserve a valid custom Quick Access folder if configured; otherwise use '<Space> / Quick Access'
          let hasValidStoredQa = false;
          if (updated.quickAccessFolderId) {
            const directQa = primaryFolder?.children?.find(
              (c) => !c.url && c.id === updated.quickAccessFolderId
            );
            if (directQa) {
              hasValidStoredQa = true;
            } else if (updated.quickAccessFolderId !== defaultIds.quickAccessId) {
              try {
                const subQa = await chrome.bookmarks.getSubTree(updated.quickAccessFolderId);
                if (subQa && subQa.length > 0 && !subQa[0].url) {
                  hasValidStoredQa = true;
                }
              } catch {
                hasValidStoredQa = false;
              }
            }
          }

          if (!hasValidStoredQa) {
            const qaChild = primaryFolder?.children?.find(
              (c) => !c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()
            );
            if (qaChild) {
              updated.quickAccessFolderId = qaChild.id;
            } else if (primaryFolder) {
              try {
                const ensuredQa = await ensureSpaceQuickAccessChild(primaryFolder, [], false);
                updated.quickAccessFolderId = ensuredQa.id;
              } catch {
                updated.quickAccessFolderId = defaultIds.quickAccessId;
              }
            }
          }

          seenSpaceIds.add(updated.id);
          seenSpaceNamesLower.add(updated.name.trim().toLowerCase());
          if (updated.folderId) {
            seenFolderIds.add(updated.folderId);
          }
          ensuredSpaces.push(updated);
        }
      }

      if (!hasHome) {
        const homeInArctic = children.find((c) => !c.url && c.id === homeFolderId);
        const homeTitle = homeInArctic?.title?.trim();
        const initialHomeName =
          homeTitle && homeTitle.toLowerCase() !== 'workspace' ? homeTitle : 'Home';
        ensuredSpaces.unshift({
          id: 'home',
          name: initialHomeName,
          folderId: homeFolderId,
          icon: 'home',
          quickAccessFolderId: settings.quickAccessFolderId || defaultIds.quickAccessId
        });
        seenSpaceIds.add('home');
        seenSpaceNamesLower.add('home');
        seenSpaceNamesLower.add(initialHomeName.toLowerCase());
        seenFolderIds.add(homeFolderId);
        seenFolderIds.add(defaultIds.workspaceId);
      }

      // Automatically discover any non-Home space folders present under Arctic root
      for (const child of children) {
        if (child.url) continue;
        const trimmedTitle = child.title.trim() || 'Untitled';
        const lower = trimmedTitle.toLowerCase();
        if (
          lower === 'home' ||
          lower === 'workspace' ||
          lower === 'quick access' ||
          isLegacyNamedQuickAccessTitle(lower) ||
          seenFolderIds.has(child.id) ||
          seenSpaceNamesLower.has(lower)
        ) {
          continue;
        }

        const qaChild = child.children?.find(
          (c) => !c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()
        );
        let qaId = qaChild?.id;
        if (!qaId) {
          try {
            const ensuredQa = await ensureSpaceQuickAccessChild(child, [], false);
            qaId = ensuredQa.id;
          } catch {
            qaId = defaultIds.quickAccessId;
          }
        }

        const discoveredId = seenSpaceIds.has(`space-${child.id}`)
          ? `space-${child.id}-${ensuredSpaces.length}`
          : `space-${child.id}`;

        seenSpaceIds.add(discoveredId);
        seenSpaceNamesLower.add(lower);
        seenFolderIds.add(child.id);
        ensuredSpaces.push({
          id: discoveredId,
          name: trimmedTitle,
          folderId: child.id,
          icon: inferSpaceIcon(trimmedTitle),
          quickAccessFolderId: qaId
        });
      }

      currentSpaces = ensuredSpaces;

      // Respect any user space switch that happened while this loadBookmarks() was mid-flight
      const consumedEpoch = spaceSelectEpochRef.current;
      const inFlightSelectedSpaceId =
        consumedEpoch !== loadStartEpoch && pendingSelectedSpaceIdRef.current
          ? idRedirects[pendingSelectedSpaceIdRef.current] || pendingSelectedSpaceIdRef.current
          : undefined;

      const preferredActiveId =
        inFlightSelectedSpaceId ||
        (settings.activeSpaceId && (idRedirects[settings.activeSpaceId] || settings.activeSpaceId)) ||
        (typeof syncRaw.activeSpaceId === 'string' ? syncRaw.activeSpaceId : undefined);
      const currentActiveSpaceId =
        preferredActiveId && currentSpaces.some((s) => s.id === preferredActiveId)
          ? preferredActiveId
          : currentSpaces[0].id;

      const activeSpaceIdx = currentSpaces.findIndex((s) => s.id === currentActiveSpaceId);
      const activeSpace = activeSpaceIdx !== -1 ? currentSpaces[activeSpaceIdx] : currentSpaces[0];

      let workspaceId = activeSpace.folderId || homeFolderId;
      let activeQaId =
        activeSpace.id === 'home' && settings.quickAccessFolderId
          ? settings.quickAccessFolderId
          : activeSpace.quickAccessFolderId || defaultIds.quickAccessId;

      // Load Quick Access & active Space sub-trees BEFORE persisting/committing activeFolderIds
      // so deleted custom folder IDs are repaired cleanly in both state and storage.
      const wsInArctic = children.find((c) => !c.url && c.id === workspaceId);
      const qaInArctic =
        wsInArctic?.children?.find((c) => !c.url && c.id === activeQaId) ||
        children.find((c) => !c.url && c.id === activeQaId);

      let resolvedQaNode: chrome.bookmarks.BookmarkTreeNode | null = null;
      if (activeQaId === defaultIds.quickAccessId && defaultIds.quickAccessSubtree) {
        resolvedQaNode = defaultIds.quickAccessSubtree;
      } else if (qaInArctic) {
        resolvedQaNode = qaInArctic;
      } else {
        try {
          const [qa] = await chrome.bookmarks.getSubTree(activeQaId);
          resolvedQaNode = qa;
        } catch (err) {
          console.warn('[Arctic] Quick Access folder not found, falling back to default:', err);
          resolvedQaNode = defaultIds.quickAccessSubtree;
          activeQaId = defaultIds.quickAccessId;
          const targetIdx = activeSpaceIdx !== -1 ? activeSpaceIdx : 0;
          currentSpaces = currentSpaces.map((sp, idx) =>
            idx === targetIdx ? { ...sp, quickAccessFolderId: defaultIds.quickAccessId } : sp
          );
          if (activeSpace.id === 'home') {
            await withInternalMutation(() => chrome.storage.local.remove('quickAccessFolderId'));
          }
        }
      }
      if (resolvedQaNode && deletingNodeIdsRef.current.size > 0) {
        resolvedQaNode = pruneIdsFromBookmarkNode(resolvedQaNode, deletingNodeIdsRef.current);
      }
      if (resolvedQaNode) {
        resolvedQaNode = stampBookmarkTreeIndices(resolvedQaNode);
      }

      let resolvedWsNode: chrome.bookmarks.BookmarkTreeNode | null = null;
      if (workspaceId === defaultIds.workspaceId && defaultIds.homeSubtree) {
        resolvedWsNode = defaultIds.homeSubtree;
      } else if (wsInArctic) {
        resolvedWsNode = wsInArctic;
      } else {
        try {
          const [ws] = await chrome.bookmarks.getSubTree(workspaceId);
          resolvedWsNode = ws;
        } catch (err) {
          console.warn('[Arctic] Space folder not found, falling back to default Home:', err);
          resolvedWsNode = defaultIds.homeSubtree;
          workspaceId = defaultIds.workspaceId;
          const targetIdx = activeSpaceIdx !== -1 ? activeSpaceIdx : 0;
          currentSpaces = currentSpaces.map((sp, idx) =>
            idx === targetIdx ? { ...sp, folderId: defaultIds.workspaceId } : sp
          );
          if (activeSpace.id === 'home') {
            await withInternalMutation(() => chrome.storage.local.remove('workspaceFolderId'));
          }
        }
      }
      if (resolvedWsNode && deletingNodeIdsRef.current.size > 0) {
        resolvedWsNode = pruneIdsFromBookmarkNode(resolvedWsNode, deletingNodeIdsRef.current);
      }
      if (resolvedWsNode) {
        resolvedWsNode = stampBookmarkTreeIndices(resolvedWsNode);
      }

      let extraLocalFields: Record<string, unknown> | undefined;
      if (Object.keys(idRedirects).length > 0 && settings.tabSpaceByTabId) {
        const updatedTabSpaces = { ...settings.tabSpaceByTabId };
        let changedTabSpaces = false;
        for (const [tabIdKey, spId] of Object.entries(updatedTabSpaces)) {
          if (idRedirects[spId]) {
            updatedTabSpaces[Number(tabIdKey)] = idRedirects[spId];
            changedTabSpaces = true;
          }
        }
        if (changedTabSpaces) {
          extraLocalFields = { tabSpaceByTabId: updatedTabSpaces };
        }
      }

      const nextSyncedSpaces = toSyncedSpaces(currentSpaces, prevNamesForSync);
      const remoteMatchesCurrent =
        remoteSpaces.length > 0 &&
        typeof syncRaw.spacesUpdatedAt === 'number' &&
        areSyncedSpacesEqual(remoteSpaces, nextSyncedSpaces);

      const localChanged =
        !areSpacesEqual(settings.spaces, currentSpaces) ||
        settings.activeSpaceId !== currentActiveSpaceId ||
        Boolean(extraLocalFields) ||
        (hasRemoteSyncUpdate && localSpacesUpdatedAt < remoteSpacesUpdatedAt);

      // Persist spaces to storage.local (and only push to storage.sync when synced metadata differs, avoiding cross-machine echo loops)
      if (localChanged || !remoteMatchesCurrent) {
        // Avoid overwriting a newer activeSpaceId selected while this load was running
        const activeIdToPersist =
          spaceSelectEpochRef.current === consumedEpoch ? currentActiveSpaceId : undefined;
        await persistSpaces(currentSpaces, activeIdToPersist, {
          syncRemote: !remoteMatchesCurrent,
          prevNamesById: Object.keys(prevNamesForSync).length > 0 ? prevNamesForSync : undefined,
          spacesUpdatedAt:
            remoteMatchesCurrent && remoteSpacesUpdatedAt > 0
              ? remoteSpacesUpdatedAt
              : hasRemoteSyncUpdate && !remoteMatchesCurrent
              ? nextMonotonicSpacesTimestamp(localSpacesUpdatedAt, remoteSpacesUpdatedAt)
              : undefined,
          extraLocalFields
        });
      }

      if (spaceSelectEpochRef.current === consumedEpoch) {
        pendingSelectedSpaceIdRef.current = null;
      }

      if (!isMountedRef.current) return;

      const nextFolderIds = {
        quickAccessId: activeQaId,
        workspaceId,
        defaultRootId: defaultIds.rootId
      };
      const prevFolderIds = activeFolderIdsRef.current;
      const folderIdsUnchanged =
        prevFolderIds.quickAccessId === nextFolderIds.quickAccessId &&
        prevFolderIds.workspaceId === nextFolderIds.workspaceId &&
        prevFolderIds.defaultRootId === nextFolderIds.defaultRootId;

      spacesRef.current = currentSpaces;
      activeSpaceIdRef.current = currentActiveSpaceId;
      activeFolderIdsRef.current = folderIdsUnchanged ? prevFolderIds : nextFolderIds;
      setSpaces((prev) => (areSpacesEqual(prev, currentSpaces) ? prev : currentSpaces));
      setActiveSpaceId(currentActiveSpaceId);
      setActiveFolderIds((prev) =>
        prev.quickAccessId === nextFolderIds.quickAccessId &&
        prev.workspaceId === nextFolderIds.workspaceId &&
        prev.defaultRootId === nextFolderIds.defaultRootId
          ? prev
          : nextFolderIds
      );

      setQuickAccessNode((prev) => reuseUnchangedBookmarkNode(prev, resolvedQaNode));
      setWorkspaceNode((prev) => reuseUnchangedBookmarkNode(prev, resolvedWsNode));

      // Assemble bookmark subtrees across ALL Spaces (active space first, then all other spaces)
      const combinedSpaceNodes: chrome.bookmarks.BookmarkTreeNode[] = [];
      const seenNodeIds = new Set<string>();
      const pushSpaceNode = (n?: chrome.bookmarks.BookmarkTreeNode | null) => {
        const filtered =
          n && deletingNodeIdsRef.current.size > 0
            ? pruneIdsFromBookmarkNode(n, deletingNodeIdsRef.current)
            : n;
        if (filtered && !seenNodeIds.has(filtered.id)) {
          seenNodeIds.add(filtered.id);
          combinedSpaceNodes.push(stampBookmarkTreeIndices(filtered));
        }
      };

      pushSpaceNode(resolvedQaNode);
      pushSpaceNode(resolvedWsNode);

      for (const sp of currentSpaces) {
        const rootSpaceNode = sp.folderId
          ? children.find((c) => c.id === sp.folderId)
          : undefined;
        const nestedQaNode =
          sp.quickAccessFolderId && rootSpaceNode?.children
            ? rootSpaceNode.children.find((c) => c.id === sp.quickAccessFolderId)
            : undefined;

        if (sp.quickAccessFolderId && !seenNodeIds.has(sp.quickAccessFolderId)) {
          if (nestedQaNode) {
            pushSpaceNode(nestedQaNode);
          } else {
            try {
              const [qaSub] = await chrome.bookmarks.getSubTree(sp.quickAccessFolderId);
              pushSpaceNode(qaSub);
            } catch {
              // ignore missing folder
            }
          }
        }

        if (sp.folderId && !seenNodeIds.has(sp.folderId)) {
          if (rootSpaceNode) {
            pushSpaceNode(rootSpaceNode);
          } else {
            try {
              const [spSub] = await chrome.bookmarks.getSubTree(sp.folderId);
              pushSpaceNode(spSub);
            } catch {
              // ignore missing folder
            }
          }
        }
      }

      if (!isMountedRef.current) return;
      const prevAllNodes = allSpaceBookmarkNodesRef.current;
      const prevAllById = new Map<string, chrome.bookmarks.BookmarkTreeNode>();
      for (const n of prevAllNodes) {
        prevAllById.set(n.id, n);
      }
      let allNodesIdentical = prevAllNodes.length === combinedSpaceNodes.length;
      const reconciledAllNodes = combinedSpaceNodes.map((node, idx) => {
        const reconciled = reuseUnchangedBookmarkNode(prevAllById.get(node.id) || null, node)!;
        if (allNodesIdentical && prevAllNodes[idx] !== reconciled) {
          allNodesIdentical = false;
        }
        return reconciled;
      });
      const finalAllNodes = allNodesIdentical ? prevAllNodes : reconciledAllNodes;
      allSpaceBookmarkNodesRef.current = finalAllNodes;
      setAllSpaceBookmarkNodes(finalAllNodes);

      if (enableBootstrap) {
        persistSidebarBootstrap({
          spaces: currentSpaces,
          activeSpaceId: currentActiveSpaceId,
          activeFolderIds: activeFolderIdsRef.current,
          quickAccessNode: resolvedQaNode,
          workspaceNode: resolvedWsNode
        });
      }

      // Unblock UI immediately before loading full bookmark folder dropdown options in background
      setLoading(false);

      // Asynchronously load all folders for Settings dropdown selection (skip in Side Panel where folder dropdowns are unused, and skip when only switching spaces)
      if (includeAllFolders && (!options?.skipFolderListRefresh || allFoldersRef.current.length === 0)) {
        const reqId = ++folderListReqIdRef.current;
        chrome.bookmarks
          .getTree()
          .then((fullTree) => {
            if (isMountedRef.current && reqId === folderListReqIdRef.current) {
              setAllFolders(collectFolderOptions(fullTree));
            }
          })
          .catch((err) => {
            console.warn('[Arctic] Could not load full folder list:', err);
          });
      }
    } catch (err) {
      console.error('[Arctic] Error loading bookmarks:', err);
    } finally {
      isLoadingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
      if (pendingReloadRef.current && isMountedRef.current) {
        const needsFolderList = pendingFolderListRefreshRef.current;
        pendingReloadRef.current = false;
        pendingFolderListRefreshRef.current = false;
        void loadBookmarks({ skipFolderListRefresh: !needsFolderList });
      }
    }
  }, [enableBootstrap, includeAllFolders, persistSpaces, withInternalMutation]);

  // Switch active Space (updates activeSpaceId, activeFolderIds, quickAccessNode, and workspaceNode
  // synchronously in one atomic React batch whenever cached in memory to prevent torn intermediate frames)
  const selectSpace = useCallback(
    async (spaceId: string) => {
      const myEpoch = ++spaceSelectEpochRef.current;
      pendingSelectedSpaceIdRef.current = spaceId;

      const targetSpace = spacesRef.current.find((s) => s.id === spaceId);
      const snapshotNodes = allSpaceBookmarkNodesRef.current;
      const targetWsId = targetSpace?.folderId || null;
      const targetQaId = targetSpace?.quickAccessFolderId || null;

      const cachedWsNode = targetWsId
        ? snapshotNodes.find((n) => n.id === targetWsId) ??
          findNodeInTrees(treesSnapshotRef.current, targetWsId)
        : null;
      const cachedQaNode = targetQaId
        ? snapshotNodes.find((n) => n.id === targetQaId) ??
          findNodeInTrees(treesSnapshotRef.current, targetQaId)
        : null;

      const hasCachedNodes =
        Boolean(targetSpace) && Boolean(cachedWsNode) && (!targetQaId || Boolean(cachedQaNode));
      const hasCompleteCache = hasCachedNodes && !isLoadingRef.current;

      if (hasCachedNodes && targetSpace) {
        const nextFolderIds = {
          quickAccessId: targetQaId || activeFolderIdsRef.current.quickAccessId,
          workspaceId: targetWsId || activeFolderIdsRef.current.workspaceId,
          defaultRootId: activeFolderIdsRef.current.defaultRootId
        };
        const reorderedAllNodes: chrome.bookmarks.BookmarkTreeNode[] = [];
        const seenIds = new Set<string>();
        const pushIfUnseen = (node: chrome.bookmarks.BookmarkTreeNode | null | undefined) => {
          if (node && !seenIds.has(node.id)) {
            seenIds.add(node.id);
            reorderedAllNodes.push(node);
          }
        };
        pushIfUnseen(cachedQaNode);
        pushIfUnseen(cachedWsNode);
        for (const node of snapshotNodes) {
          pushIfUnseen(node);
        }

        activeSpaceIdRef.current = spaceId;
        activeFolderIdsRef.current = nextFolderIds;
        allSpaceBookmarkNodesRef.current = reorderedAllNodes;
        setActiveSpaceId(spaceId);
        setActiveFolderIds(nextFolderIds);
        setQuickAccessNode(cachedQaNode);
        setWorkspaceNode(cachedWsNode);
        setAllSpaceBookmarkNodes(reorderedAllNodes);
        if (enableBootstrap) {
          persistSidebarBootstrap({
            activeSpaceId: spaceId,
            activeFolderIds: nextFolderIds,
            quickAccessNode: cachedQaNode,
            workspaceNode: cachedWsNode
          });
        }
      } else {
        activeSpaceIdRef.current = spaceId;
      }

      if (spaceSelectEpochRef.current === myEpoch) {
        await withInternalMutation(() => chrome.storage.local.set({ activeSpaceId: spaceId }));
      }

      if (!hasCompleteCache) {
        await loadBookmarks({ skipFolderListRefresh: true });
      } else if (spaceSelectEpochRef.current === myEpoch) {
        pendingSelectedSpaceIdRef.current = null;
      }
    },
    [enableBootstrap, loadBookmarks, withInternalMutation]
  );

  // Create a new Space (reuses or merges any existing folder with the same name under Arctic root, or creates a new one)
  const createSpace = useCallback(
    async (name: string, icon: string = 'folder', existingFolderId?: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const trimmedLower = trimmed.toLowerCase();

      const preStored = (await chrome.storage.local.get(['spaces'])) as LocalSettings;
      const preSpaces =
        Array.isArray(preStored.spaces) && preStored.spaces.length > 0
          ? preStored.spaces
          : spacesRef.current;

      // If the requested name matches the built-in Home space, switch to it instead of duplicating its folder
      const existingHome = preSpaces.find((s) => s.id === 'home');
      if (existingHome && existingHome.name.trim().toLowerCase() === trimmedLower) {
        await selectSpace('home');
        return;
      }

      // Disallow reserved structural names ('Quick Access', 'Quick Access (...)', 'Workspace', or 'Home' when Home was renamed)
      if (isReservedSpaceName(trimmed, { allowHome: false })) {
        return;
      }

      beginInternalMutation();
      try {
        let parentId = activeFolderIdsRef.current.defaultRootId;
        if (!parentId) {
          const ensured = await withArcticInitLock(() => ensureDefaultFolders());
          parentId = ensured.rootId;
        }
        const activeQaId = activeFolderIdsRef.current.quickAccessId;
        const targetQaTitle = `Quick Access (${trimmed})`;
        const targetQaLower = targetQaTitle.toLowerCase();

        // Check existing children under Arctic root to reuse/merge any folder with the same space name
        let rootChildren: chrome.bookmarks.BookmarkTreeNode[] = [];
        try {
          rootChildren = await chrome.bookmarks.getChildren(parentId);
        } catch {
          rootChildren = [];
        }

        let folderId = existingFolderId;
        if (!folderId) {
          const matchingFolders = rootChildren.filter(
            (c) => !c.url && c.title.trim().toLowerCase() === trimmedLower
          );
          if (matchingFolders.length > 0) {
            folderId = matchingFolders[0].id;
            // If duplicate folders with the same name exist (e.g. from prior reinstalls), recursively merge them
            for (let i = 1; i < matchingFolders.length; i++) {
              try {
                await mergeAndRemoveFolder(matchingFolders[0], matchingFolders[i]);
              } catch {
                // ignore
              }
            }
          } else {
            const newFolder = await chrome.bookmarks.create({
              parentId,
              title: trimmed
            });
            folderId = newFolder.id;
          }
        }

        // Ensure space-specific Quick Access subfolder exists directly inside the space folder (<Space> / Quick Access)
        let qaFolderId: string;
        try {
          const [spaceSubtree] = await chrome.bookmarks.getSubTree(folderId);
          const legacyQaFolders = rootChildren.filter(
            (c) =>
              !c.url &&
              c.id !== activeQaId &&
              c.title.toLowerCase() === targetQaLower
          );
          const ensuredQa = await ensureSpaceQuickAccessChild(
            spaceSubtree || { id: folderId, title: trimmed },
            legacyQaFolders,
            false
          );
          qaFolderId = ensuredQa.id;
        } catch {
          qaFolderId = activeQaId || parentId;
        }

        const stored = (await chrome.storage.local.get(['spaces'])) as LocalSettings;
        const baseSpaces =
          Array.isArray(stored.spaces) && stored.spaces.length > 0
            ? stored.spaces
            : spacesRef.current;

        const existingSpaceIdx = baseSpaces.findIndex(
          (s) => s.name.trim().toLowerCase() === trimmedLower && s.id !== 'home'
        );

        let updatedSpaces: SpaceItem[];
        let targetSpaceId: string;

        if (existingSpaceIdx !== -1) {
          targetSpaceId = baseSpaces[existingSpaceIdx].id;
          updatedSpaces = baseSpaces.map((s, idx) =>
            idx === existingSpaceIdx
              ? { ...s, name: trimmed, folderId: folderId!, icon, quickAccessFolderId: qaFolderId }
              : s
          );
        } else {
          targetSpaceId = `space-${Date.now()}`;
          const newSpace: SpaceItem = {
            id: targetSpaceId,
            name: trimmed,
            folderId,
            icon,
            quickAccessFolderId: qaFolderId
          };
          updatedSpaces = [...baseSpaces, newSpace];
        }

        await persistSpaces(updatedSpaces, targetSpaceId);
      } finally {
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, persistSpaces, loadBookmarks, selectSpace]
  );

  // Rename a Space
  const renameSpace = useCallback(
    async (spaceId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      if (isReservedSpaceName(trimmed, { allowHome: spaceId === 'home' })) return;

      beginInternalMutation();
      let didUpdate = false;
      try {
        const stored = (await chrome.storage.local.get(['spaces'])) as LocalSettings;
        const baseSpaces =
          Array.isArray(stored.spaces) && stored.spaces.length > 0
            ? stored.spaces
            : spacesRef.current;
        const target =
          baseSpaces.find((s) => s.id === spaceId) ||
          spacesRef.current.find((s) => s.id === spaceId);
        if (!target || target.name === trimmed) return;

        // Prevent renaming to collide with another existing Space (which would trigger destructive folder merge)
        const trimmedLower = trimmed.toLowerCase();
        if (
          baseSpaces.some(
            (s) => s.id !== spaceId && s.name.trim().toLowerCase() === trimmedLower
          )
        ) {
          return;
        }

        const previousName = target.name;
        if (target.folderId) {
          try {
            const defaultRootId = activeFolderIdsRef.current.defaultRootId;
            let shouldRenameBookmarkFolder = true;
            if (defaultRootId) {
              const folderNode = await getShallowBookmarkNode(target.folderId);
              if (folderNode?.parentId && folderNode.parentId !== defaultRootId) {
                shouldRenameBookmarkFolder = false;
              }
            }
            if (shouldRenameBookmarkFolder) {
              await chrome.bookmarks.update(target.folderId, { title: trimmed });
            }
          } catch {
            // ignore if bookmark folder cannot be updated
          }
        }
        const updated = baseSpaces.map((s) => (s.id === spaceId ? { ...s, name: trimmed } : s));
        await persistSpaces(
          updated,
          undefined,
          previousName && previousName !== trimmed
            ? { prevNamesById: { [spaceId]: previousName } }
            : undefined
        );
        didUpdate = true;
      } finally {
        endInternalMutation();
      }
      if (didUpdate) {
        await loadBookmarks();
      }
    },
    [beginInternalMutation, endInternalMutation, persistSpaces, loadBookmarks]
  );

  // Delete a Space (keeps at least 1 space and cleans up persisted tab bindings)
  const deleteSpace = useCallback(
    async (spaceId: string) => {
      if (spaceId === 'home') return;
      const stored = (await chrome.storage.local.get([
        'spaces',
        'activeSpaceId',
        'tabSpaceByTabId'
      ])) as LocalSettings;
      const baseSpaces =
        Array.isArray(stored.spaces) && stored.spaces.length > 0
          ? stored.spaces
          : spacesRef.current;
      if (baseSpaces.length <= 1) return;

      beginInternalMutation();
      const folderIdsToPrune = new Set<string>();
      try {
        const target =
          baseSpaces.find((s) => s.id === spaceId) ||
          spacesRef.current.find((s) => s.id === spaceId);
        const homeId = baseSpaces.find((s) => s.id === 'home')?.folderId;
        const homeQaId = baseSpaces.find((s) => s.id === 'home')?.quickAccessFolderId;
        const defaultRootId = activeFolderIdsRef.current.defaultRootId;

        if (target && target.id !== 'home') {
          const removedIds = new Set<string>();
          const bookmarkIdsToClean = new Set<string>();

          const collectAndRemoveTree = async (folderId: string) => {
            const { bookmarkIds, folderIds } = await collectSubtreeIds(folderId);
            for (const bId of bookmarkIds) {
              bookmarkIdsToClean.add(bId);
            }
            for (const fId of folderIds) {
              folderIdsToPrune.add(fId);
            }
            try {
              await chrome.bookmarks.removeTree(folderId);
              removedIds.add(folderId);
            } catch {
              // ignore
            }
          };

          const isSpaceFolderInArctic = Boolean(
            target.folderId &&
              target.folderId !== homeId &&
              (await isFolderOwnedByArctic(target.folderId, defaultRootId))
          );

          if (
            target.quickAccessFolderId &&
            target.quickAccessFolderId !== homeQaId &&
            (await isFolderOwnedByArctic(
              target.quickAccessFolderId,
              defaultRootId,
              isSpaceFolderInArctic ? target.folderId : undefined
            ))
          ) {
            await collectAndRemoveTree(target.quickAccessFolderId);
          }
          if (isSpaceFolderInArctic && target.folderId) {
            await collectAndRemoveTree(target.folderId);
          }

          // Also clean up any matching folder by title under the Arctic root in case folderId was stale
          if (defaultRootId && isSpaceFolderInArctic) {
            try {
              const rootChildren = await chrome.bookmarks.getChildren(defaultRootId);
              const targetTitleLower = target.name.toLowerCase();
              const targetQaTitleLower = `quick access (${targetTitleLower})`;
              for (const child of rootChildren) {
                if (child.url || removedIds.has(child.id)) continue;
                const cLower = child.title.toLowerCase();
                if (
                  (cLower === targetTitleLower || cLower === targetQaTitleLower) &&
                  child.id !== homeId &&
                  child.id !== homeQaId
                ) {
                  await collectAndRemoveTree(child.id);
                }
              }
            } catch {
              // ignore
            }
          }

          if (bookmarkIdsToClean.size > 0) {
            await removePersistedBindings(Array.from(bookmarkIdsToClean));
          }
        }

        const removedSpaceIds = new Set<string>([spaceId]);
        if (target && target.id !== 'home') {
          const targetNameLower = target.name.toLowerCase();
          for (const s of baseSpaces) {
            if (s.id !== 'home' && s.name.toLowerCase() === targetNameLower) {
              removedSpaceIds.add(s.id);
            }
          }
        }

        const updated = baseSpaces.filter((s) => !removedSpaceIds.has(s.id));
        const finalSpaces =
          updated.length > 0
            ? updated
            : [baseSpaces.find((s) => s.id === 'home') || baseSpaces[0]];
        const currentAct = stored.activeSpaceId || activeSpaceIdRef.current;
        const nextActive =
          finalSpaces.some((s) => s.id === currentAct) ? currentAct : finalSpaces[0].id;

        let extraLocalFields: Record<string, unknown> | undefined;
        if (stored.tabSpaceByTabId) {
          const updatedTabSpaces = { ...stored.tabSpaceByTabId };
          let changedTabSpaces = false;
          for (const [tabIdKey, spId] of Object.entries(updatedTabSpaces)) {
            if (removedSpaceIds.has(spId)) {
              updatedTabSpaces[Number(tabIdKey)] = nextActive;
              changedTabSpaces = true;
            }
          }
          if (changedTabSpaces) {
            extraLocalFields = { tabSpaceByTabId: updatedTabSpaces };
          }
        }

        setSpaces(finalSpaces);
        setActiveSpaceId(nextActive);
        await persistSpaces(finalSpaces, nextActive, { extraLocalFields });
      } finally {
        endInternalMutation();
      }
      if (folderIdsToPrune.size > 0) {
        pruneCollapsedFolderIds(Array.from(folderIdsToPrune));
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, persistSpaces, pruneCollapsedFolderIds, loadBookmarks]
  );

  // Set custom folder IDs (scoped strictly to the active space; only update legacy global Home keys when editing Home)
  const setQuickAccessFolderId = useCallback(
    async (id: string) => {
      beginInternalMutation();
      try {
        const stored = (await chrome.storage.local.get(['spaces', 'activeSpaceId'])) as LocalSettings;
        const baseSpaces =
          Array.isArray(stored.spaces) && stored.spaces.length > 0
            ? stored.spaces
            : spacesRef.current;
        const curActiveSpaceId = stored.activeSpaceId || activeSpaceIdRef.current;
        const updatedSpaces = baseSpaces.map((s) =>
          s.id === curActiveSpaceId ? { ...s, quickAccessFolderId: id } : s
        );
        spacesRef.current = updatedSpaces;
        if (curActiveSpaceId === 'home') {
          await chrome.storage.local.set({ quickAccessFolderId: id });
        }
        await persistSpaces(updatedSpaces, undefined, { syncRemote: false });
      } finally {
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, persistSpaces, loadBookmarks]
  );

  const setWorkspaceFolderId = useCallback(
    async (id: string) => {
      beginInternalMutation();
      try {
        const stored = (await chrome.storage.local.get(['spaces', 'activeSpaceId'])) as LocalSettings;
        const baseSpaces =
          Array.isArray(stored.spaces) && stored.spaces.length > 0
            ? stored.spaces
            : spacesRef.current;
        const curActiveSpaceId = stored.activeSpaceId || activeSpaceIdRef.current;
        const updatedSpaces = baseSpaces.map((s) =>
          s.id === curActiveSpaceId ? { ...s, folderId: id } : s
        );
        spacesRef.current = updatedSpaces;
        if (curActiveSpaceId === 'home') {
          await chrome.storage.local.set({ workspaceFolderId: id });
        }
        await persistSpaces(updatedSpaces, undefined, { syncRemote: false });
      } finally {
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, persistSpaces, loadBookmarks]
  );

  const resetToDefaultFolders = useCallback(async () => {
    beginInternalMutation();
    try {
      clearSidebarBootstrap();
      await chrome.storage.local.remove([
        'quickAccessFolderId',
        'workspaceFolderId',
        'spaces',
        'spacesUpdatedAt',
        'activeSpaceId'
      ]);
      if (chrome.storage && chrome.storage.sync) {
        await chrome.storage.sync.remove([
          'quickAccessFolderId',
          'workspaceFolderId',
          'spaces',
          'spacesUpdatedAt',
          'activeSpaceId'
        ]);
      }
    } finally {
      endInternalMutation();
    }
    await loadBookmarks();
  }, [beginInternalMutation, endInternalMutation, loadBookmarks]);

  // Add bookmark
  const createBookmark = useCallback(
    async (parentId: string, title: string, url: string) => {
      beginInternalMutation();
      try {
        await chrome.bookmarks.create({ parentId, title, url });
      } finally {
        endInternalMutation();
      }
      await loadBookmarks({ skipFolderListRefresh: true });
    },
    [beginInternalMutation, endInternalMutation, loadBookmarks]
  );

  // Add folder (if a folder named 'Quick Access' already exists in parent, reuse it instead of duplicating)
  const createFolder = useCallback(
    async (parentId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      beginInternalMutation();
      try {
        if (trimmed.toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()) {
          try {
            const siblings = await chrome.bookmarks.getChildren(parentId);
            const existingQa = siblings.find(
              (c) =>
                !c.url && c.title.trim().toLowerCase() === QUICK_ACCESS_FOLDER_NAME.toLowerCase()
            );
            if (existingQa) {
              return;
            }
          } catch {
            // ignore
          }
        }
        await chrome.bookmarks.create({ parentId, title: trimmed });
      } finally {
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, loadBookmarks]
  );

  // Rename bookmark or folder
  const renameBookmarkOrFolder = useCallback(
    async (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;

      const matchingSpace = spacesRef.current.find((s) => s.folderId === id);
      if (matchingSpace) {
        if (isReservedSpaceName(trimmed, { allowHome: matchingSpace.id === 'home' })) {
          return;
        }
        const trimmedLower = trimmed.toLowerCase();
        if (
          spacesRef.current.some(
            (s) => s.id !== matchingSpace.id && s.name.trim().toLowerCase() === trimmedLower
          )
        ) {
          return;
        }
      }

      beginInternalMutation();
      try {
        await chrome.bookmarks.update(id, { title: trimmed });
        // Also sync space name if this folder is a space root
        if (matchingSpace && matchingSpace.name !== trimmed) {
          const prevName = matchingSpace.name;
          const updatedSpaces = spacesRef.current.map((s) =>
            s.folderId === id ? { ...s, name: trimmed } : s
          );
          await persistSpaces(updatedSpaces, undefined, {
            prevNamesById: { [matchingSpace.id]: prevName }
          });
        }
      } catch (err) {
        console.warn('[Arctic] Could not rename bookmark/folder:', err);
      } finally {
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, persistSpaces, loadBookmarks]
  );

  // Update bookmark URL & title (replace bookmarked URL)
  const updateBookmarkUrl = useCallback(
    async (bookmarkId: string, newUrl: string, newTitle?: string) => {
      beginInternalMutation();
      try {
        await chrome.bookmarks.update(bookmarkId, {
          url: newUrl,
          ...(newTitle ? { title: newTitle } : {})
        });
      } catch (err) {
        console.warn('[Arctic] Could not update bookmark URL:', err);
      } finally {
        endInternalMutation();
      }
      await loadBookmarks({ skipFolderListRefresh: true });
    },
    [beginInternalMutation, endInternalMutation, loadBookmarks]
  );

  // Remove one or more bookmarks or folders optimistically in a single batch
  const removeMultipleBookmarksOrFolders = useCallback(
    async (ids: string[]) => {
      const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
      if (uniqueIds.length === 0) return;
      const removeSet = new Set(uniqueIds);

      // Inspect in-memory snapshot before pruning to collect leaf bookmark IDs synchronously
      // and avoid a full-tree folder dropdown refresh when only URL bookmarks were deleted.
      const snapshotTrees = treesSnapshotRef.current;
      const syncCollectedBookmarkIds = new Set<string>();
      const syncCollectedFolderIds = new Set<string>();
      const missingIds: string[] = [];
      let allTargetsAreUrlBookmarks = true;

      const collectFromNode = (node: chrome.bookmarks.BookmarkTreeNode) => {
        if (node.url) {
          syncCollectedBookmarkIds.add(node.id);
        } else {
          syncCollectedFolderIds.add(node.id);
        }
        if (node.children) {
          for (const ch of node.children) {
            collectFromNode(ch);
          }
        }
      };

      for (const id of uniqueIds) {
        const found = findNodeInTrees(snapshotTrees, id);
        if (found) {
          if (!found.url) {
            allTargetsAreUrlBookmarks = false;
          }
          collectFromNode(found);
        } else {
          allTargetsAreUrlBookmarks = false;
          missingIds.push(id);
        }
      }

      for (const id of uniqueIds) {
        deletingNodeIdsRef.current.add(id);
      }

      const pruneAndStamp = (
        node: chrome.bookmarks.BookmarkTreeNode | null
      ): chrome.bookmarks.BookmarkTreeNode | null => {
        const pruned = pruneIdsFromBookmarkNode(node, removeSet);
        return pruned && pruned !== node ? stampBookmarkTreeIndices(pruned) : pruned;
      };

      setWorkspaceNode((prev) => pruneAndStamp(prev));
      setQuickAccessNode((prev) => pruneAndStamp(prev));
      setAllSpaceBookmarkNodes((prev) => {
        const next = prev.map((node) => pruneAndStamp(node)!).filter(Boolean);
        allSpaceBookmarkNodesRef.current = next;
        return next;
      });

      beginInternalMutation();
      try {
        for (const missingId of missingIds) {
          const { bookmarkIds: fallbackBmIds, folderIds: fallbackFolderIds } =
            await collectSubtreeIds(missingId);
          for (const fid of fallbackBmIds) {
            syncCollectedBookmarkIds.add(fid);
          }
          for (const folderId of fallbackFolderIds) {
            syncCollectedFolderIds.add(folderId);
          }
        }

        const removedIds = Array.from(syncCollectedBookmarkIds);
        if (removedIds.length > 0) {
          await removePersistedBindings(removedIds);
        }

        for (const id of uniqueIds) {
          try {
            await chrome.bookmarks.removeTree(id);
          } catch {
            try {
              await chrome.bookmarks.remove(id);
            } catch {
              // ignore if already removed
            }
          }
        }
      } finally {
        for (const id of uniqueIds) {
          deletingNodeIdsRef.current.delete(id);
        }
        endInternalMutation();
      }
      if (syncCollectedFolderIds.size > 0) {
        pruneCollapsedFolderIds(Array.from(syncCollectedFolderIds));
      }
      await loadBookmarks({ skipFolderListRefresh: allTargetsAreUrlBookmarks });
    },
    [beginInternalMutation, endInternalMutation, pruneCollapsedFolderIds, loadBookmarks]
  );

  // Remove bookmark or folder
  const removeBookmarkOrFolder = useCallback(
    async (id: string) => {
      await removeMultipleBookmarksOrFolders([id]);
    },
    [removeMultipleBookmarksOrFolders]
  );

  // Move a bookmark or folder to another Space's root folder
  const moveNodeToSpace = useCallback(
    async (nodeId: string, targetSpaceFolderId: string) => {
      if (!nodeId || !targetSpaceFolderId || nodeId === targetSpaceFolderId) return;
      const movingSet = new Set([nodeId]);
      const isLeavingActiveView =
        targetSpaceFolderId !== activeFolderIdsRef.current.workspaceId &&
        targetSpaceFolderId !== activeFolderIdsRef.current.quickAccessId;

      if (isLeavingActiveView) {
        deletingNodeIdsRef.current.add(nodeId);
        setWorkspaceNode((prev) => {
          const pruned = pruneIdsFromBookmarkNode(prev, movingSet);
          return pruned && pruned !== prev ? stampBookmarkTreeIndices(pruned) : pruned;
        });
        setQuickAccessNode((prev) => {
          const pruned = pruneIdsFromBookmarkNode(prev, movingSet);
          return pruned && pruned !== prev ? stampBookmarkTreeIndices(pruned) : pruned;
        });
      }

      beginInternalMutation();
      try {
        await chrome.bookmarks.move(nodeId, { parentId: targetSpaceFolderId });
      } catch (err) {
        console.warn('[Arctic] Could not move item to space:', err);
      } finally {
        deletingNodeIdsRef.current.delete(nodeId);
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, loadBookmarks]
  );

  // Optimistically insert newly created/pinned bookmark nodes before background reload completes
  const insertOptimisticBookmarks = useCallback(
    (
      newNodes: chrome.bookmarks.BookmarkTreeNode[],
      targetParentId: string,
      targetIndex?: number
    ) => {
      if (!newNodes.length || !targetParentId) return;
      setWorkspaceNode((prev) =>
        prev ? optimisticallyInsertIntoTree(prev, newNodes, targetParentId, targetIndex) : prev
      );
      setQuickAccessNode((prev) =>
        prev ? optimisticallyInsertIntoTree(prev, newNodes, targetParentId, targetIndex) : prev
      );
      setAllSpaceBookmarkNodes((prev) => {
        const next = prev.map((root) =>
          optimisticallyInsertIntoTree(root, newNodes, targetParentId, targetIndex)
        );
        allSpaceBookmarkNodesRef.current = next;
        return next;
      });
      markRecentlyMoved(newNodes.map((n) => n.id));
    },
    []
  );

  // Move one or more bookmarks/folders to a target folder (with optional index) and refresh
  const moveBookmarks = useCallback(
    async (ids: string[], targetParentId: string, targetIndex?: number) => {
      if (!ids.length || !targetParentId) return;

      const currentTrees = treesSnapshotRef.current;
      const validIds = ids.filter(
        (id) =>
          Boolean(id) &&
          id !== targetParentId &&
          !isFolderSelfOrDescendant(currentTrees, id, targetParentId)
      );
      if (validIds.length === 0) return;

      // Apply synchronous optimistic update so UI reflects drop with zero IPC snap-back
      const movingNodes = validIds
        .map((id) => findNodeInTrees(currentTrees, id))
        .filter((n): n is chrome.bookmarks.BookmarkTreeNode => n !== null);

      if (movingNodes.length > 0) {
        setWorkspaceNode((prev) =>
          prev ? optimisticallyMoveInTree(prev, movingNodes, targetParentId, targetIndex) : prev
        );
        setQuickAccessNode((prev) =>
          prev ? optimisticallyMoveInTree(prev, movingNodes, targetParentId, targetIndex) : prev
        );
        setAllSpaceBookmarkNodes((prev) => {
          const next = prev.map((root) =>
            optimisticallyMoveInTree(root, movingNodes, targetParentId, targetIndex)
          );
          allSpaceBookmarkNodesRef.current = next;
          return next;
        });
        markRecentlyMoved(validIds);
      }

      beginInternalMutation();
      try {
        let curIndex = targetIndex;
        for (const id of validIds) {
          try {
            if (typeof curIndex === 'number') {
              const children = await chrome.bookmarks.getChildren(targetParentId);
              const oldIndex = children.findIndex((c) => c.id === id);
              const clampedSlot = Math.max(0, Math.min(curIndex, children.length));

              if (oldIndex !== -1 && (clampedSlot === oldIndex || clampedSlot === oldIndex + 1)) {
                curIndex = oldIndex + 1;
                continue;
              }

              if (clampedSlot >= children.length) {
                await chrome.bookmarks.move(id, { parentId: targetParentId });
                curIndex = oldIndex !== -1 ? children.length : children.length + 1;
              } else {
                await chrome.bookmarks.move(id, {
                  parentId: targetParentId,
                  index: clampedSlot
                });
                curIndex = oldIndex !== -1 && oldIndex < clampedSlot ? clampedSlot : clampedSlot + 1;
              }
            } else {
              await chrome.bookmarks.move(id, { parentId: targetParentId });
            }
          } catch (moveErr) {
            console.warn(
              '[Arctic] Error moving individual bookmark with index, retrying without index:',
              moveErr
            );
            try {
              await chrome.bookmarks.move(id, { parentId: targetParentId });
            } catch (retryErr) {
              console.warn('[Arctic] Skipping unmovable bookmark:', retryErr);
            }
          }
        }
      } catch (err) {
        console.warn('[Arctic] Could not move bookmarks:', err);
      } finally {
        endInternalMutation();
      }
      await loadBookmarks();
    },
    [beginInternalMutation, endInternalMutation, loadBookmarks]
  );

  // Set up listeners for real-time Chrome bookmark sync
  useEffect(() => {
    loadBookmarks();

    const scheduleBookmarkReload = () => {
      if (bookmarkDebounceTimerRef.current) {
        clearTimeout(bookmarkDebounceTimerRef.current);
      }
      bookmarkDebounceTimerRef.current = setTimeout(() => {
        loadBookmarks();
      }, 50);
    };

    const handleBookmarkChange = (_id?: string, info?: unknown) => {
      if (internalMutationCountRef.current > 0) return;
      const obj = info as
        | { url?: string; title?: string; node?: chrome.bookmarks.BookmarkTreeNode }
        | undefined;
      const candidateUrl = obj?.url || obj?.node?.url;
      const candidateTitle = obj?.title || obj?.node?.title;
      if (isScratchpadUrl(candidateUrl) || candidateTitle === 'Scratchpad Backup') {
        return;
      }
      scheduleBookmarkReload();
    };

    const handleBookmarkRemoved = (
      id: string,
      removeInfo?: { node?: chrome.bookmarks.BookmarkTreeNode }
    ) => {
      if (internalMutationCountRef.current > 0) return;
      const removedNode = removeInfo?.node;
      if (
        isScratchpadUrl(removedNode?.url) ||
        removedNode?.title === 'Scratchpad Backup'
      ) {
        return;
      }
      if (removedNode) {
        const { bookmarkIds, folderIds } = collectSubtreeIdsFromNode(removedNode);
        if (bookmarkIds.length > 0) {
          void removePersistedBindings(bookmarkIds);
        }
        if (folderIds.length > 0) {
          pruneCollapsedFolderIds(folderIds);
        }
      } else if (id) {
        void removePersistedBindings([id]);
        pruneCollapsedFolderIds([id]);
      }
      scheduleBookmarkReload();
    };

    chrome.bookmarks.onCreated.addListener(handleBookmarkChange);
    chrome.bookmarks.onRemoved.addListener(handleBookmarkRemoved);
    chrome.bookmarks.onChanged.addListener(handleBookmarkChange);
    chrome.bookmarks.onMoved.addListener(handleBookmarkChange);
    chrome.bookmarks.onChildrenReordered.addListener(handleBookmarkChange);

    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (internalMutationCountRef.current > 0) return;
      if (
        (areaName === 'local' &&
          (changes.activeSpaceId ||
            changes.spaces ||
            changes.workspaceFolderId ||
            changes.quickAccessFolderId)) ||
        (areaName === 'sync' && (changes.spaces || changes.spacesUpdatedAt))
      ) {
        if (storageDebounceTimerRef.current) {
          clearTimeout(storageDebounceTimerRef.current);
        }
        storageDebounceTimerRef.current = setTimeout(() => {
          loadBookmarks();
        }, 50);
      }
    };

    if (chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChange);
    }

    return () => {
      if (bookmarkDebounceTimerRef.current) {
        clearTimeout(bookmarkDebounceTimerRef.current);
      }
      if (storageDebounceTimerRef.current) {
        clearTimeout(storageDebounceTimerRef.current);
      }
      chrome.bookmarks.onCreated.removeListener(handleBookmarkChange);
      chrome.bookmarks.onRemoved.removeListener(handleBookmarkRemoved);
      chrome.bookmarks.onChanged.removeListener(handleBookmarkChange);
      chrome.bookmarks.onMoved.removeListener(handleBookmarkChange);
      chrome.bookmarks.onChildrenReordered.removeListener(handleBookmarkChange);
      if (chrome.storage?.onChanged) {
        chrome.storage.onChanged.removeListener(handleStorageChange);
      }
    };
  }, [loadBookmarks, pruneCollapsedFolderIds]);

  return {
    quickAccessNode,
    workspaceNode,
    allSpaceBookmarkNodes,
    allFolders,
    collapsedFolderIds,
    toggleFolderCollapse,
    setAllFoldersCollapsed,
    expandFoldersById,
    spaces,
    activeSpaceId,
    selectSpace,
    createSpace,
    renameSpace,
    deleteSpace,
    moveNodeToSpace,
    moveBookmarks,
    insertOptimisticBookmarks,
    activeFolderIds,
    setQuickAccessFolderId,
    setWorkspaceFolderId,
    resetToDefaultFolders,
    createBookmark,
    createFolder,
    renameBookmarkOrFolder,
    updateBookmarkUrl,
    removeBookmarkOrFolder,
    removeMultipleBookmarksOrFolders,
    refreshBookmarks: loadBookmarks,
    loading
  };
}
