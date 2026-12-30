import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { App } from './App';
import { mockChrome } from '../test/setup';

describe('Sidepanel App Integration', () => {
  it('renders sidepanel without Quick Access appearing as a folder in the active space tree, and displays spaces in the switcher', async () => {
    // Seed bookmarks with Arctic > Home > Quick Access (Gmail) and Sheets
    // and Arctic > Learning > Quick Access (Docs)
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
                        children: [{ id: '111', title: 'Gmail', url: 'https://mail.google.com' }]
                      },
                      {
                        id: '13',
                        title: 'Sheets',
                        children: [{ id: '131', title: 'Spreadsheet', url: 'https://sheets.google.com' }]
                      }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Learning',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: '211', title: 'Coursera', url: 'https://coursera.org' }]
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

    // Wait for bookmarks & spaces to load into DOM
    expect(await screen.findByText('Gmail')).toBeInTheDocument();
    expect(await screen.findByText('Sheets')).toBeInTheDocument();

    // 3. "Quick Access" must NOT be rendered as a regular folder node in the vertical tree
    const allQuickAccessElements = screen.queryAllByText('Quick Access');
    expect(allQuickAccessElements.length).toBe(0);

    // 4. The spaces switcher at the bottom should show both Home and Learning
    expect(await screen.findByTitle(/^Home Space/i)).toBeInTheDocument();
    expect(await screen.findByTitle(/^Learning Space/i)).toBeInTheDocument();
    expect(screen.getAllByText('Home').length).toBeGreaterThanOrEqual(2); // Header title + space dock button
  });

  it('switches space when clicking on another space in the switcher and updates Quick Access and bookmarks', async () => {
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
                        children: [{ id: '111', title: 'Gmail', url: 'https://mail.google.com' }]
                      }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Learning',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: '211', title: 'Coursera', url: 'https://coursera.org' }]
                      },
                      {
                        id: '22',
                        title: 'React Docs',
                        url: 'https://react.dev'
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

    const { fireEvent } = await import('@testing-library/react');
    render(<App />);

    // Wait for initial load
    expect(await screen.findByText('Gmail')).toBeInTheDocument();
    expect(screen.queryByText('Coursera')).not.toBeInTheDocument();

    // Click on "Learning" space in switcher
    const learningSpaceBtn = await screen.findByTitle(/^Learning Space/i);
    await act(async () => {
      fireEvent.click(learningSpaceBtn);
    });

    // Now in Learning space: Coursera is in Quick Access, React Docs is in tree
    expect(await screen.findByText('Coursera')).toBeInTheDocument();
    expect(await screen.findByText('React Docs')).toBeInTheDocument();
    expect(screen.queryByText('Gmail')).not.toBeInTheDocument();

    // Quick Access should still NOT appear as a folder in the vertical tree
    expect(screen.queryAllByText('Quick Access').length).toBe(0);
  });

  it('opens the full-page Arctic Settings tab when clicking the Settings button in the footer', async () => {
    mockChrome.__setLocalStorage({});
    mockChrome.__setSyncStorage({});

    render(<App />);

    const settingsBtn = await screen.findByTitle('Settings & Appearance');
    await act(async () => {
      fireEvent.click(settingsBtn);
    });

    expect(chrome.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it("displays Clear button in Today's Tabs when there are no temporary tabs but active space tabs are open", async () => {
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
                        id: '131',
                        title: 'Example Bookmark',
                        url: 'https://example.com'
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
    // Tab 1 (https://example.com) is bound to bookmark '131' in active space, so 0 temporary unpinned tabs exist
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        '131': {
          bookmarkId: '131',
          tabId: 1,
          windowId: 10,
          originalUrl: 'https://example.com',
          currentUrl: 'https://example.com',
          currentTitle: 'Example Domain',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: {
        1: '131'
      }
    });
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);

    expect(await screen.findByText('Example Bookmark')).toBeInTheDocument();
    expect(screen.getByText('No unpinned tabs open.')).toBeInTheDocument();

    // Clear button and Clear options must still be visible in open tabs header
    expect(screen.getByTitle('Close unpinned tabs')).toBeInTheDocument();
    expect(screen.getByTitle('Clear options')).toBeInTheDocument();
  });

  it('filters out Scratchpad Backup bookmarks from Quick Access and workspace bookmark tree', async () => {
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
                          { id: '111', title: 'Gmail', url: 'https://mail.google.com' },
                          {
                            id: '112',
                            title: 'Scratchpad Backup',
                            url: 'https://arctic.local/scratchpad#secret'
                          }
                        ]
                      },
                      {
                        id: '131',
                        title: 'Example Bookmark',
                        url: 'https://example.com'
                      },
                      {
                        id: '132',
                        title: 'Scratchpad Backup',
                        url: 'https://arctic.local/scratchpad#secret'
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

    expect(await screen.findByText('Gmail')).toBeInTheDocument();
    expect(await screen.findByText('Example Bookmark')).toBeInTheDocument();
    expect(screen.queryByText('Scratchpad Backup')).not.toBeInTheDocument();
  });

  it("reconciles sleeping and open tabs across ALL Spaces on startup so non-active Space bookmark tabs do not leak into Home Today's Tabs", async () => {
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
                        children: [{ id: '111', title: 'Gmail', url: 'https://gmail.com' }]
                      }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: '211', title: 'Linear Board', url: 'https://linear.app' }]
                      },
                      {
                        id: '22',
                        title: 'Datadog Dashboard',
                        url: 'https://app.datadoghq.com/dashboard/123'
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

    // Simulate browser restart / reinstall: session storage is wiped, Home is active,
    // and tabs for both Home (redirected Gmail) and Work (sleeping Linear + Datadog) are open
    mockChrome.__setSessionStorage({});
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        url: 'https://mail.google.com/mail/u/0/#inbox',
        title: 'Inbox - Gmail',
        active: true,
        discarded: false
      } as chrome.tabs.Tab,
      {
        id: 2,
        windowId: 10,
        url: 'https://linear.app',
        title: 'Linear Workspace',
        active: false,
        discarded: true
      } as chrome.tabs.Tab,
      {
        id: 3,
        windowId: 10,
        url: '',
        pendingUrl: 'https://app.datadoghq.com/dashboard/123',
        title: 'Datadog Dashboard',
        active: false,
        discarded: true
      } as chrome.tabs.Tab
    ]);

    render(<App />);

    expect(await screen.findByText('Gmail')).toBeInTheDocument();

    // Wait for startup reconciliation across all spaces to complete
    await screen.findByText('No unpinned tabs open.');

    // Neither Linear Workspace nor Datadog Dashboard leaked into Home's Today's Tabs
    expect(screen.queryByText('Linear Workspace')).not.toBeInTheDocument();
    expect(screen.queryByText('Datadog Dashboard')).not.toBeInTheDocument();

    const session = mockChrome.__getSessionStorage();
    expect((session.bookmarkIdByTabId as Record<number, string>)[1]).toBe('111');
    expect((session.bookmarkIdByTabId as Record<number, string>)[2]).toBe('211');
    expect((session.bookmarkIdByTabId as Record<number, string>)[3]).toBe('22');
  });

  it('persists new tab bindings into persistedBindingsByBookmarkId when pinning current tab or creating a Google Doc', async () => {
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: '13', title: 'Docs Folder', children: [] }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ]);
    mockChrome.__setSessionStorage({});
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        url: 'https://developer.mozilla.org/en-US/docs/Web',
        title: 'MDN Web Docs',
        active: true
      } as chrome.tabs.Tab
    ]);

    const { fireEvent } = await import('@testing-library/react');
    render(<App />);

    const folderRow = await screen.findByText('Docs Folder');

    // 1. Right-click "Docs Folder" -> click "Pin Current Tab Here"
    await act(async () => {
      fireEvent.contextMenu(folderRow);
    });
    const pinHereItem = await screen.findByText('Pin Current Tab Here');
    await act(async () => {
      fireEvent.click(pinHereItem);
    });

    let persisted = (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId ||
      {}) as Record<string, { currentUrl: string; originalUrl: string }>;
    expect(
      Object.values(persisted).some(
        (b) => b.currentUrl === 'https://developer.mozilla.org/en-US/docs/Web'
      )
    ).toBe(true);

    // 2. Right-click "Docs Folder" -> click "New Document" -> click "Google Doc"
    await act(async () => {
      fireEvent.contextMenu(folderRow);
    });
    const newDocTrigger = await screen.findByText('New Document');
    await act(async () => {
      fireEvent.click(newDocTrigger);
    });
    const gdocOption = await screen.findByText('Google Doc');
    await act(async () => {
      fireEvent.click(gdocOption);
    });

    persisted = (mockChrome.__getLocalStorage().persistedBindingsByBookmarkId ||
      {}) as Record<string, { currentUrl: string; originalUrl: string }>;
    expect(Object.values(persisted).some((b) => b.originalUrl === 'https://docs.new')).toBe(true);
  });

  it('prompts on first Hide sidebar click, requests optional host permission, enables edge trigger, and closes panel', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    mockChrome.__setLocalStorage({});
    mockChrome.__setHostPermissionsGranted(false);

    render(<App />);

    const hideBtn = await screen.findByLabelText('Hide sidebar');
    await act(async () => {
      fireEvent.click(hideBtn);
    });

    // Confirmation prompt appears explaining why edge trigger needs permission
    expect(await screen.findByText('Hide to Screen Edge?')).toBeInTheDocument();

    const enableBtn = screen.getByRole('button', { name: /Enable Edge Trigger & Hide/i });
    await act(async () => {
      fireEvent.click(enableBtn);
    });

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*']
    });
    expect(mockChrome.__getLocalStorage().edgeTriggerEnabled).toBe(true);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PREPARE_HIDE_SIDEBAR',
        injectIntoOpenTabs: true
      })
    );
    expect(closeSpy).toHaveBeenCalled();

    closeSpy.mockRestore();
  });

  it('closes sidebar immediately on Hide sidebar click when edgeTriggerEnabled and permission are already active', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    mockChrome.__setLocalStorage({ edgeTriggerEnabled: true });
    mockChrome.__setHostPermissionsGranted(true);

    render(<App />);

    // Flush initial permission contains check
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    const hideBtn = await screen.findByLabelText('Hide sidebar');
    await act(async () => {
      fireEvent.click(hideBtn);
    });

    expect(screen.queryByText('Hide to Screen Edge?')).not.toBeInTheDocument();
    expect(closeSpy).toHaveBeenCalledTimes(1);

    closeSpy.mockRestore();
  });

  it('allows closing sidebar without enabling edge trigger ("Just Close Sidebar") and persists edgeTriggerMode changes in Settings', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    mockChrome.__setLocalStorage({});
    mockChrome.__setHostPermissionsGranted(false);

    render(<App />);

    // Click Hide sidebar -> choose "Just Close Sidebar"
    const hideBtn = await screen.findByLabelText('Hide sidebar');
    await act(async () => {
      fireEvent.click(hideBtn);
    });
    const justCloseBtn = await screen.findByRole('button', { name: /Just Close Sidebar/i });
    await act(async () => {
      fireEvent.click(justCloseBtn);
    });

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(mockChrome.__getLocalStorage().edgeTriggerEnabled).toBeUndefined();
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // Clicking Settings opens the full-page Settings tab where Edge Trigger & behavior can be configured
    const settingsBtn = screen.getByTitle('Settings & Appearance');
    await act(async () => {
      fireEvent.click(settingsBtn);
    });

    expect(chrome.runtime.openOptionsPage).toHaveBeenCalledTimes(1);

    closeSpy.mockRestore();
  });

  it('blurs clicked Quick Access / Space bookmark elements and bridges media & arrow keys to the active tab (with guardrails)', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                          {
                            id: 'qa-yt',
                            title: 'YouTube',
                            url: 'https://www.youtube.com/watch?v=abc'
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
        id: 1,
        index: 0,
        windowId: 10,
        active: true,
        url: 'https://example.com',
        title: 'Example',
        status: 'complete'
      } as chrome.tabs.Tab,
      {
        id: 2,
        index: 1,
        windowId: 10,
        active: false,
        url: 'https://www.youtube.com/watch?v=abc',
        title: 'YouTube Watch',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setHostPermissionsGranted(true);

    render(<App />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const ytTile = (await screen.findByText('YouTube')).closest('button')!;
    ytTile.focus();
    expect(document.activeElement).toBe(ytTile);

    vi.mocked(chrome.scripting.executeScript).mockClear();

    // Pointer click activates YouTube tab, blurs the sidebar tile to document.body, and auto-focuses player
    await act(async () => {
      fireEvent.click(ytTile);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(document.activeElement).toBe(document.body);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 2 }
      })
    );

    // Pressing ArrowRight in sidepanel.html forwards keystroke to YouTube tab 2
    vi.mocked(chrome.scripting.executeScript).mockClear();
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight', code: 'ArrowRight' });
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 2 },
        args: [{ key: 'ArrowRight', code: 'ArrowRight', shiftKey: false }]
      })
    );

    // Guardrail: when a button inside the sidebar has keyboard focus (Tab navigation), do NOT forward keys
    vi.mocked(chrome.scripting.executeScript).mockClear();
    ytTile.focus();
    expect(document.activeElement).toBe(ytTile);
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight', code: 'ArrowRight' });
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('never prompts permissions on tab click when ungranted, and shows a 1-click Enable bar only when pressing a media/arrow key', async () => {
    const { fireEvent } = await import('@testing-library/react');
    mockChrome.__setTabs([
      {
        id: 1,
        index: 0,
        windowId: 10,
        active: true,
        url: 'https://www.youtube.com/watch?v=abc',
        title: 'YouTube Video',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setHostPermissionsGranted(false);

    render(<App />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const openTabRow = (await screen.findByText('YouTube Video')).closest('[role="button"]') as HTMLElement;
    await act(async () => {
      fireEvent.click(openTabRow);
      await new Promise((r) => setTimeout(r, 15));
    });

    // Clicking tab never triggers permissions.request or shows hint banner
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(screen.queryByTestId('page-focus-permission-hint')).not.toBeInTheDocument();

    // Pressing ArrowRight while host permission is missing surfaces the subtle 1-click Enable bar
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight', code: 'ArrowRight' });
    });

    const hint = await screen.findByTestId('page-focus-permission-hint');
    expect(hint).toBeInTheDocument();

    const enableBtn = screen.getByRole('button', { name: 'Enable' });
    await act(async () => {
      fireEvent.click(enableBtn);
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(chrome.permissions.request).toHaveBeenCalledWith({
      origins: ['http://*/*', 'https://*/*']
    });
    expect(screen.queryByTestId('page-focus-permission-hint')).not.toBeInTheDocument();
  });

  it('collapses and expands Active Space saved tabs via the chevron button near Home while keeping temporary tabs visible', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                        children: [{ id: '111', title: 'Gmail', url: 'https://mail.google.com' }]
                      },
                      {
                        id: '13',
                        title: 'Saved Project Doc',
                        url: 'https://docs.example.com/project'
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
        windowId: 10,
        active: true,
        url: 'https://news.ycombinator.com',
        title: 'Temporary Tab',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    render(<App />);

    // Both saved tabs and temporary tabs are visible initially
    expect(await screen.findByText('Saved Project Doc')).toBeInTheDocument();
    expect(await screen.findByText('Temporary Tab')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-list-card')).toBeInTheDocument();

    // Click collapse button near Home
    const collapseBtn = screen.getByRole('button', { name: 'Collapse Home' });
    expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
    await act(async () => {
      fireEvent.click(collapseBtn);
    });

    // Saved tabs collapse away, temporary tabs remain visible, and per-space state persists
    expect(screen.queryByTestId('workspace-list-card')).not.toBeInTheDocument();
    expect(screen.queryByText('Saved Project Doc')).not.toBeInTheDocument();
    expect(screen.getByText('Temporary Tab')).toBeInTheDocument();
    expect(
      (
        mockChrome.__getLocalStorage().collapsedSections as {
          workspaceBySpaceId?: Record<string, boolean>;
        }
      )?.workspaceBySpaceId?.home
    ).toBe(true);

    // Clicking "New folder" while collapsed auto-expands Active Space to show the inline input
    const newFolderBtn = screen.getByRole('button', { name: 'New folder' });
    await act(async () => {
      fireEvent.click(newFolderBtn);
    });

    expect(screen.getByTestId('workspace-list-card')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('New folder name...')).toBeInTheDocument();
    expect(screen.getByText('Saved Project Doc')).toBeInTheDocument();

    // Collapse again and expand via the chevron button
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Home' }));
    });
    expect(screen.queryByText('Saved Project Doc')).not.toBeInTheDocument();

    const expandBtn = screen.getByRole('button', { name: 'Expand Home' });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    await act(async () => {
      fireEvent.click(expandBtn);
    });
    expect(screen.getByText('Saved Project Doc')).toBeInTheDocument();
  });

  it('allows moving a Quick Access link to another space via its right-click context menu', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                        children: [{ id: '111', title: 'Gmail', url: 'https://mail.google.com' }]
                      }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      {
                        id: '21',
                        title: 'Quick Access',
                        children: [{ id: '211', title: 'Linear', url: 'https://linear.app' }]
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

    const gmailTile = (await screen.findByText('Gmail')).closest('button')!;

    // Right-click Gmail Quick Access tile -> expand Move to Active Space dropdown -> Move to Work
    await act(async () => {
      fireEvent.contextMenu(gmailTile);
    });

    const moreMoveBtn = await screen.findByRole('button', { name: 'More move options' });
    await act(async () => {
      fireEvent.click(moreMoveBtn);
    });

    const workSubmenuBtn = await screen.findByRole('button', { name: 'Move to Work' });
    expect(workSubmenuBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(workSubmenuBtn);
    });

    expect(chrome.bookmarks.move).toHaveBeenCalledWith('111', { parentId: '20' });

    // Switch to Work space -> Gmail is now present inside Work
    const workSpaceBtn = await screen.findByTitle(/^Work Space/i);
    await act(async () => {
      fireEvent.click(workSpaceBtn);
    });
    expect(await screen.findByText('Gmail')).toBeInTheDocument();
  });

  it('batch-deletes multiple selected saved tabs and closes all their bound browser tabs without leaking into temporary tabs', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: '301', title: 'Docs Spec', url: 'https://docs.example.com' },
                      { id: '302', title: 'API Spec', url: 'https://api.example.com' }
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
        id: 71,
        index: 0,
        windowId: 10,
        active: true,
        pinned: false,
        url: 'https://docs.example.com',
        title: 'Docs Spec',
        status: 'complete'
      } as chrome.tabs.Tab,
      {
        id: 72,
        index: 1,
        windowId: 10,
        active: false,
        pinned: false,
        url: 'https://api.example.com',
        title: 'API Spec',
        status: 'complete'
      } as chrome.tabs.Tab,
      {
        id: 73,
        index: 2,
        windowId: 10,
        active: false,
        pinned: false,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    const removeTabsSpy = vi.spyOn(chrome.tabs, 'remove');

    const { container } = render(<App />);

    // Wait for initial bookmark-to-tab reconciliation so both BookmarkRows are bound to tabs 71 & 72
    await waitFor(() => {
      expect(
        container.querySelector('[data-bookmark-id="301"][data-bound-tab-id="71"]')
      ).not.toBeNull();
      expect(
        container.querySelector('[data-bookmark-id="302"][data-bound-tab-id="72"]')
      ).not.toBeNull();
    });
    expect(await screen.findByText('Hacker News')).toBeInTheDocument();

    const docsRow = container.querySelector('[data-bookmark-id="301"]') as HTMLElement;
    const apiRow = container.querySelector('[data-bookmark-id="302"]') as HTMLElement;

    // Multi-select both saved tabs via metaKey click
    await act(async () => {
      fireEvent.click(docsRow, { metaKey: true });
    });
    await act(async () => {
      fireEvent.click(apiRow, { metaKey: true });
    });

    // Right-click selection -> Delete 2 Selected Tabs
    await act(async () => {
      fireEvent.contextMenu(apiRow);
    });

    const deleteMultiBtn = await screen.findByText('Delete 2 Selected Tabs');
    await act(async () => {
      fireEvent.click(deleteMultiBtn);
    });

    // Both saved tabs are optimistically pruned immediately and both bound browser tabs (71, 72) are closed in one batch
    expect(screen.queryByText('Docs Spec')).not.toBeInTheDocument();
    expect(screen.queryByText('API Spec')).not.toBeInTheDocument();
    expect(removeTabsSpy).toHaveBeenCalledWith([71, 72]);
    expect(screen.getByText('Hacker News')).toBeInTheDocument();
  });

  it('opens a separate copy in Temporary Tabs when clicking Duplicate Tab on an unopened saved tab while keeping the saved tab untouched', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: '401', title: 'Unopened Design Spec', url: 'https://figma.example.com/spec' }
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
        id: 1,
        index: 0,
        windowId: 10,
        active: true,
        pinned: false,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});
    mockChrome.__setSessionStorage({});

    const { container } = render(<App />);

    const savedRow = await waitFor(() => {
      const el = container.querySelector('[data-bookmark-id="401"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    expect(savedRow.getAttribute('data-bound-tab-id')).toBeNull();

    // Right-click the unopened saved tab -> click Duplicate Tab
    await act(async () => {
      fireEvent.contextMenu(savedRow);
    });
    const duplicateBtn = await screen.findByText('Duplicate Tab');
    await act(async () => {
      fireEvent.click(duplicateBtn);
    });

    // Saved tab in Home remains untouched (unbound), while a new temporary tab opens in Temporary Tabs!
    await waitFor(() => {
      const openTabRows = container.querySelectorAll('[data-tab-id]');
      expect(openTabRows.length).toBe(2);
    });
    expect(savedRow.getAttribute('data-bound-tab-id')).toBeNull();
    const createdTabs = mockChrome
      .__getTabs()
      .filter((t) => t.url === 'https://figma.example.com/spec');
    expect(createdTabs).toHaveLength(1);
    expect(container.querySelector(`[data-tab-id="${createdTabs[0].id}"]`)).not.toBeNull();
  });

  it('clears multi-selection on Space switch so batch delete in another Space never deletes items from the previous Space', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'h-1', title: 'Home Doc 1', url: 'https://home1.example.com' },
                      { id: 'h-2', title: 'Home Doc 2', url: 'https://home2.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'w-1', title: 'Work Doc 1', url: 'https://work1.example.com' }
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
    mockChrome.__setSessionStorage({});

    const { container } = render(<App />);

    expect(await screen.findByText('Home Doc 1')).toBeInTheDocument();
    const homeRow1 = container.querySelector('[data-bookmark-id="h-1"]') as HTMLElement;
    const homeRow2 = container.querySelector('[data-bookmark-id="h-2"]') as HTMLElement;

    // Select 2 items in Home
    await act(async () => {
      fireEvent.click(homeRow1, { metaKey: true });
    });
    await act(async () => {
      fireEvent.click(homeRow2, { metaKey: true });
    });
    expect(homeRow1.className).toContain('border-cyan-500');
    expect(homeRow2.className).toContain('border-cyan-500');

    // Switch to Work space -> previous Home selection must be cleared
    const workSpaceBtn = await screen.findByTitle(/^Work Space/i);
    await act(async () => {
      fireEvent.click(workSpaceBtn);
    });

    expect(await screen.findByText('Work Doc 1')).toBeInTheDocument();
    const workRow1 = container.querySelector('[data-bookmark-id="w-1"]') as HTMLElement;
    await act(async () => {
      fireEvent.click(workRow1, { metaKey: true });
    });
    await act(async () => {
      fireEvent.contextMenu(workRow1);
    });

    // Context menu must NOT show "Delete 3 Selected Tabs" (only single-item Delete Tab)
    expect(screen.queryByText(/Delete 3 Selected Tabs/i)).not.toBeInTheDocument();
    const deleteSingleBtn = await screen.findByText('Delete Tab');
    await act(async () => {
      fireEvent.click(deleteSingleBtn);
    });

    // Switch back to Home -> both Home docs remain intact!
    const homeSpaceBtn = await screen.findByTitle(/^Home Space/i);
    await act(async () => {
      fireEvent.click(homeSpaceBtn);
    });
    expect(await screen.findByText('Home Doc 1')).toBeInTheDocument();
    expect(screen.getByText('Home Doc 2')).toBeInTheDocument();
  });

  it('preserves multi-selection when pressing Escape to dismiss ContextMenu and clears selection on a second Escape', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'b-1', title: 'Saved Alpha', url: 'https://alpha.example.com' },
                      { id: 'b-2', title: 'Saved Beta', url: 'https://beta.example.com' }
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
    mockChrome.__setSessionStorage({});

    const { container } = render(<App />);

    expect(await screen.findByText('Saved Alpha')).toBeInTheDocument();
    const row1 = container.querySelector('[data-bookmark-id="b-1"]') as HTMLElement;
    const row2 = container.querySelector('[data-bookmark-id="b-2"]') as HTMLElement;

    await act(async () => {
      fireEvent.click(row1, { metaKey: true });
    });
    await act(async () => {
      fireEvent.click(row2, { metaKey: true });
    });
    await act(async () => {
      fireEvent.contextMenu(row2);
    });

    expect(await screen.findByText('Delete 2 Selected Tabs')).toBeInTheDocument();

    // First Escape closes ContextMenu ONLY — multi-selection remains intact
    await act(async () => {
      fireEvent.keyDown(row2, { key: 'Escape' });
    });
    expect(screen.queryByText('Delete 2 Selected Tabs')).not.toBeInTheDocument();
    expect(row1.className).toContain('border-cyan-500');
    expect(row2.className).toContain('border-cyan-500');

    // Second Escape (with no menu open) clears multi-selection
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(row1.className).not.toContain('border-cyan-500');
    expect(row2.className).not.toContain('border-cyan-500');
  });

  it('evicts prior bookmark binding when Pin Current Tab Here re-binds an already-bound tab, and avoids duplicate or no-op root space renames', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'old-bm', title: 'Old Bound Bookmark', url: 'https://example.com/page' },
                      { id: '13', title: 'Target Folder', children: [] }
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
        id: 1,
        index: 0,
        windowId: 10,
        active: true,
        url: 'https://example.com/page',
        title: 'Example Page',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'old-bm': {
          bookmarkId: 'old-bm',
          tabId: 1,
          windowId: 10,
          originalUrl: 'https://example.com/page',
          currentUrl: 'https://example.com/page',
          currentTitle: 'Example Page',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 1: 'old-bm' }
    });
    mockChrome.__setLocalStorage({ hasDismissedLeftSideTip: true });
    mockChrome.__setSyncStorage({});

    const updateSpy = vi.spyOn(chrome.bookmarks, 'update');

    render(<App />);

    const folderRow = await screen.findByText('Target Folder');
    await act(async () => {
      fireEvent.contextMenu(folderRow);
    });
    const pinHereItem = await screen.findByText('Pin Current Tab Here');
    await act(async () => {
      fireEvent.click(pinHereItem);
    });

    // Session bindings must have exactly ONE bookmark bound to tabId 1 (old-bm evicted)
    const session = mockChrome.__getSessionStorage();
    const bindings = (session.bindingsByBookmarkId || {}) as Record<string, { tabId: number }>;
    expect(bindings['old-bm']).toBeUndefined();
    const boundEntriesForTab1 = Object.values(bindings).filter((b) => b.tabId === 1);
    expect(boundEntriesForTab1).toHaveLength(1);

    // Double-click Space header ("Home") and blur without changing title -> no-op (no bookmarks.update)
    updateSpy.mockClear();
    const spaceHeader = screen.getByTitle('Double-click to rename space');
    await act(async () => {
      fireEvent.doubleClick(spaceHeader);
    });
    const renameInput = screen.getByDisplayValue('Home');
    await act(async () => {
      fireEvent.blur(renameInput);
    });
    expect(updateSpy).not.toHaveBeenCalled();

    // Double-click again, type new name, submit form + blur -> calls bookmarks.update exactly once
    await act(async () => {
      fireEvent.doubleClick(screen.getByTitle('Double-click to rename space'));
    });
    const renameInput2 = screen.getByDisplayValue('Home');
    await act(async () => {
      fireEvent.change(renameInput2, { target: { value: 'Main Hub' } });
      fireEvent.submit(renameInput2.closest('form')!);
      fireEvent.blur(renameInput2);
    });
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith('12', { title: 'Main Hub' });
  });

  it('supports Edit URL on bookmarks/tabs (Save without opening vs Save & Open) and dispatches to center-screen overlay when host permission is granted', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      },
                      {
                        id: 'bm-api',
                        title: 'API Docs',
                        url: 'https://api.example.com/v1/docs?env=dev'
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
        id: 1,
        index: 0,
        windowId: 10,
        active: true,
        url: 'chrome://extensions',
        title: 'Extensions',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);

    const createTabSpy = vi.spyOn(chrome.tabs, 'create');
    const updateBmSpy = vi.spyOn(chrome.bookmarks, 'update');

    render(<App />);
    const bmRow = (await screen.findByText('API Docs')).closest('[role="button"]')!;
    createTabSpy.mockClear();
    updateBmSpy.mockClear();

    // 1. On chrome://extensions active tab, right-click -> Edit URL falls back to Sidebar URL Editor Modal
    await act(async () => {
      fireEvent.contextMenu(bmRow);
    });
    const editUrlMenuBtn = await screen.findByText('Edit URL');
    await act(async () => {
      fireEvent.click(editUrlMenuBtn);
    });

    const dialog = await screen.findByTestId('arctic-url-editor-dialog');
    expect(dialog).toHaveAttribute('open');
    const urlField = screen.getByLabelText('URL') as HTMLTextAreaElement;
    expect(urlField.value).toBe('https://api.example.com/v1/docs?env=dev');

    // Click "Save" -> updates saved bookmark URL ONLY without opening a tab
    await act(async () => {
      fireEvent.change(urlField, {
        target: { value: 'https://api.example.com/v2/docs?env=prod' }
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(updateBmSpy).toHaveBeenCalledWith('bm-api', {
      url: 'https://api.example.com/v2/docs?env=prod'
    });
    expect(createTabSpy).not.toHaveBeenCalled();

    // 2. Reopen Edit URL and click "Save & Open" -> updates bookmark URL AND opens & binds a tab
    const updatedBmRow = (await screen.findByText('API Docs')).closest('[role="button"]')!;
    await act(async () => {
      fireEvent.contextMenu(updatedBmRow);
    });
    await act(async () => {
      fireEvent.click(await screen.findByText('Edit URL'));
    });
    const urlField2 = screen.getByLabelText('URL') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(urlField2, {
        target: { value: 'https://api.example.com/v3/docs' }
      });
      fireEvent.click(screen.getByRole('button', { name: 'Save & Open' }));
    });
    expect(updateBmSpy).toHaveBeenCalledWith('bm-api', {
      url: 'https://api.example.com/v3/docs'
    });
    expect(createTabSpy).toHaveBeenCalledWith({
      url: 'https://api.example.com/v3/docs',
      active: true
    });

    // 3. When active tab is https:// and host permissions are granted, clicking Header URL bar injects urlEditorOverlay.js and activates the focus proxy
    vi.spyOn(chrome.permissions, 'contains').mockResolvedValue(true as never);
    const execSpy = vi.spyOn(chrome.scripting, 'executeScript').mockResolvedValue([] as never);
    vi.spyOn(chrome.tabs, 'sendMessage').mockResolvedValue({
      ok: true,
      tabHasFocus: false
    } as never);

    await act(async () => {
      fireEvent.click(screen.getByText('api.example.com/v3/docs'));
    });

    expect(execSpy).toHaveBeenCalledWith(
      expect.objectContaining({ files: ['urlEditorOverlay.js'] })
    );
    expect(await screen.findByTestId('url-editor-focus-proxy')).toBeInTheDocument();
  });

  it('scopes Active Space collapse state per space so minimizing one space does not minimize another', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'h-1', title: 'Home Bookmark', url: 'https://home.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'w-1', title: 'Work Bookmark', url: 'https://work.example.com' }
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
      { id: 1, windowId: 10, url: 'https://home.example.com', title: 'Home', active: true } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      spaces: [
        { id: 'home', name: 'Home', folderId: '12', icon: 'home', quickAccessFolderId: '11' },
        { id: 'work', name: 'Work', folderId: '20', icon: 'briefcase', quickAccessFolderId: '21' }
      ],
      activeSpaceId: 'home'
    });
    mockChrome.__setSyncStorage({});

    render(<App />);
    expect(await screen.findByText('Home Bookmark')).toBeInTheDocument();

    // Collapse Home Active Space
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Home' }));
    });
    expect(screen.queryByText('Home Bookmark')).not.toBeInTheDocument();

    // Switch to Work Space -> Work Active Space must stay expanded!
    const workSpaceBtn = await screen.findByTitle(/^Work Space/i);
    await act(async () => {
      fireEvent.click(workSpaceBtn);
    });
    expect(await screen.findByText('Work Bookmark')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse Work' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );

    // Switch back to Home Space -> Home remembers it was collapsed!
    const homeSpaceBtn = await screen.findByTitle(/^Home Space/i);
    await act(async () => {
      fireEvent.click(homeSpaceBtn);
    });
    expect(await screen.findByRole('button', { name: 'Expand Home' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByText('Home Bookmark')).not.toBeInTheDocument();
  });

  it('activates the most recently used open tab of the target space when switching between spaces', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'h-1', title: 'Home Docs', url: 'https://home-docs.example.com' }
                    ]
                  },
                  {
                    id: '20',
                    title: 'Work',
                    children: [
                      { id: '21', title: 'Quick Access', children: [] },
                      { id: 'w-1', title: 'Work Jira', url: 'https://jira.example.com' }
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
        id: 101,
        windowId: 10,
        index: 0,
        url: 'https://home-docs.example.com',
        title: 'Home Docs',
        active: true,
        lastAccessed: 500
      } as chrome.tabs.Tab,
      {
        id: 201,
        windowId: 10,
        index: 1,
        url: 'https://jira.example.com',
        title: 'Work Jira',
        active: false,
        lastAccessed: 100
      } as chrome.tabs.Tab,
      {
        id: 202,
        windowId: 10,
        index: 2,
        url: 'https://pr.example.com',
        title: 'Work PR',
        active: false,
        lastAccessed: 900
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      spaces: [
        { id: 'home', name: 'Home', folderId: '12', icon: 'home', quickAccessFolderId: '11' },
        { id: 'work', name: 'Work', folderId: '20', icon: 'briefcase', quickAccessFolderId: '21' }
      ],
      activeSpaceId: 'home',
      tabSpaceByTabId: { 202: 'work' }
    });
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'h-1': {
          bookmarkId: 'h-1',
          tabId: 101,
          windowId: 10,
          originalUrl: 'https://home-docs.example.com',
          currentUrl: 'https://home-docs.example.com',
          currentTitle: 'Home Docs',
          isNavigatedAway: false
        },
        'w-1': {
          bookmarkId: 'w-1',
          tabId: 201,
          windowId: 10,
          originalUrl: 'https://jira.example.com',
          currentUrl: 'https://jira.example.com',
          currentTitle: 'Work Jira',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 101: 'h-1', 201: 'w-1' }
    });
    mockChrome.__setSyncStorage({});

    const updateTabSpy = vi.spyOn(chrome.tabs, 'update');
    const { container } = render(<App />);
    await waitFor(() => {
      expect(container.querySelector('[data-bookmark-id="h-1"]')).toBeInTheDocument();
    });

    // Switch to Work -> activates tab 202 (Work PR, lastAccessed 900 > Work Jira 100)
    const workSpaceBtn = await screen.findByTitle(/^Work Space/i);
    await act(async () => {
      fireEvent.click(workSpaceBtn);
    });
    expect(updateTabSpy).toHaveBeenCalledWith(202, { active: true });

    // Click Work Jira (201) so it becomes Work's most recent tab
    const jiraRow = await screen.findByText('Work Jira');
    await act(async () => {
      fireEvent.click(jiraRow);
    });
    expect(updateTabSpy).toHaveBeenCalledWith(201, { active: true });

    // Switch back to Home -> activates Home's tab 101
    updateTabSpy.mockClear();
    const homeSpaceBtn = await screen.findByTitle(/^Home Space/i);
    await act(async () => {
      fireEvent.click(homeSpaceBtn);
    });
    expect(updateTabSpy).toHaveBeenCalledWith(101, { active: true });

    // Switch to Work again -> now activates Work Jira (201), NOT Work PR (202)
    updateTabSpy.mockClear();
    await act(async () => {
      fireEvent.click(workSpaceBtn);
    });
    expect(updateTabSpy).toHaveBeenCalledWith(201, { active: true });
  });

  it('forwards typing and Ctrl+C from sidepanel into active tab when clicking a terminal tab', async () => {
    const { fireEvent } = await import('@testing-library/react');
    mockChrome.__setHostPermissionsGranted(true);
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
                    children: [{ id: '11', title: 'Quick Access', children: [] }]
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
        id: 1,
        windowId: 10,
        url: 'https://docs.example.com',
        title: 'Docs',
        active: true
      } as chrome.tabs.Tab,
      {
        id: 2,
        windowId: 10,
        url: 'https://shell.example.com/terminal',
        title: 'Cloud Terminal',
        active: false
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      tabPageFocusEnabled: true
    });
    mockChrome.__setSyncStorage({});

    const execSpy = vi
      .spyOn(chrome.scripting, 'executeScript')
      .mockResolvedValue([{ result: true }] as never);

    render(<App />);
    const termTab = await screen.findByText('Cloud Terminal');

    await act(async () => {
      fireEvent.click(termTab);
    });

    execSpy.mockClear();

    // Type 'l' and Ctrl+C while sidepanel holds idle body focus -> forwarded to terminal across allFrames
    await act(async () => {
      fireEvent.keyDown(window, { key: 'l', code: 'KeyL', keyCode: 76 });
      fireEvent.keyDown(window, { key: 'c', code: 'KeyC', keyCode: 67, ctrlKey: true });
    });

    expect(execSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 2, allFrames: true },
        args: [
          expect.objectContaining({
            key: 'l',
            code: 'KeyL',
            ctrlKey: false
          })
        ]
      })
    );
    expect(execSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 2, allFrames: true },
        args: [
          expect.objectContaining({
            key: 'c',
            code: 'KeyC',
            ctrlKey: true
          })
        ]
      })
    );
  });

  it('does not yank sidebar scroll to Chrome next-activated bound bookmark tab when closing the active unpinned tab', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                      { id: '11', title: 'Quick Access', children: [] },
                      { id: 'bm-top', title: 'Pinned Top Bookmark', url: 'https://pinned.example.com' }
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
        id: 10,
        windowId: 10,
        index: 0,
        url: 'https://pinned.example.com',
        title: 'Pinned Top Bookmark',
        active: false
      } as chrome.tabs.Tab,
      {
        id: 20,
        windowId: 10,
        index: 1,
        url: 'https://ephemeral.example.com',
        title: 'Ephemeral Active Tab',
        active: true
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setSessionStorage({
      bindingsByBookmarkId: {
        'bm-top': {
          bookmarkId: 'bm-top',
          tabId: 10,
          windowId: 10,
          originalUrl: 'https://pinned.example.com',
          currentUrl: 'https://pinned.example.com',
          currentTitle: 'Pinned Top Bookmark',
          isNavigatedAway: false
        }
      },
      bookmarkIdByTabId: { 10: 'bm-top' }
    });
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      tabSpaceByTabId: { 20: 'home' }
    });
    mockChrome.__setSyncStorage({});

    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;

    try {
      render(<App />);
      const ephemeralRow = (await screen.findByText('Ephemeral Active Tab')).closest(
        '[role="button"]'
      )!;
      expect(await screen.findByText('Pinned Top Bookmark')).toBeInTheDocument();
      scrollIntoViewSpy.mockClear();

      // Close the active unpinned tab via right-click -> Close Tab; mockChrome activates tab 10 ('bm-top')
      await act(async () => {
        fireEvent.contextMenu(ephemeralRow);
      });
      const closeBtn = await screen.findByText('Close Tab');
      await act(async () => {
        fireEvent.click(closeBtn);
        await chrome.tabs.update(10, { active: true });
      });

      expect(screen.queryByText('Ephemeral Active Tab')).not.toBeInTheDocument();
      // Sidebar must NOT auto-scroll/yank to Pinned Top Bookmark on close-induced activation!
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('opens a new temporary document tab from the Temporary Tabs + dropdown and opens ReminderPopover from right-click menu', async () => {
    const { fireEvent } = await import('@testing-library/react');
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
                    children: [{ id: '11', title: 'Quick Access', children: [] }]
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
        id: 1,
        index: 0,
        windowId: 10,
        active: true,
        url: 'https://news.ycombinator.com',
        title: 'Hacker News',
        status: 'complete'
      } as chrome.tabs.Tab
    ]);
    mockChrome.__setLocalStorage({
      hasDismissedLeftSideTip: true,
      collapsedSections: { quickAccess: false, workspace: false, todayTabs: true }
    });
    mockChrome.__setSyncStorage({});
    mockChrome.__setSessionStorage({});

    const createBookmarkSpy = vi.spyOn(chrome.bookmarks, 'create');
    createBookmarkSpy.mockClear();

    render(<App />);

    // Temporary Tabs starts collapsed -> click Create options chevron on + split-button and select Google Sheet
    const createOptionsBtn = await screen.findByTitle('Create options');
    await act(async () => {
      fireEvent.click(createOptionsBtn);
    });
    const sheetBtn = await screen.findByText('Google Sheet');
    await act(async () => {
      fireEvent.click(sheetBtn);
    });

    // Auto-expands Temporary Tabs, opens https://sheets.new as a temporary tab, and does NOT create a permanent bookmark
    expect(createBookmarkSpy).not.toHaveBeenCalled();
    const hnRow = (await screen.findByText('Hacker News')).closest('[role="button"]')!;
    expect(mockChrome.__getTabs().some((t) => t.url === 'https://sheets.new')).toBe(true);

    // Right-click temporary tab -> click Set Reminder -> opens ReminderPopover
    await act(async () => {
      fireEvent.contextMenu(hnRow);
    });
    const setReminderItem = await screen.findByText('Set Reminder');
    await act(async () => {
      fireEvent.click(setReminderItem);
    });

    expect(await screen.findByText('Set Tab Reminder')).toBeInTheDocument();
  });

  it("shows subtle dot on the footer Settings gear after an update, opens settings.html#whats-new on click, and clears the dot", async () => {
    mockChrome.__setLocalStorage({
      lastSeenWhatsNewVersion: '2.8.1',
      whatsNewUnreadVersion: '2.9.0'
    });
    mockChrome.__setSyncStorage({});
    vi.mocked(chrome.tabs.create).mockClear();
    vi.mocked(chrome.runtime.openOptionsPage).mockClear();

    render(<App />);

    expect(await screen.findByTestId('settings-whats-new-dot')).toBeInTheDocument();
    const settingsBtn = screen.getByRole('button', {
      name: "What's New in v2.9.0 — Settings & Appearance"
    });

    await act(async () => {
      fireEvent.click(settingsBtn);
    });

    expect(chrome.tabs.create).toHaveBeenCalledWith({
      url: 'chrome-extension://mock-extension-id/settings.html#whats-new'
    });
    expect(chrome.runtime.openOptionsPage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('settings-whats-new-dot')).not.toBeInTheDocument();
    expect(mockChrome.__getLocalStorage().whatsNewUnreadVersion).toBeNull();
    expect(mockChrome.__getLocalStorage().lastSeenWhatsNewVersion).toBe('2.9.0');
  });
});
