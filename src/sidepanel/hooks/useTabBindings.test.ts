import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { closeInactiveArcticCommandTabs, useTabBindings } from './useTabBindings';
import {
  activateQuickAccessFromEdge,
  handleBookmarkRemoved as handleBackgroundBookmarkRemoved,
  handleTabUpdated as handleBackgroundTabUpdated
} from '../../background/index';
import { mockChrome } from '../../test/setup';

describe('useTabBindings hook', () => {
  beforeEach(() => {
    mockChrome.__resetAll();
  });

  it('tracks open window tabs and identifies active tab and unpinned tabs', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.activeTabId).toBe(1);
    expect(result.current.unpinnedTabs.length).toBe(1);
    expect(result.current.unpinnedTabs[0].url).toBe('https://example.com');
  });

  it('binds a bookmark to a newly created tab on row click (positive)', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-1',
      title: 'GitHub',
      url: 'https://github.com'
    };

    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    // Check binding was created in session storage and state
    const binding = result.current.bindingsByBookmarkId['bm-1'];
    expect(binding).toBeDefined();
    expect(binding.originalUrl).toBe('https://github.com');
    expect(binding.isNavigatedAway).toBe(false);
    expect(result.current.bookmarkIdByTabId[binding.tabId]).toBe('bm-1');
  });

  it('switches to existing tab if already bound to that bookmark', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-1',
      title: 'GitHub',
      url: 'https://github.com'
    };

    // First click creates tab and binds it
    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    const boundTabId = result.current.bindingsByBookmarkId['bm-1'].tabId;
    const initialTabsCount = mockChrome.__getTabs().length;

    // Second click on the same bookmark focuses existing tab without opening a duplicate tab
    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    expect(mockChrome.__getTabs().length).toBe(initialTabsCount);
    expect(result.current.activeTabId).toBe(boundTabId);
  });

  it('detects when a bound tab has navigated away from original bookmarked URL', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-linear',
      title: 'Linear Dashboard',
      url: 'https://linear.app/dashboard'
    };

    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    const boundTabId = result.current.bindingsByBookmarkId['bm-linear'].tabId;

    // Simulate tab navigating to another page
    await act(async () => {
      await mockChrome.tabs.update(boundTabId, { url: 'https://linear.app/issues/100' });
    });

    const updatedBinding = result.current.bindingsByBookmarkId['bm-linear'];
    expect(updatedBinding.isNavigatedAway).toBe(true);
    expect(updatedBinding.currentUrl).toBe('https://linear.app/issues/100');
  });

  it('resets navigated tab back to original bookmarked URL on favicon click', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-linear',
      title: 'Linear Dashboard',
      url: 'https://linear.app/dashboard'
    };

    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    const boundTabId = result.current.bindingsByBookmarkId['bm-linear'].tabId;

    await act(async () => {
      await mockChrome.tabs.update(boundTabId, { url: 'https://linear.app/issues/100' });
    });

    expect(result.current.bindingsByBookmarkId['bm-linear'].isNavigatedAway).toBe(true);

    // Favicon click resets tab URL back to original bookmarked URL
    await act(async () => {
      await result.current.handleFaviconClick(mockBookmark);
    });

    const tabAfterReset = await mockChrome.tabs.get(boundTabId);
    expect(tabAfterReset.url).toBe('https://linear.app/dashboard');
    expect(result.current.bindingsByBookmarkId['bm-linear'].isNavigatedAway).toBe(false);
  });

  it('reloads bound tab via chrome.tabs.reload on handleFaviconDoubleClick and resets URL if navigated away', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-reload',
      title: 'GitHub',
      url: 'https://github.com'
    };

    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    const boundTabId = result.current.bindingsByBookmarkId['bm-reload'].tabId;
    mockChrome.tabs.reload.mockClear();

    // 1. Double-click when on original URL reloads tab via chrome.tabs.reload
    await act(async () => {
      await result.current.handleFaviconDoubleClick(mockBookmark);
    });

    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(boundTabId);
    expect(result.current.tabsByTabId[boundTabId]?.status).toBe('loading');

    // 2. Double-click when navigated away resets URL back to original bookmark URL
    await act(async () => {
      await mockChrome.tabs.update(boundTabId, { url: 'https://github.com/Explore' });
    });
    expect(result.current.bindingsByBookmarkId['bm-reload'].isNavigatedAway).toBe(true);

    await act(async () => {
      await result.current.handleFaviconDoubleClick(mockBookmark);
    });

    const tabAfterDoubleClick = await mockChrome.tabs.get(boundTabId);
    expect(tabAfterDoubleClick.url).toBe('https://github.com');
    expect(result.current.bindingsByBookmarkId['bm-reload'].isNavigatedAway).toBe(false);
  });

  it('cleans up tab binding when tab is closed via handleCloseTab or onRemoved listener', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-close',
      title: 'Twitter',
      url: 'https://x.com'
    };

    await act(async () => {
      await result.current.handleRowClick(mockBookmark);
    });

    const tabId = result.current.bindingsByBookmarkId['bm-close'].tabId;
    expect(result.current.bindingsByBookmarkId['bm-close']).toBeDefined();

    // Close tab
    await act(async () => {
      await result.current.handleCloseTab(tabId);
    });

    expect(result.current.bindingsByBookmarkId['bm-close']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[tabId]).toBeUndefined();
  });

  it('toggles tab audio mute status for both tab object and tab ID (positive)', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const activeTab = result.current.unpinnedTabs[0];
    expect(activeTab.mutedInfo?.muted).toBe(false);

    // Mute via tab object
    await act(async () => {
      await result.current.toggleMuteTab(activeTab);
    });
    let updatedTab = await mockChrome.tabs.get(activeTab.id!);
    expect(updatedTab.mutedInfo?.muted).toBe(true);

    // Unmute via tab ID
    await act(async () => {
      await result.current.toggleMuteTab(activeTab.id!);
    });
    updatedTab = await mockChrome.tabs.get(activeTab.id!);
    expect(updatedTab.mutedInfo?.muted).toBe(false);
  });

  it('navigates active tab from top address bar with URL or Google search fallback', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Positive: Direct URL input
    await act(async () => {
      await result.current.navigateActiveTab('github.com/trending');
    });

    let tab = await mockChrome.tabs.get(1);
    expect(tab.url).toBe('https://github.com/trending');

    // Positive: Search query input uses browser default search engine via chrome.search.query
    await act(async () => {
      await result.current.navigateActiveTab('react component testing');
    });

    expect(mockChrome.search.query).toHaveBeenCalledWith({
      text: 'react component testing',
      tabId: 1
    });
    tab = await mockChrome.tabs.get(1);
    expect(tab.url).toBe('https://www.google.com/search?q=react%20component%20testing');

    // Negative: Empty input does nothing
    await act(async () => {
      await result.current.navigateActiveTab('   ');
    });
    expect(tab.url).toBe('https://www.google.com/search?q=react%20component%20testing');
  });

  it('discards background tabs to save memory', async () => {
    // Add two background tabs
    await mockChrome.tabs.create({ url: 'https://reddit.com', active: false });
    await mockChrome.tabs.create({ url: 'https://youtube.com', active: false });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      const count = await result.current.discardAllBackgroundTabs();
      expect(count).toBe(2);
    });

    const allTabs = mockChrome.__getTabs();
    const backgroundTabs = allTabs.filter((t) => !t.active);
    expect(backgroundTabs.every((t) => t.discarded)).toBe(true);
  });

  it('navigates active tab back in history via goBackActiveTab', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.goBackActiveTab();
    });

    expect(mockChrome.tabs.goBack).toHaveBeenCalledWith(1);
  });

  it('closes all window tabs while keeping the browser window open with a new blank tab', async () => {
    await mockChrome.tabs.create({ url: 'https://site1.com', active: false });
    await mockChrome.tabs.create({ url: 'https://site2.com', active: false });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockChrome.__getTabs().length).toBe(3);

    await act(async () => {
      await result.current.closeAllWindowTabs();
    });

    const remainingTabs = mockChrome.__getTabs();
    expect(remainingTabs.length).toBe(1);
    expect(remainingTabs[0].active).toBe(true);
  });

  it('reloads active tab with and without cache bypass', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Normal reload
    await act(async () => {
      await result.current.reloadActiveTab(false);
    });
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(1, { bypassCache: false });

    // Hard reload (clear cache)
    await act(async () => {
      await result.current.reloadActiveTab(true);
    });
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(1, { bypassCache: true });
  });

  it('reloads specific tab with and without cache bypass via reloadTab', async () => {
    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.reloadTab(42, true);
    });
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(42, { bypassCache: true });
  });

  it('pinMultipleTabs pins multiple tabs to target folder and preserves/moves existing bookmarks', async () => {
    mockChrome.__setBookmarksTree([
      {
        id: '0',
        title: 'Root',
        children: [
          {
            id: '2',
            title: 'Other Bookmarks',
            children: [
              {
                id: '10',
                title: 'Arctic',
                children: [
                  { id: '11', title: 'Quick Access', children: [] },
                  { id: '12', title: 'Home', children: [] }
                ]
              }
            ]
          }
        ]
      }
    ]);

    const tabA = { id: 101, url: 'https://site-a.com', title: 'Site A', windowId: 1 } as chrome.tabs.Tab;
    const tabB = { id: 102, url: 'https://site-b.com', title: 'Site B', windowId: 1 } as chrome.tabs.Tab;
    mockChrome.__setTabs([tabA, tabB]);

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.pinMultipleTabs([tabA, tabB], '12');
    });

    const tree = mockChrome.__getBookmarksTree();
    const home = tree[0].children?.[0].children?.[0].children?.find((c) => c.id === '12');
    expect(home?.children?.length).toBe(2);
    expect(home?.children?.map((c) => c.url)).toEqual(['https://site-a.com', 'https://site-b.com']);

    // Now pin them again to Quick Access (id: '11') - should move rather than create duplicates
    await act(async () => {
      await result.current.pinMultipleTabs([tabA, tabB], '11');
    });

    const updatedTree = mockChrome.__getBookmarksTree();
    const updatedHome = updatedTree[0].children?.[0].children?.[0].children?.find((c) => c.id === '12');
    const updatedQA = updatedTree[0].children?.[0].children?.[0].children?.find((c) => c.id === '11');

    expect(updatedHome?.children?.length).toBe(0);
    expect(updatedQA?.children?.length).toBe(2);
  });

  it('updates bookmark URL and title when docs.new redirects to a Google Document', async () => {
    mockChrome.__setBookmarksTree([
      {
        id: '0',
        title: 'Root',
        children: [
          {
            id: '2',
            title: 'Other Bookmarks',
            children: [
              {
                id: '10',
                title: 'Arctic',
                children: [
                  {
                    id: '12',
                    title: 'Home',
                    children: [
                      { id: 'doc-bm', title: 'New Google Doc', url: 'https://docs.new' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);

    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'doc-bm': {
          bookmarkId: 'doc-bm',
          tabId: 50,
          windowId: 1,
          originalUrl: 'https://docs.new',
          currentUrl: 'https://docs.new',
          currentTitle: 'New Google Doc',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 50: 'doc-bm' }
    });

    mockChrome.__setTabs([
      {
        id: 50,
        windowId: 1,
        url: 'https://docs.new',
        title: 'New Google Doc',
        active: true
      } as chrome.tabs.Tab
    ]);

    renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await mockChrome.tabs.update(50, {
        url: 'https://docs.google.com/document/d/1a2b3c/edit',
        title: 'Sprint Planning - Google Docs'
      } as any);
    });

    expect(mockChrome.bookmarks.update).toHaveBeenCalledWith('doc-bm', {
      url: 'https://docs.google.com/document/d/1a2b3c/edit',
      title: 'Sprint Planning'
    });
  });

  it('reconciles open browser tabs with bookmarks on startup when session is empty (reinstall scenario)', async () => {
    mockChrome.__setTabs([
      {
        id: 77,
        windowId: 10,
        url: 'https://github.com/my-repo',
        title: 'My Repo',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 88,
        windowId: 10,
        url: 'https://random-article.com',
        title: 'Random Article',
        active: true
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Before reconciliation, both tabs are unpinned
    expect(result.current.unpinnedTabs.length).toBe(2);

    const mockBookmarkTree: chrome.bookmarks.BookmarkTreeNode[] = [
      {
        id: 'folder-qa',
        title: 'Quick Access',
        children: [
          {
            id: 'bm-github',
            title: 'My GitHub Repo',
            url: 'https://github.com/my-repo/'
          }
        ]
      }
    ];

    await act(async () => {
      await result.current.reconcileTabsWithBookmarks(mockBookmarkTree);
    });

    // Tab 77 is now bound to 'bm-github'
    expect(result.current.bookmarkIdByTabId[77]).toBe('bm-github');
    expect(result.current.bindingsByBookmarkId['bm-github']).toBeDefined();
    expect(result.current.bindingsByBookmarkId['bm-github'].tabId).toBe(77);

    // Only tab 88 remains in unpinnedTabs
    expect(result.current.unpinnedTabs.length).toBe(1);
    expect(result.current.unpinnedTabs[0].id).toBe(88);
  });

  it('manages space scoping with setTabSpace and moveTabsToSpace', async () => {
    mockChrome.__setTabs([
      {
        id: 101,
        windowId: 10,
        url: 'https://work.slack.com',
        title: 'Slack',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 102,
        windowId: 10,
        url: 'https://youtube.com',
        title: 'YouTube',
        active: false
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings('space-work'));
    await act(async () => {
      await Promise.resolve();
    });

    // Explicitly set space for tab 101
    await act(async () => {
      await result.current.setTabSpace(101, 'space-work');
    });

    expect(result.current.tabSpaceByTabId[101]).toBe('space-work');

    // Move multiple tabs to personal space
    await act(async () => {
      await result.current.moveTabsToSpace([101, 102], 'space-personal');
    });

    expect(result.current.tabSpaceByTabId[101]).toBe('space-personal');
    expect(result.current.tabSpaceByTabId[102]).toBe('space-personal');
  });

  it('closes only the specified space unpinned tabs via closeSpaceUnpinnedTabs', async () => {
    mockChrome.__setTabs([
      {
        id: 201,
        windowId: 10,
        url: 'https://tab1.com',
        title: 'Tab 1',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 202,
        windowId: 10,
        url: 'https://tab2.com',
        title: 'Tab 2',
        active: true
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Close only tab 201
    await act(async () => {
      await result.current.closeSpaceUnpinnedTabs([201]);
    });

    expect(mockChrome.tabs.remove).toHaveBeenCalledWith([201]);
  });

  it('excludes Arctic Command / newtab tabs from unpinnedTabs until the user searches or navigates', async () => {
    mockChrome.__setTabs([
      {
        id: 301,
        windowId: 10,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 302,
        windowId: 10,
        url: 'chrome-extension://mock-extension-id/command.html',
        title: 'Arctic Command',
        active: true
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // While Arctic Command is open, tab 302 is NOT in Today's Tabs (unpinnedTabs)
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([301]);

    // Once user searches for something and tab 302 navigates to a search URL, it appears in Today's Tabs
    await act(async () => {
      await mockChrome.tabs.update(302, {
        url: 'https://www.youtube.com/results?search_query=music',
        title: 'music - YouTube'
      } as any);
    });

    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([301, 302]);
    expect(result.current.unpinnedTabs.find((t) => t.id === 302)?.title).toBe('music - YouTube');
  });

  it('unpins an open bound tab via unpinBookmarkTab so it immediately appears in unpinnedTabs and is not re-bound by reconcileTabsWithBookmarks', async () => {
    mockChrome.__setTabs([
      {
        id: 401,
        windowId: 10,
        url: 'https://linear.app/issue/123',
        title: 'Linear Issue 123',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-linear': {
          bookmarkId: 'bm-linear',
          tabId: 401,
          windowId: 10,
          originalUrl: 'https://linear.app/issue/123',
          currentUrl: 'https://linear.app/issue/123',
          currentTitle: 'Linear Issue 123',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 401: 'bm-linear' }
    });

    const { result } = renderHook(() => useTabBindings('space-work'));
    await act(async () => {
      await Promise.resolve();
    });

    // Initially bound to bm-linear, so unpinnedTabs is empty
    expect(result.current.unpinnedTabs).toHaveLength(0);

    // Unpin the bookmark in space-work
    await act(async () => {
      await result.current.unpinBookmarkTab(
        {
          id: 'bm-linear',
          title: 'Linear Issue 123',
          url: 'https://linear.app/issue/123'
        },
        'space-work'
      );
    });

    // Tab 401 is now unbound and assigned to space-work
    expect(result.current.bindingsByBookmarkId['bm-linear']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[401]).toBeUndefined();
    expect(result.current.tabSpaceByTabId[401]).toBe('space-work');
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([401]);

    // Even if reconcileTabsWithBookmarks runs while bookmark tree still has bm-linear, it must NOT re-bind tab 401
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks([
        {
          id: 'folder-work',
          title: 'Work',
          children: [
            {
              id: 'bm-linear',
              title: 'Linear Issue 123',
              url: 'https://linear.app/issue/123'
            }
          ]
        }
      ]);
    });

    expect(result.current.bookmarkIdByTabId[401]).toBeUndefined();
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([401]);
  });

  it('closes opened empty Arctic Command tabs when focus switches to another tab or Cmd+T is pressed repeatedly', async () => {
    mockChrome.__setTabs([
      {
        id: 501,
        windowId: 10,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 502,
        windowId: 10,
        url: 'chrome-extension://mock-extension-id/command.html',
        title: 'Arctic Command',
        active: true
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Pressing Cmd+T opens another empty Arctic Command tab (id: 503) and focuses it
    await act(async () => {
      await mockChrome.tabs.create({
        url: 'chrome-extension://mock-extension-id/command.html',
        active: true,
        windowId: 10
      });
    });

    // Previous empty Arctic Command tab (502) should be closed automatically, leaving 501 and 503
    expect(mockChrome.__getTabs().map((t) => t.id)).toEqual([501, 503]);

    // Now switch focus to the existing Hacker News tab (501)
    await act(async () => {
      await result.current.focusTab(501);
    });

    // The unfocused empty Arctic Command tab (503) is also closed automatically
    expect(mockChrome.__getTabs().map((t) => t.id)).toEqual([501]);
    expect(result.current.activeTabId).toBe(501);
  });

  it('reconciles sleeping tabs with pendingUrl and session-restored tabs whose URL arrives asynchronously via onUpdated', async () => {
    mockChrome.__setTabs([
      {
        id: 601,
        windowId: 10,
        url: '',
        pendingUrl: 'https://linear.app/team/inbox',
        title: 'Linear Inbox',
        discarded: true,
        active: false
      } as chrome.tabs.Tab,
      {
        id: 602,
        windowId: 10,
        url: '',
        pendingUrl: '',
        title: '',
        discarded: true,
        status: 'loading',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 603,
        windowId: 10,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({});

    const bookmarkTree: chrome.bookmarks.BookmarkTreeNode[] = [
      {
        id: 'folder-work',
        title: 'Work',
        children: [
          {
            id: 'bm-linear',
            title: 'Linear',
            url: 'https://linear.app/team/inbox'
          },
          {
            id: 'bm-figma',
            title: 'Figma Design',
            url: 'https://figma.com/file/abc'
          }
        ]
      }
    ];

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks(bookmarkTree);
    });

    // Sleeping tab 601 (with pendingUrl) is bound immediately
    expect(result.current.bookmarkIdByTabId[601]).toBe('bm-linear');
    expect(result.current.bindingsByBookmarkId['bm-linear']?.tabId).toBe(601);

    // Tab 602 did not have its URL yet; now simulate Chrome populating its URL during session restore
    await act(async () => {
      await mockChrome.__triggerTabUpdated(602, {
        url: 'https://www.figma.com/file/abc',
        title: 'Figma Design',
        status: 'complete'
      });
      await Promise.resolve();
    });

    // Tab 602 is automatically reconciled to bm-figma and removed from Today's Tabs
    expect(result.current.bookmarkIdByTabId[602]).toBe('bm-figma');
    expect(result.current.bindingsByBookmarkId['bm-figma']?.tabId).toBe(602);
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([603]);
  });

  it('persists navigated-away bindings across browser restarts (isWindowClosing: true) and cleans them up on normal tab close', async () => {
    mockChrome.__setTabs([
      {
        id: 701,
        windowId: 10,
        url: 'https://github.com',
        title: 'GitHub',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({});

    const bookmarkTree: chrome.bookmarks.BookmarkTreeNode[] = [
      {
        id: 'folder-home',
        title: 'Home',
        children: [
          {
            id: 'bm-gh',
            title: 'GitHub',
            url: 'https://github.com'
          }
        ]
      }
    ];

    const firstMount = renderHook(() => useTabBindings());
    await act(async () => {
      await firstMount.result.current.reconcileTabsWithBookmarks(bookmarkTree);
    });
    expect(firstMount.result.current.bookmarkIdByTabId[701]).toBe('bm-gh');

    // Navigate the bound GitHub tab deep into a pull request page
    await act(async () => {
      await mockChrome.__triggerTabUpdated(701, {
        url: 'https://github.com/facebook/react/pull/9999',
        title: 'PR #9999',
        status: 'complete'
      });
    });
    expect(firstMount.result.current.bindingsByBookmarkId['bm-gh']?.isNavigatedAway).toBe(true);

    // Simulate browser quit: Chrome fires onRemoved with isWindowClosing: true and wipes session storage
    await act(async () => {
      await mockChrome.__triggerTabRemoved(701, true);
    });
    firstMount.unmount();

    // Verify persistedBindingsByBookmarkId survived window closing!
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
        'bm-gh'
      ]?.currentUrl
    ).toBe('https://github.com/facebook/react/pull/9999');

    // Simulate browser restart: session storage is empty, and restored tab gets a brand-new tabId (850) in sleeping state
    mockChrome.__setSessionStorage({});
    mockChrome.__setTabs([
      {
        id: 850,
        windowId: 10,
        url: 'https://github.com/facebook/react/pull/9999',
        title: 'PR #9999',
        discarded: true,
        active: false
      } as chrome.tabs.Tab
    ]);

    const afterRestart = renderHook(() => useTabBindings());
    await act(async () => {
      await afterRestart.result.current.reconcileTabsWithBookmarks(bookmarkTree);
    });

    // Sleeping navigated-away tab 850 is re-linked to bm-gh instead of falling into Today's Tabs!
    expect(afterRestart.result.current.bookmarkIdByTabId[850]).toBe('bm-gh');
    expect(afterRestart.result.current.bindingsByBookmarkId['bm-gh']?.isNavigatedAway).toBe(true);
    expect(afterRestart.result.current.unpinnedTabs).toHaveLength(0);

    // Now close tab 850 normally (isWindowClosing: false) -> persisted binding should be removed
    await act(async () => {
      await mockChrome.__triggerTabRemoved(850, false);
    });
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
        'bm-gh'
      ]
    ).toBeUndefined();
  });

  it('wakes and binds canonical-redirected sleeping tabs (e.g. Gmail, Google Docs ?tab=t.0) without opening duplicate tabs', async () => {
    mockChrome.__setSessionStorage({});
    mockChrome.__setLocalStorage({});
    mockChrome.__setTabs([
      {
        id: 901,
        windowId: 10,
        url: 'https://mail.google.com/mail/u/0/#inbox',
        title: 'Inbox - Gmail',
        discarded: true,
        active: false
      } as chrome.tabs.Tab,
      {
        id: 902,
        windowId: 10,
        url: 'https://docs.google.com/document/d/1DocAbcXYZ/edit?tab=t.0',
        title: 'Project Spec - Google Docs',
        discarded: true,
        active: false
      } as chrome.tabs.Tab
    ]);

    const gmailBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-gmail',
      title: 'Gmail',
      url: 'https://gmail.com'
    };
    const docBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-doc',
      title: 'Project Spec',
      url: 'https://docs.google.com/document/d/1DocAbcXYZ/edit?usp=sharing'
    };

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    mockChrome.tabs.create.mockClear();

    // Even BEFORE reconcileTabsWithBookmarks runs, clicking the Gmail bookmark wakes sleeping tab 901 instead of creating a duplicate!
    await act(async () => {
      await result.current.handleRowClick(gmailBookmark);
    });

    expect(mockChrome.tabs.create).not.toHaveBeenCalled();
    expect(result.current.bookmarkIdByTabId[901]).toBe('bm-gmail');
    expect(result.current.activeTabId).toBe(901);

    // Running reconcileTabsWithBookmarks also links the redirected sleeping Google Doc tab 902
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks([
        { id: 'folder-qa', title: 'Quick Access', children: [gmailBookmark, docBookmark] }
      ]);
    });

    expect(result.current.bookmarkIdByTabId[902]).toBe('bm-doc');
    expect(result.current.unpinnedTabs).toHaveLength(0);
  });

  it('migrates bookmark bindings and tab space assignments when Chrome replaces a sleeping/discarded tab ID via onReplaced', async () => {
    mockChrome.__setTabs([
      {
        id: 950,
        windowId: 10,
        url: 'https://notion.so/workspace',
        title: 'Notion',
        discarded: true,
        active: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-notion': {
          bookmarkId: 'bm-notion',
          tabId: 950,
          windowId: 10,
          originalUrl: 'https://notion.so/workspace',
          currentUrl: 'https://notion.so/workspace',
          currentTitle: 'Notion',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 950: 'bm-notion' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.bookmarkIdByTabId[950]).toBe('bm-notion');

    // Simulate Chrome replacing discarded tab 950 with tab 951 on wake
    await act(async () => {
      await mockChrome.__triggerTabReplaced(951, 950);
    });

    expect(result.current.bookmarkIdByTabId[950]).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[951]).toBe('bm-notion');
    expect(result.current.bindingsByBookmarkId['bm-notion']?.tabId).toBe(951);
    expect(result.current.unpinnedTabs).toHaveLength(0);
  });

  it('gates auto-archive tab closing until after bookmark reconciliation runs so sleeping pinned tabs are never closed prematurely', async () => {
    const twoDaysAgo = Date.now() - 48 * 60 * 60 * 1000;
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        url: 'https://active.com',
        title: 'Active Tab',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 2,
        windowId: 10,
        url: 'https://linear.app',
        title: 'Sleeping Pinned Linear',
        discarded: true,
        active: false
      } as chrome.tabs.Tab,
      {
        id: 3,
        windowId: 10,
        url: 'https://old-temp.com',
        title: 'Old Unpinned Tab',
        discarded: true,
        active: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({});
    mockChrome.__setLocalStorage({
      autoArchiveInterval: '12h',
      tabOpenedAt: {
        1: twoDaysAgo,
        2: twoDaysAgo,
        3: twoDaysAgo
      }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Before reconcileTabsWithBookmarks runs, NEITHER tab 2 nor tab 3 was closed prematurely!
    expect(mockChrome.__getTabs().map((t) => t.id)).toEqual([1, 2, 3]);

    // Now reconcile bookmarks (binding tab 2 to bm-linear) and re-run session/archive check
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks([
        {
          id: 'folder-work',
          title: 'Work',
          children: [{ id: 'bm-linear', title: 'Linear', url: 'https://linear.app' }]
        }
      ]);
      await result.current.refreshBindings();
    });

    // Bound sleeping tab 2 is preserved, while expired unpinned tab 3 is archived!
    expect(mockChrome.__getTabs().map((t) => t.id)).toEqual([1, 2]);
    expect(result.current.bookmarkIdByTabId[2]).toBe('bm-linear');
  });

  it('migrates bookmark bindings when chrome.tabs.discard returns a new tab ID in discardTab and discardAllBackgroundTabs', async () => {
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        url: 'https://active.com',
        title: 'Active',
        active: true,
        discarded: false
      } as chrome.tabs.Tab,
      {
        id: 10,
        windowId: 10,
        url: 'https://github.com',
        title: 'GitHub',
        active: false,
        discarded: false
      } as chrome.tabs.Tab,
      {
        id: 20,
        windowId: 10,
        url: 'https://figma.com',
        title: 'Figma',
        active: false,
        discarded: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-gh': {
          bookmarkId: 'bm-gh',
          tabId: 10,
          windowId: 10,
          originalUrl: 'https://github.com',
          currentUrl: 'https://github.com',
          currentTitle: 'GitHub',
          isNavigatedAway: false
        },
        'bm-figma': {
          bookmarkId: 'bm-figma',
          tabId: 20,
          windowId: 10,
          originalUrl: 'https://figma.com',
          currentUrl: 'https://figma.com',
          currentTitle: 'Figma',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 10: 'bm-gh', 20: 'bm-figma' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Mock chrome.tabs.discard to swap tab IDs (10 -> 110, 20 -> 120) as older/certain Chromium builds do
    mockChrome.tabs.discard
      .mockImplementationOnce(async () => {
        const tabs = mockChrome.__getTabs();
        const t = tabs.find((x) => x.id === 10)!;
        t.id = 110;
        t.discarded = true;
        return { ...t };
      })
      .mockImplementationOnce(async () => {
        const tabs = mockChrome.__getTabs();
        const t = tabs.find((x) => x.id === 20)!;
        t.id = 120;
        t.discarded = true;
        return { ...t };
      });

    await act(async () => {
      await result.current.discardTab(10);
    });
    expect(result.current.bookmarkIdByTabId[110]).toBe('bm-gh');
    expect(result.current.bindingsByBookmarkId['bm-gh']?.tabId).toBe(110);

    await act(async () => {
      await result.current.discardAllBackgroundTabs();
    });
    expect(result.current.bookmarkIdByTabId[120]).toBe('bm-figma');
    expect(result.current.bindingsByBookmarkId['bm-figma']?.tabId).toBe(120);
  });

  it('does not open duplicate tabs when chrome.windows.update rejects during handleRowClick, handleFaviconClick, or handleFaviconDoubleClick', async () => {
    mockChrome.__setTabs([
      {
        id: 42,
        windowId: 10,
        url: 'https://github.com/pulls',
        title: 'Pull Requests',
        active: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-gh': {
          bookmarkId: 'bm-gh',
          tabId: 42,
          windowId: 10,
          originalUrl: 'https://github.com',
          currentUrl: 'https://github.com/pulls',
          currentTitle: 'Pull Requests',
          isNavigatedAway: true
        }
      },
      bookmarkIdByTabId: { 42: 'bm-gh' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    mockChrome.windows.update.mockRejectedValue(new Error('Window focus temporarily unavailable'));
    mockChrome.tabs.create.mockClear();

    const ghBm: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-gh',
      title: 'GitHub',
      url: 'https://github.com'
    };

    await act(async () => {
      await result.current.handleRowClick(ghBm);
      await result.current.handleFaviconClick(ghBm);
      await result.current.handleFaviconDoubleClick(ghBm);
    });

    // Must NEVER fall through to creating a duplicate tab when windows.update throws!
    expect(mockChrome.tabs.create).not.toHaveBeenCalled();

    // Reset mock implementation for subsequent tests
    mockChrome.windows.update.mockResolvedValue(undefined);
  });

  it('cleans up persistedBindingsByBookmarkId on handleCloseTab, unpinBookmarkTab, and closeAllWindowTabs', async () => {
    mockChrome.__setTabs([
      {
        id: 11,
        windowId: 10,
        url: 'https://a.com/sub',
        title: 'A',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 12,
        windowId: 10,
        url: 'https://b.com/sub',
        title: 'B',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 13,
        windowId: 10,
        url: 'https://c.com/sub',
        title: 'C',
        active: false
      } as chrome.tabs.Tab
    ]);

    const initialBindings = {
      'bm-a': {
        bookmarkId: 'bm-a',
        tabId: 11,
        windowId: 10,
        originalUrl: 'https://a.com',
        currentUrl: 'https://a.com/sub',
        currentTitle: 'A',
        isNavigatedAway: true
      },
      'bm-b': {
        bookmarkId: 'bm-b',
        tabId: 12,
        windowId: 10,
        originalUrl: 'https://b.com',
        currentUrl: 'https://b.com/sub',
        currentTitle: 'B',
        isNavigatedAway: true
      },
      'bm-c': {
        bookmarkId: 'bm-c',
        tabId: 13,
        windowId: 10,
        originalUrl: 'https://c.com',
        currentUrl: 'https://c.com/sub',
        currentTitle: 'C',
        isNavigatedAway: true
      }
    };

    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: initialBindings,
      bookmarkIdByTabId: { 11: 'bm-a', 12: 'bm-b', 13: 'bm-c' }
    });
    mockChrome.__setLocalStorage({
      persistedBindingsByBookmarkId: {
        'bm-a': { ...initialBindings['bm-a'], updatedAt: 1 },
        'bm-b': { ...initialBindings['bm-b'], updatedAt: 1 },
        'bm-c': { ...initialBindings['bm-c'], updatedAt: 1 }
      }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // 1. handleCloseTab removes bm-a from persistedBindingsByBookmarkId
    await act(async () => {
      await result.current.handleCloseTab(11);
    });
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
        'bm-a'
      ]
    ).toBeUndefined();
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
        'bm-b'
      ]
    ).toBeDefined();

    // 2. unpinBookmarkTab removes bm-b from persistedBindingsByBookmarkId
    await act(async () => {
      await result.current.unpinBookmarkTab({ id: 'bm-b', title: 'B', url: 'https://b.com' });
    });
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
        'bm-b'
      ]
    ).toBeUndefined();
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, any>)?.[
        'bm-c'
      ]
    ).toBeDefined();

    // 3. closeAllWindowTabs clears all remaining persistedBindingsByBookmarkId
    await act(async () => {
      await result.current.closeAllWindowTabs();
    });
    expect(mockChrome.__getLocalStorage().persistedBindingsByBookmarkId).toBeUndefined();
  });

  it('increments _faviconRev across reloads and clears stale favIconUrl when Chrome omits favIconUrl on complete', async () => {
    mockChrome.__setTabs([
      {
        id: 55,
        windowId: 10,
        url: 'https://portal.example.com',
        title: 'Portal',
        favIconUrl: 'https://portal.example.com/favicon.ico',
        status: 'complete',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-portal': {
          bookmarkId: 'bm-portal',
          tabId: 55,
          windowId: 10,
          originalUrl: 'https://portal.example.com',
          currentUrl: 'https://portal.example.com',
          currentTitle: 'Portal',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 55: 'bm-portal' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // 1. reloadTab bumps _faviconRev
    await act(async () => {
      await result.current.reloadTab(55);
    });
    const revAfterReloadCall = (result.current.tabsByTabId[55] as { _faviconRev?: number })
      ._faviconRev;
    expect(revAfterReloadCall).toBeGreaterThanOrEqual(1);

    // 2. Slow/error reload completes WITHOUT favIconUrl on tab -> stale favIconUrl is cleared instead of leaked
    await act(async () => {
      await mockChrome.__triggerTabUpdated(
        55,
        { status: 'complete' },
        { favIconUrl: undefined }
      );
    });
    expect(result.current.tabsByTabId[55].favIconUrl).toBeUndefined();
    const revAfterErrorComplete = (result.current.tabsByTabId[55] as { _faviconRev?: number })
      ._faviconRev!;
    expect(revAfterErrorComplete).toBeGreaterThan(revAfterReloadCall!);

    // 3. Subsequent healthy reload emits the original favIconUrl -> restores favIconUrl and bumps _faviconRev
    await act(async () => {
      await mockChrome.__triggerTabUpdated(
        55,
        { status: 'complete', favIconUrl: 'https://portal.example.com/favicon.ico' },
        { favIconUrl: 'https://portal.example.com/favicon.ico' }
      );
    });
    expect(result.current.tabsByTabId[55].favIconUrl).toBe(
      'https://portal.example.com/favicon.ico'
    );
    expect(
      (result.current.tabsByTabId[55] as { _faviconRev?: number })._faviconRev
    ).toBeGreaterThan(revAfterErrorComplete);
  });

  it('auto-archive protects active tabs in secondary windows, native pinned tabs, and audible tabs, and keeps at least 1 tab per window', async () => {
    const expiredTimestamp = Date.now() - 48 * 60 * 60 * 1000; // 48h ago
    mockChrome.__setTabs([
      // Window 10 (current window): active tab + expired pinned tab + expired audible tab + expired normal tab
      {
        id: 101,
        windowId: 10,
        url: 'https://active-win10.com',
        title: 'Active Win 10',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 102,
        windowId: 10,
        url: 'https://pinned-win10.com',
        title: 'Pinned Win 10',
        active: false,
        pinned: true
      } as chrome.tabs.Tab,
      {
        id: 103,
        windowId: 10,
        url: 'https://audible-win10.com',
        title: 'Music Win 10',
        active: false,
        audible: true
      } as chrome.tabs.Tab,
      {
        id: 104,
        windowId: 10,
        url: 'https://expired-win10.com',
        title: 'Expired Win 10',
        active: false
      } as chrome.tabs.Tab,
      // Window 20 (secondary window): active tab + expired background tab
      {
        id: 201,
        windowId: 20,
        url: 'https://active-win20.com',
        title: 'Active Win 20',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 202,
        windowId: 20,
        url: 'https://expired-win20.com',
        title: 'Expired Win 20',
        active: false
      } as chrome.tabs.Tab
    ]);

    mockChrome.__setLocalStorage({
      autoArchiveInterval: '24h',
      tabOpenedAt: {
        101: expiredTimestamp,
        102: expiredTimestamp,
        103: expiredTimestamp,
        104: expiredTimestamp,
        201: expiredTimestamp,
        202: expiredTimestamp
      }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // Reconcile bookmarks so hasReconciledBookmarksRef becomes true
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks([]);
    });

    // Run refreshBindings (loadSessionState) to trigger auto-archive
    await act(async () => {
      await result.current.refreshBindings();
    });

    const remainingTabIds = mockChrome.__getTabs().map((t) => t.id);
    // Expired background tabs 104 and 202 are closed
    expect(remainingTabIds).not.toContain(104);
    expect(remainingTabIds).not.toContain(202);
    // Active tab in window 10 (101), native pinned tab (102), audible tab (103), and active tab in window 20 (201) are preserved!
    expect(remainingTabIds).toEqual(expect.arrayContaining([101, 102, 103, 201]));
  });

  it('closeAllWindowTabs preserves session and persisted bindings belonging to other open browser windows', async () => {
    mockChrome.__setTabs([
      {
        id: 11,
        windowId: 10,
        url: 'https://win10.com',
        title: 'Win 10 Bound',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 22,
        windowId: 20,
        url: 'https://win20.com',
        title: 'Win 20 Bound',
        active: true
      } as chrome.tabs.Tab
    ]);

    const bindingWin10 = {
      bookmarkId: 'bm-win10',
      tabId: 11,
      windowId: 10,
      originalUrl: 'https://win10.com',
      currentUrl: 'https://win10.com/sub',
      currentTitle: 'Win 10 Bound',
      isNavigatedAway: true
    };
    const bindingWin20 = {
      bookmarkId: 'bm-win20',
      tabId: 22,
      windowId: 20,
      originalUrl: 'https://win20.com',
      currentUrl: 'https://win20.com/sub',
      currentTitle: 'Win 20 Bound',
      isNavigatedAway: true
    };

    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-win10': bindingWin10,
        'bm-win20': bindingWin20
      },
      bookmarkIdByTabId: {
        11: 'bm-win10',
        22: 'bm-win20'
      }
    });
    mockChrome.__setLocalStorage({
      persistedBindingsByBookmarkId: {
        'bm-win10': { ...bindingWin10, updatedAt: 1 },
        'bm-win20': { ...bindingWin20, updatedAt: 1 }
      }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.closeAllWindowTabs();
    });

    // Window 10's binding is removed, but Window 20's binding and persisted entry remain intact!
    expect(result.current.bindingsByBookmarkId['bm-win10']).toBeUndefined();
    expect(result.current.bindingsByBookmarkId['bm-win20']).toBeDefined();
    expect(result.current.bookmarkIdByTabId[22]).toBe('bm-win20');
    const persisted = mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<
      string,
      unknown
    >;
    expect(persisted?.['bm-win10']).toBeUndefined();
    expect(persisted?.['bm-win20']).toBeDefined();
  });

  it('maintains stable callback identities across tab updates and does not resurrect deleted bindings on rapid sequential actions', async () => {
    mockChrome.__setTabs([
      {
        id: 31,
        windowId: 10,
        url: 'https://a.example.com',
        title: 'A',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 32,
        windowId: 10,
        url: 'https://b.example.com',
        title: 'B',
        active: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-a': {
          bookmarkId: 'bm-a',
          tabId: 31,
          windowId: 10,
          originalUrl: 'https://a.example.com',
          currentUrl: 'https://a.example.com',
          currentTitle: 'A',
          isNavigatedAway: false
        },
        'bm-b': {
          bookmarkId: 'bm-b',
          tabId: 32,
          windowId: 10,
          originalUrl: 'https://b.example.com',
          currentUrl: 'https://b.example.com',
          currentTitle: 'B',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 31: 'bm-a', 32: 'bm-b' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    const initialHandleRowClick = result.current.handleRowClick;
    const initialHandleFaviconClick = result.current.handleFaviconClick;
    const initialHandleCloseTab = result.current.handleCloseTab;
    const initialToggleMuteTab = result.current.toggleMuteTab;

    // Trigger a tab navigation update that mutates bindingsByBookmarkId and windowTabs
    await act(async () => {
      await mockChrome.__triggerTabUpdated(31, {
        url: 'https://a.example.com/deep',
        title: 'A Deep'
      });
    });

    // Callback references stay stable so sidebar rows don't unnecessarily re-render
    expect(result.current.handleRowClick).toBe(initialHandleRowClick);
    expect(result.current.handleFaviconClick).toBe(initialHandleFaviconClick);
    expect(result.current.handleCloseTab).toBe(initialHandleCloseTab);
    expect(result.current.toggleMuteTab).toBe(initialToggleMuteTab);

    // Rapidly close tab 31 and immediately click bookmark C in the same tick before React re-renders
    const bookmarkC: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-c',
      title: 'C',
      url: 'https://c.example.com'
    };
    await act(async () => {
      await result.current.handleCloseTab(31);
      await result.current.handleRowClick(bookmarkC);
    });

    // Closed bookmark bm-a must NOT be resurrected by handleRowClick
    expect(result.current.bindingsByBookmarkId['bm-a']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[31]).toBeUndefined();
    expect(result.current.bindingsByBookmarkId['bm-c']).toBeDefined();
  });

  it('handles local file:// HTML files in address bar without redirecting to Google search', async () => {
    const localUrl = 'file:///Users/sumit/Desktop/demo.html';
    const otherLocalUrl = 'file:///Users/sumit/Desktop/other.html';
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        url: localUrl,
        title: 'Local Demo',
        active: true,
        status: 'complete'
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    mockChrome.search.query.mockClear();
    mockChrome.tabs.reload.mockClear();
    mockChrome.tabs.update.mockClear();

    // Pressing Enter on the same local HTML file URL reloads it directly (never searches Google)
    await act(async () => {
      await result.current.navigateActiveTab(localUrl);
    });
    expect(mockChrome.search.query).not.toHaveBeenCalled();
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(1, { bypassCache: true });

    // Navigating to a different local HTML file URL updates tab directly (never searches Google)
    await act(async () => {
      await result.current.navigateActiveTab(otherLocalUrl);
    });
    expect(mockChrome.search.query).not.toHaveBeenCalled();
    expect(mockChrome.tabs.update).toHaveBeenCalledWith(1, { url: otherLocalUrl, active: true });
    const tab = await mockChrome.tabs.get(1);
    expect(tab.url).toBe(otherLocalUrl);
  });

  it('reloads, single-click resets, and double-click reloads local file:// HTML tabs cleanly without getting stuck loading', async () => {
    const localUrl = 'file:///Users/sumit/Desktop/report.html';
    const localHashUrl = 'file:///Users/sumit/Desktop/report.html#section2';
    mockChrome.__setTabs([
      {
        id: 70,
        windowId: 10,
        url: localUrl,
        title: 'Local Report',
        active: true,
        status: 'complete'
      } as chrome.tabs.Tab
    ]);

    const localBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-local-html',
      title: 'Local Report',
      url: localUrl
    };

    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-local-html': {
          bookmarkId: 'bm-local-html',
          tabId: 70,
          windowId: 10,
          originalUrl: localUrl,
          currentUrl: localUrl,
          currentTitle: 'Local Report',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 70: 'bm-local-html' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Header reload bypasses cache for local file:// tabs
    mockChrome.tabs.reload.mockClear();
    await act(async () => {
      await result.current.reloadActiveTab(false);
    });
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(70, { bypassCache: true });

    // 2. Double-click reload when local HTML finishes loading immediately does NOT leave status stuck in 'loading'
    mockChrome.tabs.reload.mockImplementationOnce(async (tabId?: number) => {
      if (typeof tabId === 'number') {
        await mockChrome.__triggerTabUpdated(tabId, { status: 'complete' });
      }
    });
    await act(async () => {
      await result.current.handleFaviconDoubleClick(localBookmark);
    });
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(70, { bypassCache: true });
    expect(result.current.tabsByTabId[70]?.status).toBe('complete');

    // 3. Single-click favicon resets hash-drifted local HTML file and reloads from disk
    await act(async () => {
      await mockChrome.tabs.update(70, { url: localHashUrl });
    });
    mockChrome.tabs.reload.mockClear();
    mockChrome.tabs.update.mockClear();

    await act(async () => {
      await result.current.handleFaviconClick(localBookmark);
    });
    expect(mockChrome.tabs.update).toHaveBeenCalledWith(70, { url: localUrl, active: true });
    expect(mockChrome.tabs.reload).toHaveBeenCalledWith(70, { bypassCache: true });

    // 4. Surfaces local file access notice if Chrome blocks navigating/reloading file:// URL
    mockChrome.tabs.reload.mockRejectedValueOnce(
      new Error('Cannot navigate to a file URL without local file access.')
    );
    mockChrome.tabs.update.mockRejectedValueOnce(
      new Error('Cannot navigate to a file URL without local file access.')
    );
    await act(async () => {
      await result.current.reloadTab(70, false);
    });
    expect(result.current.fileAccessNoticeVisible).toBe(true);
    await act(async () => {
      result.current.dismissFileAccessNotice();
    });
    expect(result.current.fileAccessNoticeVisible).toBe(false);
  });

  it('silently cleans up binding without warning or spawning a blank tab when handleCloseTab targets an already-closed tab', async () => {
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        url: 'https://example.com',
        title: 'Remaining Tab',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-stale': {
          bookmarkId: 'bm-stale',
          tabId: 999999,
          windowId: 10,
          originalUrl: 'https://stale.example.com',
          currentUrl: 'https://stale.example.com',
          currentTitle: 'Stale Tab',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 999999: 'bm-stale' }
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockChrome.tabs.remove.mockRejectedValueOnce(new Error('No tab with id: 999999.'));
    mockChrome.tabs.create.mockClear();

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.handleCloseTab(999999);
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(mockChrome.tabs.create).not.toHaveBeenCalled();
    expect(result.current.bindingsByBookmarkId['bm-stale']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[999999]).toBeUndefined();
    warnSpy.mockRestore();
  });

  it('deduplicates rapid double-click URL resets on Quick Access tiles and silences expected Navigation rejected warnings', async () => {
    const bookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-qa-race',
      title: 'Gmail',
      url: 'https://mail.google.com/mail/u/0/#inbox'
    };
    mockChrome.__setTabs([
      {
        id: 77,
        windowId: 10,
        url: 'https://mail.google.com/mail/u/0/#inbox/FMfcgzThread',
        title: 'Draft Email',
        status: 'complete',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-qa-race': {
          bookmarkId: 'bm-qa-race',
          tabId: 77,
          windowId: 10,
          originalUrl: bookmark.url!,
          currentUrl: 'https://mail.google.com/mail/u/0/#inbox/FMfcgzThread',
          currentTitle: 'Draft Email',
          isNavigatedAway: true
        }
      },
      bookmarkIdByTabId: { 77: 'bm-qa-race' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Rapid double-click sequence: click #1 (handleQuickAccessClick) + dblclick (handleFaviconDoubleClick)
    // must only issue ONE chrome.tabs.update({ url }) instead of firing a competing navigation.
    mockChrome.tabs.update.mockClear();
    await act(async () => {
      await Promise.all([
        result.current.handleQuickAccessClick(bookmark),
        result.current.handleFaviconDoubleClick(bookmark)
      ]);
    });

    const urlUpdateCalls = mockChrome.tabs.update.mock.calls.filter(
      ([tabId, props]) => tabId === 77 && Boolean(props?.url)
    );
    expect(urlUpdateCalls).toHaveLength(1);

    // 2. When Chrome rejects navigation with "Navigation rejected." (e.g., beforeunload cancel),
    // do not spam console.warn into chrome://extensions Errors.
    await act(async () => {
      await mockChrome.__triggerTabUpdated(77, {
        url: 'https://mail.google.com/mail/u/0/#inbox/FMfcgzThread2'
      });
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockChrome.tabs.update.mockRejectedValueOnce(new Error('Navigation rejected.'));
    mockChrome.tabs.update.mockRejectedValueOnce(new Error('Navigation rejected.'));

    // Advance past dedupe window by resetting on a different bookmark URL via direct rejection
    const rejectedBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-qa-reject',
      title: 'Docs',
      url: 'https://docs.google.com/document/d/abc'
    };
    mockChrome.__setTabs([
      {
        id: 78,
        windowId: 10,
        url: 'https://docs.google.com/document/d/other',
        title: 'Other Doc',
        status: 'complete',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-qa-reject': {
          bookmarkId: 'bm-qa-reject',
          tabId: 78,
          windowId: 10,
          originalUrl: rejectedBookmark.url!,
          currentUrl: 'https://docs.google.com/document/d/other',
          currentTitle: 'Other Doc',
          isNavigatedAway: true
        }
      },
      bookmarkIdByTabId: { 78: 'bm-qa-reject' }
    });

    const { result: result2 } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result2.current.handleQuickAccessClick(rejectedBookmark);
      await result2.current.handleFaviconDoubleClick(rejectedBookmark);
    });

    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('does not transiently leak a closed bound bookmark tab into unpinnedTabs while refreshWindowTabs is pending', async () => {
    const initialTabs: chrome.tabs.Tab[] = [
      { id: 101, windowId: 10, index: 0, url: 'https://hostinger.example.com', title: 'Hostinger', active: true } as chrome.tabs.Tab,
      { id: 102, windowId: 10, index: 1, url: 'https://snaptrade.example.com', title: 'SnapTrade', active: false } as chrome.tabs.Tab,
      { id: 103, windowId: 10, index: 2, url: 'https://kite.example.com', title: 'Kite', active: false } as chrome.tabs.Tab
    ];
    mockChrome.__setTabs(initialTabs);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-snap': {
          bookmarkId: 'bm-snap',
          tabId: 102,
          windowId: 10,
          originalUrl: 'https://snaptrade.example.com',
          currentUrl: 'https://snaptrade.example.com',
          currentTitle: 'SnapTrade',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 102: 'bm-snap' }
    });

    const observedUnpinnedSnapshots: number[][] = [];
    const { result } = renderHook(() => {
      const state = useTabBindings();
      observedUnpinnedSnapshots.push(
        state.unpinnedTabs.map((t) => t.id).filter((id): id is number => typeof id === 'number')
      );
      return state;
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([101, 103]);
    observedUnpinnedSnapshots.length = 0;

    // Delay chrome.tabs.query for the refresh triggered by onRemoved so we observe the immediate render
    let resolveDeferredQuery!: (tabs: chrome.tabs.Tab[]) => void;
    const deferredQuery = new Promise<chrome.tabs.Tab[]>((resolve) => {
      resolveDeferredQuery = resolve;
    });
    const origQuery = mockChrome.tabs.query.getMockImplementation();
    mockChrome.tabs.query.mockImplementationOnce(() => deferredQuery);

    // Fire onRemoved for the bound tab 102 (before deferredQuery resolves)
    act(() => {
      mockChrome.__triggerTabRemoved(102, false);
    });

    // Neither the immediate render nor any intermediate snapshot may include closed bound tab 102
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([101, 103]);
    expect(observedUnpinnedSnapshots.some((ids) => ids.includes(102))).toBe(false);

    // Now resolve the delayed refresh
    await act(async () => {
      resolveDeferredQuery([initialTabs[0], { ...initialTabs[2], index: 1 }]);
      await Promise.resolve();
    });

    if (origQuery) {
      mockChrome.tabs.query.mockImplementation(origQuery);
    }

    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([101, 103]);
    expect(observedUnpinnedSnapshots.some((ids) => ids.includes(102))).toBe(false);
  });

  it('ignores stale in-flight refreshWindowTabs responses that resolve after a tab is closed', async () => {
    const initialTabs: chrome.tabs.Tab[] = [
      { id: 201, windowId: 10, index: 0, url: 'https://hostinger.example.com', title: 'Hostinger', active: true } as chrome.tabs.Tab,
      { id: 202, windowId: 10, index: 1, url: 'https://tracker.example.com', title: 'Tracker', active: false } as chrome.tabs.Tab,
      { id: 203, windowId: 10, index: 2, url: 'https://kite.example.com', title: 'Kite', active: false } as chrome.tabs.Tab
    ];
    mockChrome.__setTabs(initialTabs);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-tracker': {
          bookmarkId: 'bm-tracker',
          tabId: 202,
          windowId: 10,
          originalUrl: 'https://tracker.example.com',
          currentUrl: 'https://tracker.example.com',
          currentTitle: 'Tracker',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 202: 'bm-tracker' }
    });

    const { result } = renderHook(() => useTabBindings());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([201, 203]);

    // Start an in-flight refresh (triggered by window focus) whose snapshot still contains tab 202
    let resolveStaleQuery!: (tabs: chrome.tabs.Tab[]) => void;
    const staleQuery = new Promise<chrome.tabs.Tab[]>((resolve) => {
      resolveStaleQuery = resolve;
    });
    mockChrome.tabs.query.mockImplementationOnce(() => staleQuery);

    act(() => {
      // Trigger window focus -> kicks off refreshWindowTabs() with staleQuery
      const listeners = (mockChrome.windows.onFocusChanged.addListener as ReturnType<typeof vi.fn>).mock.calls;
      const focusHandler = listeners[listeners.length - 1]?.[0];
      focusHandler?.(10);
    });
    await act(async () => {
      await Promise.resolve();
    });

    // While staleQuery is still pending, close bound tab 202
    await act(async () => {
      await result.current.handleCloseTab(202);
    });
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([201, 203]);

    // Now the stale query from BEFORE close resolves with tab 202 still present
    await act(async () => {
      resolveStaleQuery(initialTabs);
      await Promise.resolve();
    });

    // Stale snapshot must be discarded; tab 202 must NOT reappear in unpinnedTabs
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([201, 203]);
    expect(result.current.tabsByTabId[202]).toBeUndefined();
  });

  it('keeps an unopened saved bookmark untouched when opening a copy in Temporary Tabs via createNewTab(url) or duplicateTab', async () => {
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({});

    const docsBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-docs',
      title: 'Project Docs',
      url: 'https://docs.example.com/spec'
    };
    const bookmarkTree: chrome.bookmarks.BookmarkTreeNode[] = [
      {
        id: 'folder-home',
        title: 'Home',
        children: [docsBookmark]
      }
    ];

    const { result } = renderHook(() => useTabBindings('home'));
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks(bookmarkTree);
    });
    expect(result.current.bindingsByBookmarkId['bm-docs']).toBeUndefined();

    // 1. User right-clicks unopened bm-docs and clicks Duplicate Tab -> createNewTab(url, 'home')
    let dupTab: chrome.tabs.Tab | undefined;
    await act(async () => {
      dupTab = await result.current.createNewTab(docsBookmark.url, 'home');
    });

    expect(dupTab?.id).toBeDefined();
    // Saved bookmark remains untouched (unbound), while the duplicate lives in unpinnedTabs!
    expect(result.current.bindingsByBookmarkId['bm-docs']).toBeUndefined();
    expect(result.current.unpinnedTabs.map((t) => t.id)).toContain(dupTab!.id);

    // 2. Subsequent reconcileTabsWithBookmarks must NOT hijack the duplicate tab into bm-docs
    await act(async () => {
      await result.current.reconcileTabsWithBookmarks(bookmarkTree);
    });
    expect(result.current.bindingsByBookmarkId['bm-docs']).toBeUndefined();
    expect(result.current.unpinnedTabs.map((t) => t.id)).toContain(dupTab!.id);

    // 3. Clicking bm-docs later opens its own bound tab instead of stealing the duplicate from Temporary Tabs
    await act(async () => {
      await result.current.handleRowClick(docsBookmark);
    });
    expect(result.current.bindingsByBookmarkId['bm-docs']).toBeDefined();
    expect(result.current.bindingsByBookmarkId['bm-docs'].tabId).not.toBe(dupTab!.id);
    expect(result.current.unpinnedTabs.map((t) => t.id)).toContain(dupTab!.id);
  });

  it('stopLoadingActiveTab executes window.stop() with injectImmediately and clears loading status', async () => {
    mockChrome.__setTabs([
      {
        id: 77,
        windowId: 10,
        url: 'https://slow.example.com',
        title: 'Slow Site',
        active: true,
        status: 'loading'
      } as chrome.tabs.Tab
    ]);

    const execSpy = vi.spyOn(chrome.scripting, 'executeScript').mockResolvedValue([] as never);
    const { result } = renderHook(() => useTabBindings('home'));

    await waitFor(() => {
      expect(result.current.isActiveTabLoading).toBe(true);
    });

    await act(async () => {
      await result.current.stopLoadingActiveTab();
    });

    expect(execSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 77 },
        injectImmediately: true,
        func: expect.any(Function)
      })
    );
  });

  it('tracks MRU tab activation per space across bound and unpinned tabs and skips closed tabs', async () => {
    mockChrome.__setTabs([
      {
        id: 10,
        windowId: 10,
        index: 0,
        url: 'https://home-bm.example.com',
        title: 'Home BM',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 20,
        windowId: 10,
        index: 1,
        url: 'https://work-bm.example.com',
        title: 'Work BM',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 21,
        windowId: 10,
        index: 2,
        url: 'https://work-temp.example.com',
        title: 'Work Temp',
        active: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({
      tabSpaceByTabId: { 21: 'work' }
    });
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-home': {
          bookmarkId: 'bm-home',
          tabId: 10,
          windowId: 10,
          originalUrl: 'https://home-bm.example.com',
          currentUrl: 'https://home-bm.example.com',
          currentTitle: 'Home BM',
          isNavigatedAway: false
        },
        'bm-work': {
          bookmarkId: 'bm-work',
          tabId: 20,
          windowId: 10,
          originalUrl: 'https://work-bm.example.com',
          currentUrl: 'https://work-bm.example.com',
          currentTitle: 'Work BM',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 10: 'bm-home', 20: 'bm-work' }
    });

    const { result } = renderHook(() => useTabBindings('home'));
    await waitFor(() => {
      expect(result.current.isInitialTabsLoaded).toBe(true);
    });

    // Activate tab 20 (Work BM), then tab 21 (Work Temp) -> Work MRU should be 21
    await act(async () => {
      await result.current.focusTab(20);
    });
    await act(async () => {
      await result.current.focusTab(21);
    });
    expect(result.current.getMostRecentTabIdForSpace('work', new Set(['bm-work']))).toBe(21);

    // Re-activate tab 20 -> Work MRU should update to 20
    await act(async () => {
      await result.current.focusTab(20);
    });
    expect(result.current.getMostRecentTabIdForSpace('work', new Set(['bm-work']))).toBe(20);

    // Close tab 20 -> Work MRU falls back cleanly to 21
    await act(async () => {
      await result.current.closeMultipleTabs([20]);
    });
    expect(result.current.getMostRecentTabIdForSpace('work', new Set(['bm-work']))).toBe(21);
    expect(result.current.getMostRecentTabIdForSpace('home', new Set(['bm-home']))).toBe(10);
  });

  it('unbinds open tabs cleanly into unpinnedTabs when a bookmark or folder is deleted via chrome.bookmarks.onRemoved', async () => {
    mockChrome.__setTabs([
      {
        id: 501,
        windowId: 10,
        index: 0,
        url: 'https://github.com/org/repo',
        title: 'Repo',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-inside-folder': {
          bookmarkId: 'bm-inside-folder',
          tabId: 501,
          windowId: 10,
          originalUrl: 'https://github.com/org/repo',
          currentUrl: 'https://github.com/org/repo',
          currentTitle: 'Repo',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 501: 'bm-inside-folder' }
    });
    mockChrome.__setLocalStorage({
      activeSpaceId: 'work',
      persistedBindingsByBookmarkId: {
        'bm-inside-folder': {
          bookmarkId: 'bm-inside-folder',
          originalUrl: 'https://github.com/org/repo',
          currentUrl: 'https://github.com/org/repo',
          currentTitle: 'Repo',
          isNavigatedAway: false,
          updatedAt: Date.now()
        }
      }
    });

    const { result } = renderHook(() => useTabBindings('work'));
    await waitFor(() => {
      expect(result.current.isInitialTabsLoaded).toBe(true);
    });
    expect(result.current.unpinnedTabs).toHaveLength(0);

    // Simulate deleting the parent folder containing bm-inside-folder
    await act(async () => {
      const listeners = (
        mockChrome.bookmarks.onRemoved.addListener as ReturnType<typeof vi.fn>
      ).mock.calls;
      for (const [fn] of listeners) {
        await fn('folder-deleted', {
          parentId: '12',
          index: 0,
          node: {
            id: 'folder-deleted',
            title: 'Deleted Folder',
            children: [
              {
                id: 'bm-inside-folder',
                title: 'Repo',
                url: 'https://github.com/org/repo'
              }
            ]
          }
        });
      }
    });

    // Open tab 501 immediately transitions into Today's Tabs for active space ('work') instead of disappearing
    expect(result.current.bindingsByBookmarkId['bm-inside-folder']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[501]).toBeUndefined();
    expect(result.current.tabSpaceByTabId[501]).toBe('work');
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([501]);
    expect(
      (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId as Record<string, unknown>)?.[
        'bm-inside-folder'
      ]
    ).toBeUndefined();
  });

  it('deduplicates rapid clicks on the same unopened bookmark and preserves concurrent handleRowClick bindings without clobbering', async () => {
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: 'https://starter.example.com',
        title: 'Starter',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({});

    const { result } = renderHook(() => useTabBindings('home'));
    await waitFor(() => {
      expect(result.current.isInitialTabsLoaded).toBe(true);
    });

    const bmA: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-concurrent-a',
      title: 'Site A',
      url: 'https://a.example.com'
    };
    const bmB: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-concurrent-b',
      title: 'Site B',
      url: 'https://b.example.com'
    };

    mockChrome.tabs.create.mockClear();

    // 1. Rapid double-click on unopened bmA + simultaneous click on unopened bmB
    await act(async () => {
      await Promise.all([
        result.current.handleRowClick(bmA),
        result.current.handleRowClick(bmA),
        result.current.handleRowClick(bmB)
      ]);
    });

    // Only 1 tab created for bmA and 1 for bmB (2 total, never 3), and BOTH bindings survive!
    expect(mockChrome.tabs.create).toHaveBeenCalledTimes(2);
    expect(result.current.bindingsByBookmarkId['bm-concurrent-a']).toBeDefined();
    expect(result.current.bindingsByBookmarkId['bm-concurrent-b']).toBeDefined();
    expect(result.current.unpinnedTabs.map((t) => t.id)).toEqual([1]);
  });

  it('does not resurrect a closing bound tab if a stale session storage update arrives while tabs.remove is in flight', async () => {
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: 'https://keep.example.com',
        title: 'Keep',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 2,
        windowId: 10,
        index: 1,
        url: 'https://closing.example.com',
        title: 'Closing',
        active: false
      } as chrome.tabs.Tab
    ]);
    const staleBinding = {
      bookmarkId: 'bm-closing',
      tabId: 2,
      windowId: 10,
      originalUrl: 'https://closing.example.com',
      currentUrl: 'https://closing.example.com',
      currentTitle: 'Closing',
      isNavigatedAway: false
    };
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: { 'bm-closing': staleBinding },
      bookmarkIdByTabId: { 2: 'bm-closing' }
    });

    const { result } = renderHook(() => useTabBindings('home'));
    await waitFor(() => {
      expect(result.current.bookmarkIdByTabId[2]).toBe('bm-closing');
    });

    let finishRemove!: () => void;
    mockChrome.tabs.remove.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRemove = resolve;
        })
    );

    let closePromise!: Promise<void>;
    act(() => {
      closePromise = result.current.closeMultipleTabs([2]);
    });

    // Simulate an external/late storage.session write still containing the closing tab 2
    await act(async () => {
      await mockChrome.storage.session.set({
        bindingsByBookmarkId: { 'bm-closing': staleBinding },
        bookmarkIdByTabId: { 2: 'bm-closing' }
      });
    });

    // Tab 2 must remain stripped during and after tabs.remove completion
    expect(result.current.bindingsByBookmarkId['bm-closing']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[2]).toBeUndefined();

    await act(async () => {
      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          index: 0,
          url: 'https://keep.example.com',
          title: 'Keep',
          active: true
        } as chrome.tabs.Tab
      ]);
      finishRemove();
      await closePromise;
    });

    expect(result.current.bindingsByBookmarkId['bm-closing']).toBeUndefined();
    expect(result.current.bookmarkIdByTabId[2]).toBeUndefined();
    expect(
      (mockChrome.__getSessionStorage().bindingsByBookmarkId as Record<string, unknown>)?.[
        'bm-closing'
      ]
    ).toBeUndefined();
  });

  it('syncs cross-window tabSpaceByTabId changes from chrome.storage.local and updates getMostRecentTabIdForSpace synchronously in moveTabsToSpace', async () => {
    mockChrome.__setTabs([
      {
        id: 10,
        windowId: 10,
        index: 0,
        url: 'https://alpha.example.com',
        title: 'Alpha',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 11,
        windowId: 10,
        index: 1,
        url: 'https://beta.example.com',
        title: 'Beta',
        active: false
      } as chrome.tabs.Tab
    ]);

    const { result } = renderHook(() => useTabBindings('home'));
    await waitFor(() => {
      expect(result.current.isInitialTabsLoaded).toBe(true);
    });

    // Same-tick check: moveTabsToSpace updates tabSpaceByTabIdRef immediately so getMostRecentTabIdForSpace sees it right away
    let sameTickMru: number | null = null;
    await act(async () => {
      await result.current.moveTabsToSpace([11], 'work');
      sameTickMru = result.current.getMostRecentTabIdForSpace('work', new Set());
    });
    expect(sameTickMru).toBe(11);

    // Simulate Window 2 writing a space assignment for tab 99 into chrome.storage.local
    await act(async () => {
      await mockChrome.storage.local.set({
        tabSpaceByTabId: { 11: 'work', 99: 'research' }
      });
    });
    expect(result.current.tabSpaceByTabId[99]).toBe('research');

    // Creating a new tab in Window 1 preserves Window 2's tab 99 assignment
    await act(async () => {
      await result.current.createNewTab('https://gamma.example.com', 'home');
    });
    expect(result.current.tabSpaceByTabId[99]).toBe('research');
  });

  it('protects newly spawned command.html when currentActiveTab moved to newtab.html redirect stub and respects unpinnedTabIds/.new redirects in background helpers', async () => {
    // 1. Stale activeTabId (10) resolves after user pressed Cmd+T (tab 11 = newtab.html, spawning tab 12 = command.html)
    mockChrome.__setTabs([
      {
        id: 10,
        windowId: 10,
        url: 'https://github.com',
        title: 'GitHub',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 11,
        windowId: 10,
        url: 'chrome-extension://mock-extension-id/newtab.html',
        title: 'New Tab',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 12,
        windowId: 10,
        url: 'chrome-extension://mock-extension-id/command.html',
        title: 'Arctic Command',
        active: false
      } as chrome.tabs.Tab
    ]);

    const closed = await closeInactiveArcticCommandTabs(10, 10, {});
    expect(closed).toEqual([]);
    expect(mockChrome.__getTabs().map((t) => t.id)).toEqual([10, 11, 12]);

    // 2. activateQuickAccessFromEdge skips tabs in session.unpinnedTabIds instead of hijacking them
    mockChrome.__setBookmarksTree([
      {
        id: '0',
        title: 'Root',
        children: [
          {
            id: '2',
            title: 'Other Bookmarks',
            children: [
              { id: 'bm-qa-docs', title: 'Docs', url: 'https://docs.example.com' },
              { id: 'bm-dotnew', title: 'New Google Doc', url: 'https://docs.new' }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setTabs([
      {
        id: 40,
        windowId: 10,
        url: 'https://docs.example.com',
        title: 'Duplicate Temp Tab',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {},
      bookmarkIdByTabId: {},
      unpinnedTabIds: [40]
    });

    await activateQuickAccessFromEdge('bm-qa-docs', 10, false);
    const sessionAfterEdge = mockChrome.__getSessionStorage();
    // Must open a dedicated bound tab instead of stealing unpinned tab 40
    expect((sessionAfterEdge.bindingsByBookmarkId as Record<string, any>)['bm-qa-docs'].tabId).not.toBe(
      40
    );
    expect((sessionAfterEdge.bookmarkIdByTabId as Record<number, string>)[40]).toBeUndefined();

    // 3. Background handleTabUpdated resolves docs.new redirect without marking isNavigatedAway = true,
    //    and handleBackgroundBookmarkRemoved cleans up session bindings when deleted
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-dotnew': {
          bookmarkId: 'bm-dotnew',
          tabId: 88,
          windowId: 10,
          originalUrl: 'https://docs.new',
          currentUrl: 'https://docs.new',
          currentTitle: 'New Google Doc',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 88: 'bm-dotnew' }
    });
    await handleBackgroundTabUpdated(
      88,
      {
        url: 'https://docs.google.com/document/d/9xyz/edit',
        title: 'Design Doc - Google Docs',
        status: 'complete'
      },
      {
        id: 88,
        windowId: 10,
        url: 'https://docs.google.com/document/d/9xyz/edit',
        title: 'Design Doc - Google Docs',
        active: true
      } as chrome.tabs.Tab
    );

    const updatedDotNew = (
      mockChrome.__getSessionStorage().bindingsByBookmarkId as Record<string, any>
    )['bm-dotnew'];
    expect(updatedDotNew.originalUrl).toBe('https://docs.google.com/document/d/9xyz/edit');
    expect(updatedDotNew.isNavigatedAway).toBe(false);

    await handleBackgroundBookmarkRemoved('bm-dotnew', {
      node: { id: 'bm-dotnew', title: 'Design Doc', url: updatedDotNew.originalUrl }
    });
    expect(
      (mockChrome.__getSessionStorage().bindingsByBookmarkId as Record<string, any>)['bm-dotnew']
    ).toBeUndefined();
    expect(
      (mockChrome.__getSessionStorage().bookmarkIdByTabId as Record<number, string>)[88]
    ).toBeUndefined();
  });

  it('never closes legitimate external web tabs ending in /command.html or /newtab.html or other extensions pages', async () => {
    mockChrome.__setTabs([
      {
        id: 10,
        windowId: 10,
        url: 'https://github.com',
        title: 'GitHub',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 11,
        windowId: 10,
        url: 'https://docs.python.org/3/library/command.html',
        title: 'command — Python Docs',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 12,
        windowId: 10,
        url: 'https://example.com/blog/newtab.html',
        title: 'Custom New Tab Tutorial',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 13,
        windowId: 10,
        url: 'chrome-extension://other-ext-id/command.html',
        title: 'Other Extension',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 14,
        windowId: 10,
        url: 'chrome-extension://mock-extension-id/settings.html',
        title: 'Arctic Command',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 15,
        windowId: 10,
        url: 'chrome-extension://mock-extension-id/command.html',
        title: 'Arctic Command',
        active: false
      } as chrome.tabs.Tab
    ]);

    const closed = await closeInactiveArcticCommandTabs(10, 10, {});
    expect(closed).toEqual([15]);
    expect(mockChrome.__getTabs().map((t) => t.id)).toEqual([10, 11, 12, 13, 14]);
  });
});
