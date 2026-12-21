import { vi } from 'vitest';

export interface MockBookmarkNode {
  id: string;
  parentId?: string;
  title: string;
  url?: string;
  children?: MockBookmarkNode[];
  index?: number;
}

export function createMockChrome() {
  let localStorageState: Record<string, unknown> = {};
  let sessionStorageState: Record<string, unknown> = {};
  let syncStorageState: Record<string, unknown> = {};
  const alarmsMap = new Map<string, chrome.alarms.Alarm>();
  const notificationsMap = new Map<string, chrome.notifications.NotificationOptions<true>>();
  let badgeText = '';
  let badgeColor = '';
  const alarmListeners = new Set<(alarm: chrome.alarms.Alarm) => void>();
  const notifClickedListeners = new Set<(notificationId: string) => void>();
  const notifButtonClickedListeners = new Set<(notificationId: string, buttonIndex: number) => void>();

  let bookmarksTree: MockBookmarkNode[] = [
    {
      id: '0',
      title: 'Root',
      children: [
        {
          id: '1',
          parentId: '0',
          title: 'Bookmarks Bar',
          children: []
        },
        {
          id: '2',
          parentId: '0',
          title: 'Other Bookmarks',
          children: []
        }
      ]
    }
  ];

  let nextBookmarkId = 100;
  let tabsState: chrome.tabs.Tab[] = [
    {
      id: 1,
      index: 0,
      windowId: 10,
      highlighted: true,
      active: true,
      pinned: false,
      incognito: false,
      url: 'https://example.com',
      title: 'Example Domain',
      status: 'complete',
      audible: false,
      discarded: false,
      autoDiscardable: true,
      mutedInfo: { muted: false }
    } as chrome.tabs.Tab
  ];

  let windowsState: chrome.windows.Window[] = [
    {
      id: 10,
      focused: true,
      top: 0,
      left: 0,
      width: 1200,
      height: 800,
      type: 'normal',
      state: 'normal',
      incognito: false,
      alwaysOnTop: false
    } as chrome.windows.Window
  ];

  // Listener collections
  const storageListeners = new Set<(changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void>();
  const tabActivatedListeners = new Set<(activeInfo: chrome.tabs.TabActiveInfo) => void>();
  const tabCreatedListeners = new Set<(tab: chrome.tabs.Tab) => void>();
  const tabRemovedListeners = new Set<(tabId: number, removeInfo: chrome.tabs.TabRemoveInfo) => void>();
  const tabUpdatedListeners = new Set<(tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => void>();
  const tabReplacedListeners = new Set<(addedTabId: number, removedTabId: number) => void>();
  const tabMovedListeners = new Set<() => void>();
  const windowFocusListeners = new Set<(winId: number) => void>();
  const bookmarkCreatedListeners = new Set<(id: string, bookmark: chrome.bookmarks.BookmarkTreeNode) => void>();
  const bookmarkRemovedListeners = new Set<
    (
      id: string,
      removeInfo: {
        parentId: string;
        index: number;
        node: chrome.bookmarks.BookmarkTreeNode;
      }
    ) => void
  >();
  const bookmarkChangedListeners = new Set<(id: string, changeInfo: { title: string; url?: string }) => void>();
  const bookmarkMovedListeners = new Set<(id: string, moveInfo: { parentId: string; index: number; oldParentId: string; oldIndex: number }) => void>();
  const runtimeMessageListeners = new Set<(message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void) => void>();
  const runtimeConnectListeners = new Set<(port: chrome.runtime.Port) => void>();
  const permissionAddedListeners = new Set<(permissions: chrome.permissions.Permissions) => void>();
  const permissionRemovedListeners = new Set<(permissions: chrome.permissions.Permissions) => void>();
  let hostPermissionsGranted = false;
  let uiLanguageState = 'en-US';
  let acceptLanguagesState: string[] = ['en-US', 'en'];
  let registeredScripts: chrome.scripting.RegisteredContentScript[] = [];
  let commandsState: chrome.commands.Command[] = [
    {
      name: '_execute_action',
      description: 'Toggle Arctic Sidebar',
      shortcut: 'Alt+Shift+S'
    }
  ];

  function findNode(nodes: MockBookmarkNode[], id: string): MockBookmarkNode | null {
    for (const n of nodes) {
      if (n.id === id) return n;
      if (n.children) {
        const found = findNode(n.children, id);
        if (found) return found;
      }
    }
    return null;
  }

  function removeNodeRecursive(nodes: MockBookmarkNode[], id: string): MockBookmarkNode | null {
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].id === id) {
        const [removed] = nodes.splice(i, 1);
        return removed;
      }
      if (nodes[i].children) {
        const removed = removeNodeRecursive(nodes[i].children!, id);
        if (removed) return removed;
      }
    }
    return null;
  }

  function findParentAndIndex(
    nodes: MockBookmarkNode[],
    id: string
  ): { parent: MockBookmarkNode; index: number } | null {
    for (const n of nodes) {
      if (n.children) {
        const idx = n.children.findIndex((c) => c.id === id);
        if (idx !== -1) {
          return { parent: n, index: idx };
        }
        const found = findParentAndIndex(n.children, id);
        if (found) return found;
      }
    }
    return null;
  }

  function stampTreeIndices(nodes: MockBookmarkNode[], parentId?: string): void {
    nodes.forEach((n, idx) => {
      if (parentId !== undefined) {
        n.parentId = parentId;
        n.index = idx;
      }
      if (n.children) {
        stampTreeIndices(n.children, n.id);
      }
    });
  }

  function cloneTree<T>(val: T): T {
    return JSON.parse(JSON.stringify(val));
  }

  const mock = {
    runtime: {
      id: 'mock-extension-id',
      getURL: vi.fn((path: string) => `chrome-extension://mock-extension-id/${path}`),
      getManifest: vi.fn(() => ({ version: '2.7.1', name: 'Arctic: Vertical Sidebar & Tabs' })),
      openOptionsPage: vi.fn(async () => undefined),
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      sendMessage: vi.fn((message: unknown, cb?: (response?: unknown) => void) => {
        let responded = false;
        const sendResponse = (resp?: unknown) => {
          if (!responded) {
            responded = true;
            if (typeof cb === 'function') cb(resp);
          }
        };
        const activeTab = tabsState.find((t) => t.active) || tabsState[0];
        const sender = { tab: activeTab } as chrome.runtime.MessageSender;
        let handledAsync = false;
        for (const listener of runtimeMessageListeners) {
          const ret = listener(message, sender, sendResponse) as unknown;
          if (ret === true) handledAsync = true;
        }
        if (!handledAsync && !responded && typeof cb === 'function') {
          cb(undefined);
        }
        return Promise.resolve();
      }),
      connect: vi.fn((connectInfo?: { name?: string }) => {
        const portMsgListeners = new Set<(msg: unknown) => void>();
        const portDisconnectListeners = new Set<() => void>();
        const remoteMsgListeners = new Set<(msg: unknown) => void>();
        const remoteDisconnectListeners = new Set<() => void>();

        const clientPort = {
          name: connectInfo?.name || '',
          postMessage: vi.fn((msg: unknown) => {
            for (const fn of remoteMsgListeners) fn(msg);
          }),
          disconnect: vi.fn(() => {
            for (const fn of remoteDisconnectListeners) fn();
          }),
          onMessage: {
            addListener: vi.fn((fn) => portMsgListeners.add(fn)),
            removeListener: vi.fn((fn) => portMsgListeners.delete(fn))
          },
          onDisconnect: {
            addListener: vi.fn((fn) => portDisconnectListeners.add(fn)),
            removeListener: vi.fn((fn) => portDisconnectListeners.delete(fn))
          }
        } as unknown as chrome.runtime.Port;

        const serverPort = {
          name: connectInfo?.name || '',
          postMessage: vi.fn((msg: unknown) => {
            for (const fn of portMsgListeners) fn(msg);
          }),
          disconnect: vi.fn(() => {
            for (const fn of portDisconnectListeners) fn();
          }),
          onMessage: {
            addListener: vi.fn((fn) => remoteMsgListeners.add(fn)),
            removeListener: vi.fn((fn) => remoteMsgListeners.delete(fn))
          },
          onDisconnect: {
            addListener: vi.fn((fn) => remoteDisconnectListeners.add(fn)),
            removeListener: vi.fn((fn) => remoteDisconnectListeners.delete(fn))
          }
        } as unknown as chrome.runtime.Port;

        for (const listener of runtimeConnectListeners) {
          listener(serverPort);
        }
        return clientPort;
      }),
      onConnect: {
        addListener: vi.fn((fn) => runtimeConnectListeners.add(fn)),
        removeListener: vi.fn((fn) => runtimeConnectListeners.delete(fn))
      },
      onMessage: {
        addListener: vi.fn((fn) => runtimeMessageListeners.add(fn)),
        removeListener: vi.fn((fn) => runtimeMessageListeners.delete(fn))
      }
    },
    sidePanel: {
      setPanelBehavior: vi.fn().mockResolvedValue(undefined),
      open: vi.fn().mockResolvedValue(undefined)
    },
    storage: {
      local: {
        get: vi.fn((keys: string | string[] | Record<string, unknown> | null, cb?: (items: Record<string, unknown>) => void) => {
          const result: Record<string, unknown> = {};
          if (typeof keys === 'string') {
            result[keys] = localStorageState[keys];
          } else if (Array.isArray(keys)) {
            for (const k of keys) result[k] = localStorageState[k];
          } else if (keys && typeof keys === 'object') {
            for (const k of Object.keys(keys)) {
              result[k] = localStorageState[k] !== undefined ? localStorageState[k] : keys[k];
            }
          } else {
            Object.assign(result, localStorageState);
          }
          if (cb) cb(result);
          return Promise.resolve(result);
        }),
        set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
          const changes: Record<string, chrome.storage.StorageChange> = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: localStorageState[k], newValue: v };
            localStorageState[k] = v;
          }
          for (const listener of storageListeners) {
            listener(changes, 'local');
          }
          if (cb) cb();
          return Promise.resolve();
        }),
        remove: vi.fn((keys: string | string[], cb?: () => void) => {
          const keyArr = Array.isArray(keys) ? keys : [keys];
          const changes: Record<string, chrome.storage.StorageChange> = {};
          for (const k of keyArr) {
            changes[k] = { oldValue: localStorageState[k], newValue: undefined };
            delete localStorageState[k];
          }
          for (const listener of storageListeners) {
            listener(changes, 'local');
          }
          if (cb) cb();
          return Promise.resolve();
        })
      },
      session: {
        setAccessLevel: vi.fn().mockResolvedValue(undefined),
        get: vi.fn((keys: string | string[] | Record<string, unknown> | null, cb?: (items: Record<string, unknown>) => void) => {
          const result: Record<string, unknown> = {};
          if (typeof keys === 'string') {
            result[keys] = sessionStorageState[keys];
          } else if (Array.isArray(keys)) {
            for (const k of keys) result[k] = sessionStorageState[k];
          } else {
            Object.assign(result, sessionStorageState);
          }
          if (cb) cb(result);
          return Promise.resolve(result);
        }),
        set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
          const changes: Record<string, chrome.storage.StorageChange> = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: sessionStorageState[k], newValue: v };
            sessionStorageState[k] = v;
          }
          for (const listener of storageListeners) {
            listener(changes, 'session');
          }
          if (cb) cb();
          return Promise.resolve();
        }),
        remove: vi.fn((keys: string | string[], cb?: () => void) => {
          const keyArr = Array.isArray(keys) ? keys : [keys];
          for (const k of keyArr) delete sessionStorageState[k];
          if (cb) cb();
          return Promise.resolve();
        })
      },
      sync: {
        get: vi.fn((keys: string | string[] | Record<string, unknown> | null, cb?: (items: Record<string, unknown>) => void) => {
          const result: Record<string, unknown> = {};
          if (typeof keys === 'string') {
            result[keys] = syncStorageState[keys];
          } else if (Array.isArray(keys)) {
            for (const k of keys) result[k] = syncStorageState[k];
          } else if (keys && typeof keys === 'object') {
            for (const k of Object.keys(keys)) {
              result[k] = syncStorageState[k] !== undefined ? syncStorageState[k] : keys[k];
            }
          } else {
            Object.assign(result, syncStorageState);
          }
          if (cb) cb(result);
          return Promise.resolve(result);
        }),
        set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
          const changes: Record<string, chrome.storage.StorageChange> = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: syncStorageState[k], newValue: v };
            syncStorageState[k] = v;
          }
          for (const listener of storageListeners) {
            listener(changes, 'sync');
          }
          if (cb) cb();
          return Promise.resolve();
        }),
        remove: vi.fn((keys: string | string[], cb?: () => void) => {
          const keyArr = Array.isArray(keys) ? keys : [keys];
          const changes: Record<string, chrome.storage.StorageChange> = {};
          for (const k of keyArr) {
            changes[k] = { oldValue: syncStorageState[k], newValue: undefined };
            delete syncStorageState[k];
          }
          for (const listener of storageListeners) {
            listener(changes, 'sync');
          }
          if (cb) cb();
          return Promise.resolve();
        })
      },
      onChanged: {
        addListener: vi.fn((fn) => storageListeners.add(fn)),
        removeListener: vi.fn((fn) => storageListeners.delete(fn))
      }
    },
    bookmarks: {
      get: vi.fn(async (idOrIdList: string | string[]) => {
        stampTreeIndices(bookmarksTree);
        const ids = Array.isArray(idOrIdList) ? idOrIdList : [idOrIdList];
        const results: chrome.bookmarks.BookmarkTreeNode[] = [];
        for (const id of ids) {
          const node = findNode(bookmarksTree, id);
          if (!node) throw new Error(`Bookmark node ${id} not found`);
          const { children: _children, ...rest } = cloneTree(node);
          results.push(rest as chrome.bookmarks.BookmarkTreeNode);
        }
        return results;
      }),
      getTree: vi.fn(async () => {
        stampTreeIndices(bookmarksTree);
        return cloneTree(bookmarksTree);
      }),
      getChildren: vi.fn(async (id: string) => {
        stampTreeIndices(bookmarksTree);
        const node = findNode(bookmarksTree, id);
        if (!node) throw new Error(`Bookmark node ${id} not found`);
        return cloneTree(node.children || []) as chrome.bookmarks.BookmarkTreeNode[];
      }),
      getSubTree: vi.fn(async (id: string) => {
        stampTreeIndices(bookmarksTree);
        const node = findNode(bookmarksTree, id);
        if (!node) throw new Error(`Bookmark node ${id} not found`);
        return [cloneTree(node)] as chrome.bookmarks.BookmarkTreeNode[];
      }),
      create: vi.fn(async (details: { parentId?: string; title?: string; url?: string; index?: number }) => {
        const id = String(nextBookmarkId++);
        const parentId = details.parentId || '2';
        const parent = findNode(bookmarksTree, parentId);
        if (!parent) throw new Error(`Parent node ${parentId} not found`);
        if (!parent.children) parent.children = [];

        const newNode: MockBookmarkNode = {
          id,
          parentId,
          title: details.title || '',
          url: details.url,
          children: details.url ? undefined : []
        };

        if (typeof details.index === 'number') {
          parent.children.splice(details.index, 0, newNode);
        } else {
          parent.children.push(newNode);
        }
        stampTreeIndices(bookmarksTree);

        const res = cloneTree(newNode) as chrome.bookmarks.BookmarkTreeNode;
        for (const listener of bookmarkCreatedListeners) {
          listener(id, res);
        }
        return res;
      }),
      update: vi.fn(async (id: string, changes: { title?: string; url?: string }) => {
        const node = findNode(bookmarksTree, id);
        if (!node) throw new Error(`Bookmark node ${id} not found`);
        if (changes.title !== undefined) node.title = changes.title;
        if (changes.url !== undefined) node.url = changes.url;
        for (const listener of bookmarkChangedListeners) {
          listener(id, { title: node.title, url: node.url });
        }
        return cloneTree(node) as chrome.bookmarks.BookmarkTreeNode;
      }),
      move: vi.fn(async (id: string, destination: { parentId?: string; index?: number }) => {
        stampTreeIndices(bookmarksTree);
        const existingLoc = findParentAndIndex(bookmarksTree, id);
        const nodeRef = findNode(bookmarksTree, id);
        if (!nodeRef) throw new Error(`Bookmark node ${id} not found`);

        const oldParentId = existingLoc?.parent.id || nodeRef.parentId || '';
        const oldIndex = existingLoc?.index ?? 0;
        const targetParentId = destination.parentId || oldParentId || '2';
        const targetParent = findNode(bookmarksTree, targetParentId);
        if (!targetParent) throw new Error(`Target parent ${targetParentId} not found`);
        if (!targetParent.children) targetParent.children = [];

        if (
          oldParentId === targetParentId &&
          typeof destination.index === 'number' &&
          (destination.index === oldIndex || destination.index === oldIndex + 1)
        ) {
          return cloneTree(nodeRef) as chrome.bookmarks.BookmarkTreeNode;
        }

        const node = removeNodeRecursive(bookmarksTree, id)!;
        node.parentId = targetParentId;

        let insertIndex: number;
        if (typeof destination.index === 'number') {
          const adjusted =
            oldParentId === targetParentId && destination.index > oldIndex
              ? destination.index - 1
              : destination.index;
          insertIndex = Math.max(0, Math.min(adjusted, targetParent.children.length));
          targetParent.children.splice(insertIndex, 0, node);
        } else {
          insertIndex = targetParent.children.length;
          targetParent.children.push(node);
        }
        stampTreeIndices(bookmarksTree);

        for (const listener of bookmarkMovedListeners) {
          listener(id, {
            parentId: targetParentId,
            index: insertIndex,
            oldParentId,
            oldIndex
          });
        }
        return cloneTree(node) as chrome.bookmarks.BookmarkTreeNode;
      }),
      remove: vi.fn(async (id: string) => {
        const removed = removeNodeRecursive(bookmarksTree, id);
        if (removed) {
          const clonedRemoved = cloneTree(removed);
          for (const listener of bookmarkRemovedListeners) {
            listener(id, {
              parentId: removed.parentId || '',
              index: removed.index ?? 0,
              node: clonedRemoved
            });
          }
        }
      }),
      removeTree: vi.fn(async (id: string) => {
        const removed = removeNodeRecursive(bookmarksTree, id);
        if (removed) {
          const clonedRemoved = cloneTree(removed);
          for (const listener of bookmarkRemovedListeners) {
            listener(id, {
              parentId: removed.parentId || '',
              index: removed.index ?? 0,
              node: clonedRemoved
            });
          }
        }
      }),
      search: vi.fn(async (query: string | { query?: string; url?: string; title?: string }) => {
        const q = (typeof query === 'string' ? query : (query && (query.query || query.url || query.title)) || '').toLowerCase();
        const matches: MockBookmarkNode[] = [];
        function traverse(node: MockBookmarkNode) {
          if (node.title?.toLowerCase().includes(q) || node.url?.toLowerCase().includes(q)) {
            matches.push(node);
          }
          if (node.children) {
            for (const c of node.children) traverse(c);
          }
        }
        for (const root of bookmarksTree) traverse(root);
        return cloneTree(matches) as chrome.bookmarks.BookmarkTreeNode[];
      }),
      onCreated: {
        addListener: vi.fn((fn) => bookmarkCreatedListeners.add(fn)),
        removeListener: vi.fn((fn) => bookmarkCreatedListeners.delete(fn))
      },
      onRemoved: {
        addListener: vi.fn((fn) => bookmarkRemovedListeners.add(fn)),
        removeListener: vi.fn((fn) => bookmarkRemovedListeners.delete(fn))
      },
      onChanged: {
        addListener: vi.fn((fn) => bookmarkChangedListeners.add(fn)),
        removeListener: vi.fn((fn) => bookmarkChangedListeners.delete(fn))
      },
      onMoved: {
        addListener: vi.fn((fn) => bookmarkMovedListeners.add(fn)),
        removeListener: vi.fn((fn) => bookmarkMovedListeners.delete(fn))
      },
      onChildrenReordered: {
        addListener: vi.fn(),
        removeListener: vi.fn()
      }
    },
    tabs: {
      query: vi.fn(async (queryInfo: chrome.tabs.QueryInfo) => {
        let result = [...tabsState];
        if (typeof queryInfo.active === 'boolean') {
          result = result.filter((t) => t.active === queryInfo.active);
        }
        if (typeof queryInfo.windowId === 'number') {
          result = result.filter((t) => t.windowId === queryInfo.windowId);
        }
        if (queryInfo.currentWindow) {
          result = result.filter((t) => t.windowId === windowsState[0]?.id);
        }
        return cloneTree(result);
      }),
      get: vi.fn(async (tabId: number) => {
        const tab = tabsState.find((t) => t.id === tabId);
        if (!tab) throw new Error(`Tab ${tabId} not found`);
        return cloneTree(tab);
      }),
      create: vi.fn(async (props: chrome.tabs.CreateProperties) => {
        const newId = tabsState.length ? Math.max(...tabsState.map((t) => t.id || 0)) + 1 : 1;
        if (props.active) {
          for (const t of tabsState) t.active = false;
        }
        const newTab: chrome.tabs.Tab = {
          id: newId,
          index: tabsState.length,
          windowId: props.windowId || windowsState[0]?.id || 10,
          highlighted: Boolean(props.active),
          active: props.active !== false,
          pinned: Boolean(props.pinned),
          incognito: false,
          url: props.url || 'about:blank',
          title: props.url || 'New Tab',
          status: 'complete',
          audible: false,
          discarded: false,
          autoDiscardable: true,
          mutedInfo: { muted: false }
        } as chrome.tabs.Tab;

        tabsState.push(newTab);
        for (const listener of tabCreatedListeners) listener(cloneTree(newTab));
        return cloneTree(newTab);
      }),
      update: vi.fn(async (tabId: number, props: chrome.tabs.UpdateProperties) => {
        const tab = tabsState.find((t) => t.id === tabId);
        if (!tab) throw new Error(`Tab ${tabId} not found`);
        if (props.active) {
          for (const t of tabsState) {
            if (t.windowId === tab.windowId) t.active = false;
          }
          tab.active = true;
          for (const listener of tabActivatedListeners) {
            listener({ tabId, windowId: tab.windowId });
          }
        }
        if (props.url !== undefined) tab.url = props.url;
        if ((props as any).title !== undefined) tab.title = (props as any).title;
        if (props.muted !== undefined) {
          tab.mutedInfo = { muted: props.muted };
        }
        const changeInfo: chrome.tabs.TabChangeInfo = {};
        if (props.url) changeInfo.url = props.url;
        if ((props as any).title) changeInfo.title = (props as any).title;
        for (const listener of tabUpdatedListeners) {
          listener(tabId, changeInfo, cloneTree(tab));
        }
        return cloneTree(tab);
      }),
      remove: vi.fn(async (tabIds: number | number[]) => {
        const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        for (const id of ids) {
          const idx = tabsState.findIndex((t) => t.id === id);
          if (idx !== -1) {
            const [removed] = tabsState.splice(idx, 1);
            for (const listener of tabRemovedListeners) {
              listener(id, { windowId: removed.windowId, isWindowClosing: false });
            }
          }
        }
      }),
      reload: vi.fn(async (tabId?: number, _reloadProperties?: { bypassCache?: boolean }) => {
        const targetId = tabId || tabsState.find((t) => t.active)?.id;
        const tab = tabsState.find((t) => t.id === targetId);
        if (tab) {
          for (const listener of tabUpdatedListeners) {
            listener(tab.id!, { status: 'loading' }, cloneTree(tab));
          }
        }
      }),
      duplicate: vi.fn(async (tabId: number) => {
        const tab = tabsState.find((t) => t.id === tabId);
        if (!tab) throw new Error(`Tab ${tabId} not found`);
        const newTab = cloneTree(tab);
        newTab.id = Math.max(...tabsState.map((t) => t.id || 0)) + 1;
        tabsState.push(newTab);
        return newTab;
      }),
      discard: vi.fn(async (tabId: number) => {
        const tab = tabsState.find((t) => t.id === tabId);
        if (tab) tab.discarded = true;
        return tab ? cloneTree(tab) : undefined;
      }),
      move: vi.fn(async (tabId: number, moveProperties: chrome.tabs.MoveProperties) => {
        const idx = tabsState.findIndex((t) => t.id === tabId);
        if (idx !== -1) {
          const [tab] = tabsState.splice(idx, 1);
          const safeIdx = Math.max(0, Math.min(moveProperties.index, tabsState.length));
          tabsState.splice(safeIdx, 0, tab);
          tabsState.forEach((t, i) => {
            t.index = i;
          });
          for (const listener of tabMovedListeners) listener();
          return cloneTree(tab);
        }
        return undefined;
      }),
      getCurrent: vi.fn(async () => cloneTree(tabsState[0])),
      sendMessage: vi.fn(async (_tabId: number, _message: unknown) => Promise.resolve()),
      goBack: vi.fn(async (_tabId?: number) => Promise.resolve()),
      goForward: vi.fn(async (_tabId?: number) => Promise.resolve()),
      onActivated: {
        addListener: vi.fn((fn) => tabActivatedListeners.add(fn)),
        removeListener: vi.fn((fn) => tabActivatedListeners.delete(fn))
      },
      onCreated: {
        addListener: vi.fn((fn) => tabCreatedListeners.add(fn)),
        removeListener: vi.fn((fn) => tabCreatedListeners.delete(fn))
      },
      onRemoved: {
        addListener: vi.fn((fn) => tabRemovedListeners.add(fn)),
        removeListener: vi.fn((fn) => tabRemovedListeners.delete(fn))
      },
      onUpdated: {
        addListener: vi.fn((fn) => tabUpdatedListeners.add(fn)),
        removeListener: vi.fn((fn) => tabUpdatedListeners.delete(fn))
      },
      onMoved: {
        addListener: vi.fn((fn) => tabMovedListeners.add(fn)),
        removeListener: vi.fn((fn) => tabMovedListeners.delete(fn))
      },
      onAttached: { addListener: vi.fn(), removeListener: vi.fn() },
      onDetached: { addListener: vi.fn(), removeListener: vi.fn() },
      onReplaced: {
        addListener: vi.fn((fn) => tabReplacedListeners.add(fn)),
        removeListener: vi.fn((fn) => tabReplacedListeners.delete(fn))
      }
    },
    windows: {
      WINDOW_ID_NONE: -1,
      getCurrent: vi.fn(async (cb?: (win: chrome.windows.Window) => void) => {
        const win = cloneTree(windowsState[0]);
        if (typeof cb === 'function') cb(win);
        return win;
      }),
      get: vi.fn(async (winId: number) => {
        const win = windowsState.find((w) => w.id === winId);
        return win ? cloneTree(win) : cloneTree(windowsState[0]);
      }),
      getAll: vi.fn(async () => cloneTree(windowsState)),
      update: vi.fn(async (winId: number, info: chrome.windows.UpdateInfo) => {
        const win = windowsState.find((w) => w.id === winId);
        if (win) {
          if (info.left !== undefined) win.left = info.left;
          if (info.top !== undefined) win.top = info.top;
          if (info.width !== undefined) win.width = info.width;
          if (info.height !== undefined) win.height = info.height;
          if (info.state !== undefined) win.state = info.state;
          return cloneTree(win);
        }
        return undefined;
      }),
      create: vi.fn(async (createData: chrome.windows.CreateData) => {
        const newWin: chrome.windows.Window = {
          id: windowsState.length + 10,
          focused: Boolean(createData.focused),
          top: createData.top || 0,
          left: createData.left || 0,
          width: createData.width || 800,
          height: createData.height || 600,
          type: createData.type || 'normal',
          state: 'normal',
          incognito: false,
          alwaysOnTop: false
        } as chrome.windows.Window;
        windowsState.push(newWin);
        return cloneTree(newWin);
      }),
      onFocusChanged: {
        addListener: vi.fn((fn) => windowFocusListeners.add(fn)),
        removeListener: vi.fn((fn) => windowFocusListeners.delete(fn))
      },
      onRemoved: {
        addListener: vi.fn(),
        removeListener: vi.fn()
      }
    },
    history: {
      search: vi.fn(async (query: chrome.history.HistoryQuery, cb?: (results: chrome.history.HistoryItem[]) => void) => {
        const results: chrome.history.HistoryItem[] = [
          {
            id: 'h1',
            url: 'https://github.com',
            title: 'GitHub: Let’s build from here',
            lastVisitTime: Date.now() - 1000,
            visitCount: 15
          },
          {
            id: 'h2',
            url: 'https://news.ycombinator.com',
            title: 'Hacker News',
            lastVisitTime: Date.now() - 2000,
            visitCount: 8
          }
        ];
        const filtered = query.text
          ? results.filter((r) => r.title?.toLowerCase().includes(query.text.toLowerCase()) || r.url?.toLowerCase().includes(query.text.toLowerCase()))
          : results;
        if (cb) cb(filtered);
        return filtered;
      })
    },
    alarms: {
      create: vi.fn(async (nameOrAlarmInfo: string | chrome.alarms.AlarmCreateInfo, alarmInfo?: chrome.alarms.AlarmCreateInfo) => {
        const name = typeof nameOrAlarmInfo === 'string' ? nameOrAlarmInfo : '';
        const info = (typeof nameOrAlarmInfo === 'object' ? nameOrAlarmInfo : alarmInfo) || {};
        const alarm: chrome.alarms.Alarm = {
          name,
          scheduledTime: info.when || (info.delayInMinutes ? Date.now() + info.delayInMinutes * 60000 : Date.now()),
          periodInMinutes: info.periodInMinutes
        };
        alarmsMap.set(name, alarm);
        return alarm;
      }),
      get: vi.fn(async (name: string) => alarmsMap.get(name)),
      getAll: vi.fn(async () => Array.from(alarmsMap.values())),
      clear: vi.fn(async (name: string) => {
        const existed = alarmsMap.delete(name);
        return existed;
      }),
      clearAll: vi.fn(async () => {
        alarmsMap.clear();
        return true;
      }),
      onAlarm: {
        addListener: vi.fn((fn) => alarmListeners.add(fn)),
        removeListener: vi.fn((fn) => alarmListeners.delete(fn))
      }
    },
    notifications: {
      create: vi.fn(async (notificationIdOrOptions: string | chrome.notifications.NotificationOptions<true>, options?: chrome.notifications.NotificationOptions<true>) => {
        const id = typeof notificationIdOrOptions === 'string' ? notificationIdOrOptions : `notif_${Date.now()}`;
        const opts = typeof notificationIdOrOptions === 'object' ? notificationIdOrOptions : options || ({} as chrome.notifications.NotificationOptions<true>);
        notificationsMap.set(id, opts);
        return id;
      }),
      clear: vi.fn(async (notificationId: string) => {
        const existed = notificationsMap.delete(notificationId);
        return existed;
      }),
      getAll: vi.fn(async () => {
        const res: Record<string, boolean> = {};
        for (const k of notificationsMap.keys()) res[k] = true;
        return res;
      }),
      onClicked: {
        addListener: vi.fn((fn) => notifClickedListeners.add(fn)),
        removeListener: vi.fn((fn) => notifClickedListeners.delete(fn))
      },
      onButtonClicked: {
        addListener: vi.fn((fn) => notifButtonClickedListeners.add(fn)),
        removeListener: vi.fn((fn) => notifButtonClickedListeners.delete(fn))
      }
    },
    action: {
      setBadgeText: vi.fn(async (details: { text: string }) => {
        badgeText = details.text;
      }),
      getBadgeText: vi.fn(async () => badgeText),
      setBadgeBackgroundColor: vi.fn(async (details: { color: string }) => {
        badgeColor = details.color;
      })
    },
    commands: {
      getAll: vi.fn(async (cb?: (commands: chrome.commands.Command[]) => void) => {
        const list = cloneTree(commandsState);
        if (typeof cb === 'function') cb(list);
        return list;
      })
    },
    sessions: {
      restore: vi.fn(async (_sessionId?: string) => {
        const restoredTab: chrome.tabs.Tab = {
          id: Math.max(0, ...tabsState.map((t) => t.id || 0)) + 1,
          index: tabsState.length,
          windowId: windowsState[0]?.id ?? 1,
          highlighted: true,
          active: true,
          pinned: false,
          incognito: false,
          selected: true,
          discarded: false,
          autoDiscardable: true,
          frozen: false,
          groupId: -1,
          url: 'https://restored.example.com',
          title: 'Restored Tab'
        };
        tabsState.forEach((t) => {
          t.active = false;
        });
        tabsState.push(restoredTab);
        return { lastModified: Date.now(), tab: cloneTree(restoredTab) } as chrome.sessions.Session;
      })
    },
    search: {
      query: vi.fn(async (options: chrome.search.QueryInfo, cb?: () => void) => {
        const text = options.text || '';
        const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(text)}`;
        if (typeof options.tabId === 'number') {
          await mock.tabs.update(options.tabId, { url: searchUrl, active: true });
        } else if (options.disposition === 'NEW_TAB') {
          await mock.tabs.create({ url: searchUrl, active: true });
        } else {
          const activeTab = tabsState.find((t) => t.active) || tabsState[0];
          if (activeTab?.id) {
            await mock.tabs.update(activeTab.id, { url: searchUrl, active: true });
          }
        }
        if (cb) cb();
      })
    },
    permissions: {
      contains: vi.fn(async () => hostPermissionsGranted),
      request: vi.fn(async (perms?: chrome.permissions.Permissions) => {
        hostPermissionsGranted = true;
        for (const listener of permissionAddedListeners) {
          listener(perms || {});
        }
        return true;
      }),
      remove: vi.fn(async (perms?: chrome.permissions.Permissions) => {
        hostPermissionsGranted = false;
        for (const listener of permissionRemovedListeners) {
          listener(perms || {});
        }
        return true;
      }),
      onAdded: {
        addListener: vi.fn((fn) => permissionAddedListeners.add(fn)),
        removeListener: vi.fn((fn) => permissionAddedListeners.delete(fn))
      },
      onRemoved: {
        addListener: vi.fn((fn) => permissionRemovedListeners.add(fn)),
        removeListener: vi.fn((fn) => permissionRemovedListeners.delete(fn))
      }
    },
    i18n: {
      getUILanguage: vi.fn(() => uiLanguageState),
      getAcceptLanguages: vi.fn(async (cb?: (languages: string[]) => void) => {
        const list = [...acceptLanguagesState];
        if (typeof cb === 'function') cb(list);
        return list;
      }),
      detectLanguage: vi.fn(async () => ({
        isReliable: false,
        languages: [] as chrome.i18n.DetectedLanguage[]
      })),
      getMessage: vi.fn((name: string) => name)
    },
    scripting: {
      getRegisteredContentScripts: vi.fn(async (filter?: { ids?: string[] }) => {
        if (filter?.ids) {
          return registeredScripts.filter((s) => filter.ids!.includes(s.id));
        }
        return [...registeredScripts];
      }),
      registerContentScripts: vi.fn(async (scripts: chrome.scripting.RegisteredContentScript[]) => {
        for (const s of scripts) {
          registeredScripts = registeredScripts.filter((existing) => existing.id !== s.id);
          registeredScripts.push(s);
        }
      }),
      unregisterContentScripts: vi.fn(async (filter?: { ids?: string[] }) => {
        if (filter?.ids) {
          registeredScripts = registeredScripts.filter((s) => !filter.ids!.includes(s.id));
        } else {
          registeredScripts = [];
        }
      }),
      executeScript: vi.fn(async () => [])
    },

    // Test helpers to inspect or reset internal states
    __setHostPermissionsGranted: (granted: boolean) => {
      hostPermissionsGranted = granted;
    },
    __setI18nLanguages: (uiLanguage: string, acceptLanguages?: string[]) => {
      uiLanguageState = uiLanguage;
      acceptLanguagesState = acceptLanguages ? [...acceptLanguages] : [uiLanguage];
    },
    __setCommands: (commands: chrome.commands.Command[]) => {
      commandsState = cloneTree(commands);
    },
    __setLocalStorage: (state: Record<string, unknown>) => {
      localStorageState = { ...state };
    },
    __setSessionStorage: (state: Record<string, unknown>) => {
      sessionStorageState = { ...state };
    },
    __setSyncStorage: (state: Record<string, unknown>) => {
      syncStorageState = { ...state };
    },
    __getLocalStorage: () => localStorageState,
    __getSessionStorage: () => sessionStorageState,
    __getSyncStorage: () => syncStorageState,
    __setTabs: (tabs: chrome.tabs.Tab[]) => {
      tabsState = [...tabs];
    },
    __getTabs: () => tabsState,
    __setBookmarksTree: (tree: MockBookmarkNode[]) => {
      bookmarksTree = cloneTree(tree);
    },
    __getBookmarksTree: () => cloneTree(bookmarksTree),
    __resetAll: () => {
      localStorageState = {};
      sessionStorageState = {};
      nextBookmarkId = 100;
      bookmarksTree = [
        {
          id: '0',
          title: 'Root',
          children: [
            { id: '1', parentId: '0', title: 'Bookmarks Bar', children: [] },
            { id: '2', parentId: '0', title: 'Other Bookmarks', children: [] }
          ]
        }
      ];
      tabsState = [
        {
          id: 1,
          index: 0,
          windowId: 10,
          highlighted: true,
          active: true,
          pinned: false,
          incognito: false,
          url: 'https://example.com',
          title: 'Example Domain',
          status: 'complete',
          audible: false,
          discarded: false,
          autoDiscardable: true,
          mutedInfo: { muted: false }
        } as chrome.tabs.Tab
      ];
      windowsState = [
        {
          id: 10,
          focused: true,
          top: 0,
          left: 0,
          width: 1200,
          height: 800,
          type: 'normal',
          state: 'normal',
          incognito: false,
          alwaysOnTop: false
        } as chrome.windows.Window
      ];
      storageListeners.clear();
      tabActivatedListeners.clear();
      tabCreatedListeners.clear();
      tabRemovedListeners.clear();
      tabUpdatedListeners.clear();
      tabReplacedListeners.clear();
      tabMovedListeners.clear();
      windowFocusListeners.clear();
      bookmarkCreatedListeners.clear();
      bookmarkRemovedListeners.clear();
      bookmarkChangedListeners.clear();
      bookmarkMovedListeners.clear();
      runtimeMessageListeners.clear();
      runtimeConnectListeners.clear();
      permissionAddedListeners.clear();
      permissionRemovedListeners.clear();
      hostPermissionsGranted = false;
      uiLanguageState = 'en-US';
      acceptLanguagesState = ['en-US', 'en'];
      registeredScripts = [];
      commandsState = [
        {
          name: '_execute_action',
          description: 'Toggle Arctic Sidebar',
          shortcut: 'Alt+Shift+S'
        }
      ];
      alarmListeners.clear();
      notifClickedListeners.clear();
      notifButtonClickedListeners.clear();
      syncStorageState = {};
      alarmsMap.clear();
      notificationsMap.clear();
      badgeText = '';
      badgeColor = '';
      mock.search.query.mockClear();
      mock.sidePanel.open.mockClear();
      mock.runtime.openOptionsPage.mockClear();
      mock.runtime.sendMessage.mockClear();
      mock.tabs.sendMessage.mockClear();
      mock.permissions.contains.mockClear();
      mock.permissions.request.mockClear();
      mock.permissions.remove.mockClear();
      mock.scripting.getRegisteredContentScripts.mockClear();
      mock.scripting.registerContentScripts.mockClear();
      mock.scripting.unregisterContentScripts.mockClear();
      mock.scripting.executeScript.mockClear();
    },
    __triggerAlarm: async (name: string) => {
      const alarm: chrome.alarms.Alarm = alarmsMap.get(name) || { name, scheduledTime: Date.now() };
      for (const listener of alarmListeners) {
        await listener(alarm);
      }
    },
    __triggerNotifClick: async (notificationId: string) => {
      for (const listener of notifClickedListeners) {
        await listener(notificationId);
      }
    },
    __triggerNotifButtonClick: async (notificationId: string, buttonIndex: number) => {
      for (const listener of notifButtonClickedListeners) {
        await listener(notificationId, buttonIndex);
      }
    },
    __triggerTabReplaced: async (addedTabId: number, removedTabId: number) => {
      const idx = tabsState.findIndex((t) => t.id === removedTabId);
      if (idx !== -1) {
        tabsState[idx] = { ...tabsState[idx], id: addedTabId };
      }
      for (const listener of tabReplacedListeners) {
        await listener(addedTabId, removedTabId);
      }
    },
    __triggerTabUpdated: async (
      tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tabOverrides?: Partial<chrome.tabs.Tab>
    ) => {
      const idx = tabsState.findIndex((t) => t.id === tabId);
      if (idx !== -1) {
        tabsState[idx] = {
          ...tabsState[idx],
          ...(changeInfo.url !== undefined ? { url: changeInfo.url } : {}),
          ...(changeInfo.title !== undefined ? { title: changeInfo.title } : {}),
          ...(changeInfo.status !== undefined ? { status: changeInfo.status } : {}),
          ...(changeInfo.discarded !== undefined ? { discarded: changeInfo.discarded } : {}),
          ...tabOverrides
        };
        for (const listener of tabUpdatedListeners) {
          await listener(tabId, changeInfo, cloneTree(tabsState[idx]));
        }
      }
    },
    __triggerTabRemoved: async (tabId: number, isWindowClosing: boolean = false) => {
      const idx = tabsState.findIndex((t) => t.id === tabId);
      const removed = idx !== -1 ? tabsState.splice(idx, 1)[0] : undefined;
      for (const listener of tabRemovedListeners) {
        await listener(tabId, {
          windowId: removed?.windowId || windowsState[0]?.id || 10,
          isWindowClosing
        });
      }
    },
    __getBadgeColor: () => badgeColor,
    __getBadgeText: () => badgeText
  };

  return mock;
}
