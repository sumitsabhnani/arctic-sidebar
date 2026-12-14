import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { mockChrome } from '../../test/setup';
import {
  clearSidebarBootstrap,
  persistSidebarBootstrap,
  readSidebarBootstrap,
  resetSidebarBootstrapForTests
} from './sidebarBootstrap';
import { useBookmarks } from '../hooks/useBookmarks';
import { useTabBindings } from '../hooks/useTabBindings';

describe('sidebarBootstrap & instant reopen from minimized', () => {
  it('hydrates useBookmarks on Frame 0 with loading=false, skips getTree when includeAllFolders=false, and avoids redundant getSubTree calls on clean trees', async () => {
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
                      {
                        id: '11',
                        title: 'Quick Access',
                        children: [{ id: 'qa-1', title: 'GitHub', url: 'https://github.com' }]
                      },
                      { id: 'bm-1', title: 'Docs', url: 'https://docs.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: 'qa-2', title: 'Linear', url: 'https://linear.app' }]
                      },
                      { id: 'bm-2', title: 'Roadmap', url: 'https://roadmap.example.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    // First session populates bootstrap snapshot and switches to Work
    const firstOpen = renderHook(() =>
      useBookmarks({ includeAllFolders: false, enableBootstrap: true })
    );
    await act(async () => {
      await Promise.resolve();
    });

    const workSpace = firstOpen.result.current.spaces.find((s) => s.name === 'Work')!;
    await act(async () => {
      await firstOpen.result.current.selectSpace(workSpace.id);
    });
    firstOpen.unmount();

    // Simulate reopening sidepanel.html from minimized (clear in-memory cache so it reads localStorage)
    expect(readSidebarBootstrap()?.activeSpaceId).toBe(workSpace.id);

    vi.mocked(chrome.bookmarks.getTree).mockClear();
    vi.mocked(chrome.bookmarks.getSubTree).mockClear();

    const reopened = renderHook(() =>
      useBookmarks({ includeAllFolders: false, enableBootstrap: true })
    );

    // Frame 0 (before any async Chrome bookmark IPC resolves):
    expect(reopened.result.current.loading).toBe(false);
    expect(reopened.result.current.activeSpaceId).toBe(workSpace.id);
    expect(reopened.result.current.spaces.map((s) => s.name)).toEqual(['Home', 'Work']);
    expect(reopened.result.current.quickAccessNode?.id).toBe('21');
    expect(reopened.result.current.workspaceNode?.id).toBe('20');

    await act(async () => {
      await Promise.resolve();
    });

    // Side Panel skips full-database chrome.bookmarks.getTree() completely
    expect(chrome.bookmarks.getTree).not.toHaveBeenCalled();
    // Clean Arctic tree performs only 1 single getSubTree('10') instead of 3+
    expect(chrome.bookmarks.getSubTree).toHaveBeenCalledTimes(1);
    reopened.unmount();
  });

  it('hydrates useTabBindings on Frame 0 and adopts authoritative storage.session updates made while minimized without stale overwrite', async () => {
    persistSidebarBootstrap({
      windowId: 10,
      activeTabId: 101,
      windowTabs: [
        {
          id: 101,
          index: 0,
          windowId: 10,
          active: true,
          pinned: false,
          url: 'https://github.com',
          title: 'GitHub'
        } as chrome.tabs.Tab
      ],
      bindingsByBookmarkId: {
        'qa-1': {
          bookmarkId: 'qa-1',
          tabId: 101,
          windowId: 10,
          originalUrl: 'https://github.com',
          currentUrl: 'https://github.com',
          currentTitle: 'GitHub',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 101: 'qa-1' },
      tabSpaceByTabId: { 102: 'home' }
    });

    // Simulate user navigating bound tab 101 away to /pulls and activating tab 102 while sidebar was minimized
    mockChrome.__setTabs([
      {
        id: 101,
        index: 0,
        windowId: 10,
        active: false,
        pinned: false,
        url: 'https://github.com/pulls',
        title: 'Pull Requests'
      } as chrome.tabs.Tab,
      {
        id: 102,
        index: 1,
        windowId: 10,
        active: true,
        pinned: false,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'qa-1': {
          bookmarkId: 'qa-1',
          tabId: 101,
          windowId: 10,
          originalUrl: 'https://github.com',
          currentUrl: 'https://github.com/pulls',
          currentTitle: 'Pull Requests',
          isNavigatedAway: true
        }
      },
      bookmarkIdByTabId: { 101: 'qa-1' }
    });
    mockChrome.__setLocalStorage({
      tabSpaceByTabId: { 102: 'work' }
    });

    const { result, unmount } = renderHook(() =>
      useTabBindings('work', { enableBootstrap: true })
    );

    // Frame 0: warm snapshot immediately available without waiting on IPC
    expect(result.current.isInitialTabsLoaded).toBe(true);
    expect(result.current.activeTabId).toBe(101);

    // Once background live query resolves, authoritative session & tab state replaces stale snapshot
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.activeTabId).toBe(102);
    expect(result.current.bindingsByBookmarkId['qa-1']?.isNavigatedAway).toBe(true);
    expect(result.current.bindingsByBookmarkId['qa-1']?.currentUrl).toBe('https://github.com/pulls');
    expect(result.current.tabSpaceByTabId[102]).toBe('work');

    unmount();
    clearSidebarBootstrap();
    resetSidebarBootstrapForTests();
    expect(readSidebarBootstrap()).toBeNull();
  });
});
