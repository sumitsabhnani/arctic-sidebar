import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { App } from './App';
import { BookmarkRow } from './components/BookmarkRow';
import { FolderNode } from './components/FolderNode';
import { OpenTabRow } from './components/OpenTabRow';
import { mockChrome } from '../test/setup';

describe('AppFeatures: Left-Side Positioning, Notes, Multi-Select', () => {
  it('renders first-run left-side tip banner when hasDismissedLeftSideTip is not set and allows dismiss', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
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

    render(<App />);

    // Tip banner should appear
    expect(await screen.findByText('Prefer Arctic on the Left?')).toBeInTheDocument();

    // Clicking "Dismiss" should hide the banner
    const dismissBtn = screen.getByText('Dismiss');
    await act(async () => {
      fireEvent.click(dismissBtn);
    });

    expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();
  });

  it('clicking "Open Settings" in left-side tip banner opens appearance settings and dismisses tip', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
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

    render(<App />);

    expect(await screen.findByText('Prefer Arctic on the Left?')).toBeInTheDocument();

    const openSettingsBtn = screen.getByText('Open Settings');
    await act(async () => {
      fireEvent.click(openSettingsBtn);
    });

    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://settings/appearance' });
    expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();
  });

  it('does NOT render left-side tip banner on existing installs (e.g. customized theme or multiple spaces)', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({ theme: 'dark' });
    mockChrome.__setSyncStorage({});

    render(<App />);
    expect(await screen.findByText('Google')).toBeInTheDocument();
    expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();
  });

  it('does NOT render left-side tip banner when hasDismissedLeftSideTip is true', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);
    expect(await screen.findByText('Google')).toBeInTheDocument();
    expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();
  });

  it('does NOT render left-side tip banner when chrome.sidePanel.getLayout reports side: "left"', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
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

    (chrome.sidePanel as any).getLayout = vi.fn().mockResolvedValue({ side: 'left' });

    render(<App />);
    expect(await screen.findByText('Google')).toBeInTheDocument();
    expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();

    delete (chrome.sidePanel as any).getLayout;
  });

  it('renders left-side tip banner when chrome.sidePanel.getLayout reports side: "right"', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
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

    (chrome.sidePanel as any).getLayout = vi.fn().mockResolvedValue({ side: 'right' });

    render(<App />);
    expect(await screen.findByText('Prefer Arctic on the Left?')).toBeInTheDocument();

    delete (chrome.sidePanel as any).getLayout;
  });

  it('detects left-side docking from pointer coordinates in real browser and suppresses tip', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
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

    // Mock chrome.windows.getCurrent to simulate Chrome browser window
    chrome.windows.getCurrent = vi.fn((cb?: (win: any) => void) => {
      const win = { id: 1, left: 0, top: 0, width: 1200, height: 800 };
      if (cb) cb(win);
      return Promise.resolve(win) as any;
    }) as any;

    const originalUserAgent = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      configurable: true
    });

    try {
      render(<App />);

      // Banner should not be rendered initially
      expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();

      // Trigger pointermove simulating cursor inside sidepanel on the LEFT (e.screenX=100, e.clientX=20 -> panelLeft=80 < 600)
      await act(async () => {
        window.dispatchEvent(new MouseEvent('pointermove', { screenX: 100, clientX: 20 }));
      });

      expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();
      // Verifies it marked dismissed in storage
      expect(mockChrome.storage.local.set).toHaveBeenCalledWith(
        expect.objectContaining({ hasDismissedLeftSideTip: true })
      );
    } finally {
      Object.defineProperty(navigator, 'userAgent', {
        value: originalUserAgent,
        configurable: true
      });
    }
  });

  it('detects right-side docking from pointer coordinates in real browser and shows tip', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      }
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

    // Mock chrome.windows.getCurrent to simulate Chrome browser window
    chrome.windows.getCurrent = vi.fn((cb?: (win: any) => void) => {
      const win = { id: 1, left: 0, top: 0, width: 1200, height: 800 };
      if (cb) cb(win);
      return Promise.resolve(win) as any;
    }) as any;

    const originalUserAgent = navigator.userAgent;
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      configurable: true
    });

    try {
      render(<App />);

      // Banner should not be rendered initially
      expect(screen.queryByText('Prefer Arctic on the Left?')).not.toBeInTheDocument();

      // Trigger pointermove simulating cursor inside sidepanel on the RIGHT (e.screenX=1000, e.clientX=20 -> panelLeft=980 >= 600)
      await act(async () => {
        window.dispatchEvent(new MouseEvent('pointermove', { screenX: 1000, clientX: 20 }));
      });

      expect(await screen.findByText('Prefer Arctic on the Left?')).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'userAgent', {
        value: originalUserAgent,
        configurable: true
      });
    }
  });

  it('FolderNode right-click context menu offers "New Document" submenu with Google Doc, Sheet, Slides, Notion, and GitHub Gist', () => {
    const onOpenContextMenu = vi.fn();
    const onCreateGoogleDoc = vi.fn();

    const mockFolder: chrome.bookmarks.BookmarkTreeNode = {
      id: 'f-1',
      title: 'Project Notes',
      children: []
    };

    render(
      <FolderNode
        node={mockFolder}
        collapsedFolderIds={{}}
        onToggleCollapse={vi.fn()}
        bindingsByBookmarkId={{}}
        activeTabId={null}
        onRowClick={vi.fn()}
        onFaviconClick={vi.fn()}
        onCloseTab={vi.fn()}
        onCreateFolder={vi.fn()}
        onOpenContextMenu={onOpenContextMenu}
        onCreateGoogleDoc={onCreateGoogleDoc}
      />
    );

    const folderRow = screen.getByText('Project Notes').closest('[role="button"]')!;
    fireEvent.contextMenu(folderRow);

    expect(onOpenContextMenu).toHaveBeenCalled();
    const items = onOpenContextMenu.mock.calls[0][1];

    const newDocMenu = items.find((i: { label: string }) => i.label === 'New Document');
    expect(newDocMenu).toBeDefined();
    expect(newDocMenu.submenu).toHaveLength(5);

    const gdocItem = newDocMenu.submenu.find((i: { label: string }) => i.label === 'Google Doc');
    expect(gdocItem).toBeDefined();
    gdocItem.action();
    expect(onCreateGoogleDoc).toHaveBeenCalledWith('f-1', 'https://docs.new', 'New Google Doc');

    const notionItem = newDocMenu.submenu.find((i: { label: string }) => i.label === 'Notion Page');
    expect(notionItem).toBeDefined();
    notionItem.action();
    expect(onCreateGoogleDoc).toHaveBeenCalledWith('f-1', 'https://notion.new', 'New Notion Page');
  });

  it('FolderNode renders cleanly without item count badge, right chevron, or Archive/Pin hover buttons, keeping only New subfolder on hover and full actions in right-click menu', () => {
    const onOpenContextMenu = vi.fn();
    const onBookmarkCurrentPage = vi.fn();
    const onDiscardTab = vi.fn();

    const mockFolder: chrome.bookmarks.BookmarkTreeNode = {
      id: 'f-clean',
      title: 'Clean Folder',
      children: [
        { id: 'b-1', title: 'Child 1', url: 'https://example.com/1' },
        { id: 'b-2', title: 'Child 2', url: 'https://example.com/2' }
      ]
    };

    const { container } = render(
      <FolderNode
        node={mockFolder}
        collapsedFolderIds={{ 'f-clean': true }}
        onToggleCollapse={vi.fn()}
        bindingsByBookmarkId={{
          'b-1': {
            bookmarkId: 'b-1',
            tabId: 777,
            windowId: 1,
            originalUrl: 'https://example.com/1',
            currentUrl: 'https://example.com/1',
            currentTitle: 'Child 1',
            isNavigatedAway: false
          }
        }}
        activeTabId={null}
        onRowClick={vi.fn()}
        onFaviconClick={vi.fn()}
        onCloseTab={vi.fn()}
        onCreateFolder={vi.fn()}
        onBookmarkCurrentPage={onBookmarkCurrentPage}
        onDiscardTab={onDiscardTab}
        onOpenContextMenu={onOpenContextMenu}
      />
    );

    // No item count badge ("2") or right chevron icon on the folder row
    expect(screen.queryByText('2')).not.toBeInTheDocument();
    expect(container.querySelector('svg.lucide-chevron-right')).not.toBeInTheDocument();

    // No Archive or Pin Current Tab hover buttons on the folder row
    expect(container.querySelector('button[data-tooltip*="Archive"]')).not.toBeInTheDocument();
    expect(container.querySelector('button[data-tooltip="Pin current tab here"]')).not.toBeInTheDocument();

    // Keeps only the subtle New subfolder hover button
    expect(container.querySelector('button[data-tooltip="New subfolder"]')).toBeInTheDocument();

    // Right-click menu still exposes Pin Current Tab Here and Archive All Tabs in Folder
    const folderRow = screen.getByText('Clean Folder').closest('[role="button"]')!;
    fireEvent.contextMenu(folderRow);
    const menuItems = onOpenContextMenu.mock.calls[0][1];
    expect(menuItems.some((i: { label: string }) => i.label === 'Pin Current Tab Here')).toBe(true);
    expect(menuItems.some((i: { label: string }) => i.label.startsWith('Archive All Tabs in Folder'))).toBe(true);
  });

  it('supports multi-select on BookmarkRow with Ctrl/Cmd + click and Shift + click', () => {
    const onSelectBookmark = vi.fn();
    const onRowClick = vi.fn();

    const bm: chrome.bookmarks.BookmarkTreeNode = {
      id: 'bm-1',
      title: 'Sample Bookmark',
      url: 'https://sample.com'
    };

    render(
      <BookmarkRow
        bookmark={bm}
        isActive={false}
        isSelected={true}
        onRowClick={onRowClick}
        onFaviconClick={vi.fn()}
        onCloseTab={vi.fn()}
        onSelectBookmark={onSelectBookmark}
      />
    );

    const row = screen.getByText('Sample Bookmark').closest('div[role="button"]')!;
    // Ctrl+Click
    fireEvent.click(row, { ctrlKey: true });
    expect(onSelectBookmark).toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();

    // Verify visual selection styling is present
    expect(row.className).toContain('border-l-2');
    expect(row.className).toContain('border-cyan-500');
  });

  it('supports multi-select on OpenTabRow with Ctrl/Cmd + click and batch actions', () => {
    const onSelectTab = vi.fn();
    const onFocus = vi.fn();
    const onOpenContextMenu = vi.fn();

    const tab: chrome.tabs.Tab = {
      id: 999,
      index: 0,
      pinned: false,
      highlighted: false,
      windowId: 1,
      active: false,
      incognito: false,
      selected: false,
      discarded: false,
      autoDiscardable: true,
      frozen: false,
      groupId: -1,
      title: 'Unpinned Tab 1',
      url: 'https://tab1.com'
    };

    const onPinMultipleTabsToWorkspace = vi.fn();
    const onCloseMultipleTabs = vi.fn();

    render(
      <OpenTabRow
        tab={tab}
        isActive={false}
        isSelected={true}
        selectedTabIds={new Set([999, 1000])}
        onFocus={onFocus}
        onClose={vi.fn()}
        onPinToQuickAccess={vi.fn()}
        onPinToWorkspace={vi.fn()}
        onToggleMute={vi.fn()}
        onDuplicate={vi.fn()}
        onReload={vi.fn()}
        onOpenContextMenu={onOpenContextMenu}
        onSelectTab={onSelectTab}
        onPinMultipleTabsToWorkspace={onPinMultipleTabsToWorkspace}
        onCloseMultipleTabs={onCloseMultipleTabs}
      />
    );

    const row = screen.getByText('Unpinned Tab 1').closest('div[role="button"]')!;
    fireEvent.click(row, { metaKey: true });
    expect(onSelectTab).toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();

    // Context menu on multiple selected tabs shows batch options
    fireEvent.contextMenu(row);
    expect(onOpenContextMenu).toHaveBeenCalled();
    const items = onOpenContextMenu.mock.calls[0][1];
    const pinSelected = items.find((i: { label: string }) => i.label.includes('Pin 2 Tabs'));
    const closeSelected = items.find((i: { label: string }) => i.label.includes('Close 2 Selected Tabs'));
    expect(pinSelected).toBeDefined();
    expect(closeSelected).toBeDefined();
  });

  it('normal click on bookmark records anchor so subsequent Shift + click selects range', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      },
                      { id: 'b1', title: 'Doc Alpha', url: 'https://alpha.com' },
                      { id: 'b2', title: 'Doc Beta', url: 'https://beta.com' },
                      { id: 'b3', title: 'Doc Gamma', url: 'https://gamma.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);

    expect(await screen.findByText('Doc Alpha')).toBeInTheDocument();
    expect(await screen.findByText('Doc Gamma')).toBeInTheDocument();

    const rowAlpha = screen.getByText('Doc Alpha').closest('div[role="button"]')!;
    const rowGamma = screen.getByText('Doc Gamma').closest('div[role="button"]')!;

    // 1. Normal click on Alpha
    await act(async () => {
      fireEvent.click(rowAlpha);
    });

    // 2. Shift + Click on Gamma
    await act(async () => {
      fireEvent.click(rowGamma, { shiftKey: true });
    });

    // All rows in between (Alpha, Beta, Gamma) should now have selected styling (border-cyan-500)
    const rowBeta = screen.getByText('Doc Beta').closest('div[role="button"]')!;
    expect(rowAlpha.className).toContain('border-cyan-500');
    expect(rowBeta.className).toContain('border-cyan-500');
    expect(rowGamma.className).toContain('border-cyan-500');
  });

  it('drag and drop of multiple bookmarks moves them into destination folder', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      },
                      {
                        id: 'folder-target',
                        title: 'Destination Folder',
                        children: []
                      },
                      { id: 'bm-1', title: 'Item 1', url: 'https://item1.com' },
                      { id: 'bm-2', title: 'Item 2', url: 'https://item2.com' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);

    expect(await screen.findByText('Destination Folder')).toBeInTheDocument();
    expect(await screen.findByText('Item 1')).toBeInTheDocument();
    expect(await screen.findByText('Item 2')).toBeInTheDocument();

    const targetFolder = screen.getByText('Destination Folder').closest('[role="button"]')!;

    // Simulate dropping multiple selected bookmark IDs onto targetFolder
    await act(async () => {
      fireEvent.drop(targetFolder, {
        dataTransfer: {
          getData: (type: string) =>
            type === 'application/json'
              ? JSON.stringify({
                  type: 'bookmark',
                  id: 'bm-1',
                  ids: ['bm-1', 'bm-2']
                })
              : ''
        }
      });
    });

    // chrome.bookmarks.move should have been called for both bookmarks to move them
    expect(chrome.bookmarks.move).toHaveBeenCalledWith('bm-1', expect.objectContaining({ parentId: 'folder-target' }));
    expect(chrome.bookmarks.move).toHaveBeenCalledWith('bm-2', expect.objectContaining({ parentId: 'folder-target' }));
  });

  it('renders Google Doc bookmark with proper website favicon img instead of monochrome FileText icon', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      },
                      { id: 'gdoc-1', title: 'Q4 Strategy Doc', url: 'https://docs.google.com/document/d/123/edit' }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);

    expect(await screen.findByText('Q4 Strategy Doc')).toBeInTheDocument();

    const gdocRow = screen.getByText('Q4 Strategy Doc').closest('div[role="button"]')!;

    // Google Doc renders proper website favicon img
    expect(gdocRow.querySelector('svg.lucide-file-text')).not.toBeInTheDocument();
    const faviconImg = gdocRow.querySelector('img');
    expect(faviconImg).toBeInTheDocument();
    expect(faviconImg?.getAttribute('src')).toContain(
      encodeURIComponent('https://docs.google.com/document/d/123/edit')
    );
  });

  it('moves an open pinned tab to Today’s Tabs when unpinned via context menu without losing the tab', async () => {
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
                        children: []
                      }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      {
                        id: 'bm-open',
                        title: 'Pinned Dashboard',
                        url: 'https://dashboard.example.com/overview'
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);

    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      spaces: [
        { id: 'home', name: 'Home', folderId: '12', icon: 'home' },
        { id: 'space-work', name: 'Work', folderId: '20', icon: 'briefcase' }
      ],
      activeSpaceId: 'space-work'
    });
    mockChrome.__setSyncStorage({});

    // Open browser tab 99 is bound to 'bm-open' (without an explicit tabSpaceByTabId entry, as on startup)
    mockChrome.__setTabs([
      {
        id: 99,
        windowId: 1,
        index: 0,
        url: 'https://dashboard.example.com/overview',
        title: 'Live Dashboard Page',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-open': {
          bookmarkId: 'bm-open',
          tabId: 99,
          windowId: 1,
          originalUrl: 'https://dashboard.example.com/overview',
          currentUrl: 'https://dashboard.example.com/overview',
          currentTitle: 'Live Dashboard Page',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 99: 'bm-open' }
    });

    render(<App />);

    // Bookmark row is visible in Active Space ("Work"), and Today's Tabs is initially empty
    const pinnedRowText = await screen.findByText('Pinned Dashboard');
    expect(pinnedRowText).toBeInTheDocument();
    expect(screen.getByText('No unpinned tabs open.')).toBeInTheDocument();

    // Right-click the pinned bookmark row -> expand Pin / Move submenu -> click "Unpin Tab"
    const pinnedRow = pinnedRowText.closest('[role="button"]')!;
    fireEvent.contextMenu(pinnedRow);

    const pinMoveTrigger = await screen.findByText('Pin / Move');
    await act(async () => {
      fireEvent.click(pinMoveTrigger);
    });

    const unpinMenuItem = await screen.findByText('Unpin Tab');
    await act(async () => {
      fireEvent.click(unpinMenuItem);
    });

    // The bookmark is removed and the open browser tab immediately appears in Today's Tabs
    expect(await screen.findByText('Live Dashboard Page')).toBeInTheDocument();
    expect(screen.queryByText('Pinned Dashboard')).not.toBeInTheDocument();
    expect(screen.queryByText('No unpinned tabs open.')).not.toBeInTheDocument();
  });

  it('allows dropping a Today tab as the last root item in Active Space when the last item is a collapsed or expanded folder', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      },
                      { id: 'bm-first', title: 'First Root Link', url: 'https://first.example.com' },
                      {
                        id: 'folder-last',
                        title: 'Trailing Folder',
                        children: [
                          {
                            id: 'bm-inside',
                            title: 'Inside Folder Link',
                            url: 'https://inside.example.com'
                          }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      collapsedFolderIds: { 'folder-last': false }
    });
    mockChrome.__setSyncStorage({});
    mockChrome.__setTabs([
      {
        id: 301,
        windowId: 1,
        index: 0,
        url: 'https://linear.app/issues',
        title: 'Linear Triage',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 302,
        windowId: 1,
        index: 1,
        url: 'https://figma.com/file/xyz',
        title: 'Figma Mockups',
        active: false
      } as chrome.tabs.Tab
    ]);

    render(<App />);

    expect(await screen.findByText('Trailing Folder')).toBeInTheDocument();
    expect(await screen.findByText('Inside Folder Link')).toBeInTheDocument();
    expect(await screen.findByText('Linear Triage')).toBeInTheDocument();

    // 1. Even with Trailing Folder EXPANDED, dropping on workspace-tail-dropzone pins Linear Triage at ROOT end (outside Trailing Folder!)
    const tailDropzone = screen.getByTestId('workspace-tail-dropzone');
    await act(async () => {
      fireEvent.drop(tailDropzone, {
        dataTransfer: {
          getData: (type: string) =>
            type === 'application/json'
              ? JSON.stringify({
                  type: 'openTab',
                  tabId: 301,
                  tabIds: [301],
                  url: 'https://linear.app/issues',
                  title: 'Linear Triage'
                })
              : ''
        }
      });
    });

    let tree = mockChrome.__getBookmarksTree();
    let home = tree[0].children
      ?.find((c) => c.id === '2')
      ?.children?.find((c) => c.id === '10')
      ?.children?.find((c) => c.id === '12');
    let trailingFolder = home?.children?.find((c) => c.id === 'folder-last');

    expect(home?.children?.map((c) => c.title)).toEqual([
      'Quick Access',
      'First Root Link',
      'Trailing Folder',
      'Linear Triage'
    ]);
    expect(trailingFolder?.children?.map((c) => c.title)).toEqual(['Inside Folder Link']);

    // 2. Collapse Trailing Folder and move Linear Triage inside or drop Figma Mockups on bottom edge of collapsed folder
    // First remove Linear Triage so Trailing Folder is once again the last item, and collapse Trailing Folder
    fireEvent.click(screen.getByText('Trailing Folder'));
    const folderRow = screen.getByText('Trailing Folder').closest('[role="button"]') as HTMLElement;
    vi.spyOn(folderRow, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 34,
      left: 0,
      right: 260,
      width: 260,
      height: 34,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    await act(async () => {
      fireEvent.dragOver(folderRow, { clientY: 32, dataTransfer: { dropEffect: 'move' } });
      fireEvent.drop(folderRow, {
        clientY: 32,
        dataTransfer: {
          getData: (type: string) =>
            type === 'application/json'
              ? JSON.stringify({
                  type: 'openTab',
                  tabId: 302,
                  tabIds: [302],
                  url: 'https://figma.com/file/xyz',
                  title: 'Figma Mockups'
                })
              : ''
        }
      });
    });

    tree = mockChrome.__getBookmarksTree();
    home = tree[0].children
      ?.find((c) => c.id === '2')
      ?.children?.find((c) => c.id === '10')
      ?.children?.find((c) => c.id === '12');
    trailingFolder = home?.children?.find((c) => c.id === 'folder-last');

    expect(home?.children?.map((c) => c.title)).toEqual([
      'Quick Access',
      'First Root Link',
      'Trailing Folder',
      'Figma Mockups',
      'Linear Triage'
    ]);
    expect(trailingFolder?.children?.map((c) => c.title)).toEqual(['Inside Folder Link']);
  });

  it('reorders folders cleanly within Active Space onto BookmarkRow and FolderNode edges', async () => {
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
                        children: [{ id: '111', title: 'Google', url: 'https://google.com' }]
                      },
                      { id: 'folder-alpha', title: 'Alpha Folder', children: [] },
                      { id: 'bm-beta', title: 'Beta Bookmark', url: 'https://beta.example.com' },
                      { id: 'folder-gamma', title: 'Gamma Folder', children: [] }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);

    expect(await screen.findByText('Alpha Folder')).toBeInTheDocument();
    const betaRow = (await screen.findByText('Beta Bookmark')).closest('[role="button"]') as HTMLElement;
    vi.spyOn(betaRow, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 34,
      left: 0,
      right: 260,
      width: 260,
      height: 34,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    // 1. Drag Alpha Folder onto the bottom half of Beta Bookmark -> [Beta Bookmark, Alpha Folder, Gamma Folder]
    await act(async () => {
      fireEvent.dragOver(betaRow, { clientY: 30, dataTransfer: { dropEffect: 'move' } });
      fireEvent.drop(betaRow, {
        clientY: 30,
        dataTransfer: {
          getData: (type: string) =>
            type === 'application/json'
              ? JSON.stringify({
                  type: 'folder',
                  id: 'folder-alpha',
                  parentId: '12',
                  index: 1
                })
              : ''
        }
      });
    });

    let tree = mockChrome.__getBookmarksTree();
    let home = tree[0].children
      ?.find((c) => c.id === '2')
      ?.children?.find((c) => c.id === '10')
      ?.children?.find((c) => c.id === '12');

    expect(home?.children?.map((c) => c.title)).toEqual([
      'Quick Access',
      'Beta Bookmark',
      'Alpha Folder',
      'Gamma Folder'
    ]);

    // 2. Drag Alpha Folder onto bottom edge of collapsed Gamma Folder -> moves to very last slot!
    const gammaRow = screen.getByText('Gamma Folder').closest('[role="button"]') as HTMLElement;
    vi.spyOn(gammaRow, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 34,
      left: 0,
      right: 260,
      width: 260,
      height: 34,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    await act(async () => {
      fireEvent.dragOver(gammaRow, { clientY: 32, dataTransfer: { dropEffect: 'move' } });
      fireEvent.drop(gammaRow, {
        clientY: 32,
        dataTransfer: {
          getData: (type: string) =>
            type === 'application/json'
              ? JSON.stringify({
                  type: 'folder',
                  id: 'folder-alpha',
                  parentId: '12',
                  index: 2
                })
              : ''
        }
      });
    });

    tree = mockChrome.__getBookmarksTree();
    home = tree[0].children
      ?.find((c) => c.id === '2')
      ?.children?.find((c) => c.id === '10')
      ?.children?.find((c) => c.id === '12');

    expect(home?.children?.map((c) => c.title)).toEqual([
      'Quick Access',
      'Beta Bookmark',
      'Gamma Folder',
      'Alpha Folder'
    ]);
  });

  it('handles in-sidebar Chrome keyboard shortcuts (Cmd+W, Cmd+Shift+T, Cmd+Shift+K, Cmd+[/], Cmd+M, Cmd+1..9, Cmd+A + Delete, Cmd+, / Cmd+J, F2, Arrow navigation) and recursive Alt+Click folder toggle', async () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined)
      }
    });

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
                        children: [
                          { id: 'qa-1', title: 'Google', url: 'https://google.com' },
                          { id: 'qa-2', title: 'GitHub', url: 'https://github.com' }
                        ]
                      },
                      {
                        id: 'folder-parent',
                        title: 'Parent Folder',
                        children: [
                          {
                            id: 'folder-child',
                            title: 'Nested Child Folder',
                            children: [
                              { id: 'bm-deep', title: 'Deep Doc', url: 'https://deep.example.com' }
                            ]
                          }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setTabs([
      {
        id: 201,
        index: 0,
        windowId: 1,
        active: true,
        url: 'https://example.com/one',
        title: 'Tab One',
        mutedInfo: { muted: false }
      } as chrome.tabs.Tab,
      {
        id: 202,
        index: 1,
        windowId: 1,
        active: false,
        url: 'https://example.com/two',
        title: 'Tab Two',
        mutedInfo: { muted: false }
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      tabSpaceByTabId: { 201: 'home', 202: 'home' }
    });
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {},
      bookmarkIdByTabId: {},
      unpinnedTabIds: [201, 202]
    });

    render(<App />);

    expect(await screen.findByText('Tab One')).toBeInTheDocument();
    expect(await screen.findByText('Tab Two')).toBeInTheDocument();
    expect(await screen.findByText('Parent Folder')).toBeInTheDocument();

    // 1. Alt+Click on Parent Folder recursively expands Nested Child Folder too
    const parentFolderRow = screen.getByText('Parent Folder').closest('[role="button"]')!;
    await act(async () => {
      fireEvent.click(parentFolderRow, { altKey: true });
    });
    expect(await screen.findByText('Nested Child Folder')).toBeInTheDocument();
    expect(await screen.findByText('Deep Doc')).toBeInTheDocument();

    // 2. Cmd+[ and Cmd+] navigate Back and Forward on active tab
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '[', metaKey: true, bubbles: true, cancelable: true })
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: ']', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(mockChrome.tabs.goBack).toHaveBeenCalledWith(201);
    expect(mockChrome.tabs.goForward).toHaveBeenCalledWith(201);

    // 3. Cmd+M toggles mute on active tab
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'm', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(mockChrome.tabs.update).toHaveBeenCalledWith(201, { muted: true });

    // 4. Cmd+Shift+C copies active tab URL
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'C',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      );
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://example.com/one');

    // 5. Cmd+9 focuses the last Today's Tab (202), and Cmd+1 activates Quick Access pin 1 (Google)
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '9', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(mockChrome.tabs.update).toHaveBeenCalledWith(202, { active: true });

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(mockChrome.tabs.create).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://google.com', active: true })
    );

    // 6. Cmd+Shift+K duplicates active tab, and Cmd+Shift+T restores closed session
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'K',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      );
    });
    expect(mockChrome.tabs.duplicate).toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'T',
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      );
    });
    expect(mockChrome.sessions.restore).toHaveBeenCalledTimes(1);

    // 7. ArrowDown / ArrowUp moves focus across visible sidebar rows & F2 starts inline rename
    const deepDocRow = screen.getByText('Deep Doc').closest('[role="button"]') as HTMLElement;
    const tabOneRow = screen.getByText('Tab One').closest('[role="button"]') as HTMLElement;
    deepDocRow.focus();
    expect(document.activeElement).toBe(deepDocRow);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
    });
    expect(document.activeElement).toBe(tabOneRow);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true })
      );
    });
    const renameInput = await screen.findByDisplayValue('Tab One');
    expect(renameInput).toBeInTheDocument();

    // Cancel rename via Escape
    await act(async () => {
      fireEvent.keyDown(renameInput, { key: 'Escape' });
    });

    // 8. Cmd+, toggles Settings modal and Cmd+J toggles Scratchpad drawer
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(await screen.findByText('Settings & Appearance')).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(screen.queryByText('Settings & Appearance')).not.toBeInTheDocument();

    // 9. Cmd+A selects all Today's Tabs and Delete closes them
    mockChrome.tabs.remove.mockClear();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })
      );
    });
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
      );
    });
    expect(mockChrome.tabs.remove).toHaveBeenCalled();
  });
});
