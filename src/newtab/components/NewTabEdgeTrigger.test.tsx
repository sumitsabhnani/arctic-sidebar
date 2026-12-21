import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { NewTabEdgeTrigger } from './NewTabEdgeTrigger';
import { mockChrome } from '../../test/setup';

describe('NewTabEdgeTrigger component', () => {
  it('renders only when edgeTriggerEnabled is true and sidebar is closed in window, and opens sidePanel on click', async () => {
    mockChrome.__setLocalStorage({
      edgeTriggerEnabled: true,
      sidebarDockSide: 'left'
    });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

    const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
    render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

    const rail = await screen.findByTestId('newtab-edge-trigger');
    expect(rail).toBeInTheDocument();

    const expandBtn = screen.getByLabelText('Show Arctic Sidebar');
    expect(expandBtn).toBeInTheDocument();

    // Clicking the Expand button opens native sidePanel for windowId 10
    await act(async () => {
      fireEvent.click(expandBtn);
    });
    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 10 });
  });

  it('renders Quick Access icons and activates bound tabs without reopening the full sidebar', async () => {
    mockChrome.__setLocalStorage({
      edgeTriggerEnabled: true,
      sidebarDockSide: 'left'
    });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string };
        if (m?.type === 'GET_EDGE_TRIGGER_STATE') {
          sendResponse({
            windowId: 10,
            openWindowIds: [],
            edgeTriggerEnabled: true,
            side: 'left',
            quickAccessItems: [
              {
                id: 'qa-github',
                title: 'GitHub',
                url: 'https://github.com',
                faviconDataUrl: '',
                isActive: false,
                isOpen: true,
                isNavigatedAway: false
              }
            ]
          });
        }
      }
    );

    const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
    render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

    const qaBtn = await screen.findByLabelText('GitHub');
    expect(qaBtn).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(qaBtn);
    });

    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'ACTIVATE_QUICK_ACCESS_FROM_EDGE',
      bookmarkId: 'qa-github',
      windowId: 10,
      forceReset: false
    });
    expect(mockChrome.sidePanel.open).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.doubleClick(qaBtn);
    });

    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'ACTIVATE_QUICK_ACCESS_FROM_EDGE',
      bookmarkId: 'qa-github',
      windowId: 10,
      forceReset: true
    });
  });

  it('hides automatically when openSidePanelWindowIds includes current windowId', async () => {
    mockChrome.__setLocalStorage({ edgeTriggerEnabled: true });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [10] });

    const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
    render(<NewTabEdgeTrigger theme="light" colorTheme="pure-monochrome" windowIdRef={winIdRef} />);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(screen.queryByTestId('newtab-edge-trigger')).not.toBeInTheDocument();

    // When window 10 closes its side panel, trigger appears
    await act(async () => {
      await chrome.storage.session.set({ openSidePanelWindowIds: [] });
    });
    expect(await screen.findByTestId('newtab-edge-trigger')).toBeInTheDocument();
  });

  it('renders Space tabs and click-to-open Folder flyout alongside Quick Access with a separator', async () => {
    mockChrome.__setLocalStorage({ edgeTriggerEnabled: true, sidebarDockSide: 'left' });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string };
        if (m?.type === 'GET_EDGE_TRIGGER_STATE') {
          sendResponse({
            windowId: 10,
            openWindowIds: [],
            edgeTriggerEnabled: true,
            side: 'left',
            quickAccessItems: [
              {
                id: 'qa-gh',
                title: 'GitHub',
                url: 'https://github.com',
                faviconDataUrl: '',
                isActive: false,
                isOpen: true,
                isNavigatedAway: false
              }
            ],
            spaceItems: [
              {
                type: 'bookmark',
                id: 'sp-lin',
                title: 'Linear',
                url: 'https://linear.app',
                faviconDataUrl: '',
                isActive: false,
                isOpen: false,
                isNavigatedAway: false
              },
              {
                type: 'folder',
                id: 'f-specs',
                title: 'Specs',
                hasActiveChild: false,
                hasOpenChild: false,
                hasNavigatedAwayChild: false,
                itemCount: 1,
                children: [
                  {
                    type: 'bookmark',
                    id: 'f-prd',
                    title: 'Product Spec',
                    url: 'https://docs.google.com/prd',
                    faviconDataUrl: '',
                    isActive: false,
                    isOpen: false,
                    isNavigatedAway: false
                  }
                ]
              }
            ]
          });
        }
      }
    );

    const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
    render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

    expect(await screen.findByLabelText('GitHub')).toBeInTheDocument();
    expect(screen.getByRole('separator')).toBeInTheDocument();
    expect(screen.getByLabelText('Linear')).toBeInTheDocument();

    const folderBtn = screen.getByLabelText('Specs');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    // Click folder -> opens flyout menu
    await act(async () => {
      fireEvent.click(folderBtn);
    });
    expect(screen.getByRole('menu', { name: 'Specs' })).toBeInTheDocument();
    expect(screen.getByText('Product Spec')).toBeInTheDocument();

    // Press Escape -> closes flyout menu
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    // Reopen folder and click 'Product Spec' -> activates bookmark and closes flyout
    await act(async () => {
      fireEvent.click(folderBtn);
    });
    mockChrome.runtime.sendMessage.mockClear();

    await act(async () => {
      fireEvent.click(screen.getByText('Product Spec'));
    });

    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'ACTIVATE_QUICK_ACCESS_FROM_EDGE',
      bookmarkId: 'f-prd',
      windowId: 10,
      forceReset: false
    });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('applies 36px root padding in push mode and removes it when sidePanel opens or when switched to hover mode', async () => {
    mockChrome.__setLocalStorage({
      edgeTriggerEnabled: true,
      edgeTriggerMode: 'push',
      sidebarDockSide: 'left'
    });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

    const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
    render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

    const rail = await screen.findByTestId('newtab-edge-trigger');
    expect(rail).toHaveAttribute('data-mode', 'push');
    expect(document.documentElement.style.paddingLeft).toBe('36px');

    // Switch to hover mode -> removes 36px push and collapses rail until edge sensor is hovered
    await act(async () => {
      await chrome.storage.local.set({ edgeTriggerMode: 'hover' });
    });

    expect(document.documentElement.style.paddingLeft).toBe('');
    expect(rail).toHaveAttribute('data-mode', 'hover');
    expect(rail).toHaveAttribute('data-expanded', 'false');

    const sensor = screen.getByTestId('newtab-edge-hover-sensor');
    await act(async () => {
      fireEvent.mouseEnter(sensor);
    });
    expect(rail).toHaveAttribute('data-expanded', 'true');

    // Moving cursor away from edge collapses rail on first hover-out even without rail.mouseLeave
    await act(async () => {
      fireEvent.mouseMove(window, { clientX: 140, clientY: 200 });
      await new Promise((r) => setTimeout(r, 180));
    });
    expect(rail).toHaveAttribute('data-expanded', 'false');

    // Switch back to push and open sidePanel -> padding resets cleanly when hidden
    await act(async () => {
      await chrome.storage.local.set({ edgeTriggerMode: 'push' });
    });
    expect(document.documentElement.style.paddingLeft).toBe('36px');

    await act(async () => {
      await chrome.storage.session.set({ openSidePanelWindowIds: [10] });
    });
    expect(document.documentElement.style.paddingLeft).toBe('');
  });

  it('renders Today Tabs with click, double-click, and middle-click close, and supports Option A overlay scrollbar drag without collapsing hover mode', async () => {
    mockChrome.__setLocalStorage({
      edgeTriggerEnabled: true,
      edgeTriggerMode: 'hover',
      sidebarDockSide: 'left'
    });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string };
        if (m?.type === 'GET_EDGE_TRIGGER_STATE') {
          sendResponse({
            windowId: 10,
            openWindowIds: [],
            edgeTriggerEnabled: true,
            side: 'left',
            mode: 'hover',
            quickAccessItems: [
              {
                id: 'qa-gh',
                title: 'GitHub',
                url: 'https://github.com',
                faviconDataUrl: '',
                isActive: false,
                isOpen: false,
                isNavigatedAway: false
              }
            ],
            spaceItems: [],
            todayTabItems: [
              {
                tabId: 501,
                title: 'Arctic PR Review',
                url: 'https://github.com/org/repo/pull/20',
                faviconDataUrl: '',
                isActive: true,
                isDiscarded: false,
                isAudible: true,
                isMuted: false
              },
              {
                tabId: 502,
                title: 'Design Notes',
                url: 'https://notion.so/design',
                faviconDataUrl: '',
                isActive: false,
                isDiscarded: true,
                isAudible: false,
                isMuted: false
              }
            ]
          });
        }
      }
    );

    const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
    render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

    const sensor = await screen.findByTestId('newtab-edge-hover-sensor');
    await act(async () => {
      fireEvent.mouseEnter(sensor);
    });

    const rail = screen.getByTestId('newtab-edge-trigger');
    expect(rail).toHaveAttribute('data-expanded', 'true');

    const prTabBtn = screen.getByLabelText('Arctic PR Review');
    const notesTabBtn = screen.getByLabelText('Design Notes');
    expect(prTabBtn).toHaveAttribute('data-section', 'today');
    expect(notesTabBtn).toHaveAttribute('data-discarded', 'true');

    // Click -> activates Today tab
    mockChrome.runtime.sendMessage.mockClear();
    await act(async () => {
      fireEvent.click(notesTabBtn);
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'ACTIVATE_TODAY_TAB_FROM_EDGE',
      tabId: 502,
      windowId: 10,
      forceReload: false
    });

    // Double-click -> activates & reloads Today tab
    mockChrome.runtime.sendMessage.mockClear();
    await act(async () => {
      fireEvent.doubleClick(prTabBtn);
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'ACTIVATE_TODAY_TAB_FROM_EDGE',
      tabId: 501,
      windowId: 10,
      forceReload: true
    });

    // Middle-click (auxClick button=1) -> closes Today tab
    mockChrome.runtime.sendMessage.mockClear();
    await act(async () => {
      fireEvent(
        notesTabBtn,
        new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
      );
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'CLOSE_TODAY_TAB_FROM_EDGE',
      tabId: 502,
      windowId: 10
    });

    // Mock vertical overflow on scroll list for Option A overlay scrollbar
    const list = screen.getByTestId('newtab-edge-scroll-list');
    const track = screen.getByTestId('newtab-edge-scroll-track');
    const thumb = screen.getByTestId('newtab-edge-scroll-thumb');

    let currentScrollTop = 0;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 600 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 200 });
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => currentScrollTop,
      set: (val: number) => {
        currentScrollTop = val;
      }
    });

    await act(async () => {
      fireEvent.scroll(list);
    });
    expect(track).toHaveAttribute('data-scrollable', 'true');
    expect(list).toHaveAttribute('data-can-scroll-up', 'false');
    expect(list).toHaveAttribute('data-can-scroll-down', 'true');

    // Drag thumb and move cursor well past 40px hover zone -> scrollTop updates and rail stays expanded
    await act(async () => {
      fireEvent.pointerDown(thumb, { button: 0, clientX: 34, clientY: 20 });
    });
    expect(track).toHaveAttribute('data-dragging', 'true');

    await act(async () => {
      fireEvent.pointerMove(window, { clientX: 180, clientY: 95 });
      fireEvent.mouseMove(window, { clientX: 180, clientY: 95 });
      await new Promise((r) => setTimeout(r, 200));
    });

    expect(currentScrollTop).toBeGreaterThan(100);
    expect(list).toHaveAttribute('data-can-scroll-up', 'true');
    expect(rail).toHaveAttribute('data-expanded', 'true');

    // Release pointer outside rail -> collapses after hover timeout
    await act(async () => {
      fireEvent.pointerUp(window, { clientX: 180, clientY: 95 });
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(track).toHaveAttribute('data-dragging', 'false');
    expect(rail).toHaveAttribute('data-expanded', 'false');
  });

  it('falls back from a failed faviconDataUrl to /_favicon/ and recovers when ARCTIC_EDGE_ITEMS_UPDATED delivers a fresh faviconDataUrl', async () => {
    mockChrome.__setLocalStorage({
      edgeTriggerEnabled: true,
      edgeTriggerMode: 'push',
      sidebarDockSide: 'left'
    });
    mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

    let runtimeMessageListener: ((msg: unknown) => void) | null = null;
    const origAddListener = mockChrome.runtime.onMessage.addListener;
    mockChrome.runtime.onMessage.addListener = vi.fn((fn: any) => {
      runtimeMessageListener = fn;
      return origAddListener(fn);
    }) as any;

    try {
      mockChrome.runtime.onMessage.addListener(
        (
          msg: unknown,
          _sender: chrome.runtime.MessageSender,
          sendResponse: (resp?: unknown) => void
        ) => {
          const m = msg as { type?: string };
          if (m?.type === 'GET_EDGE_TRIGGER_STATE') {
            sendResponse({
              windowId: 10,
              openWindowIds: [],
              edgeTriggerEnabled: true,
              side: 'left',
              mode: 'push',
              quickAccessItems: [
                {
                  id: 'qa-app',
                  title: 'Acme Portal',
                  url: 'https://portal.acme.com',
                  faviconDataUrl: 'data:image/png;base64,CORRUPT_INITIAL',
                  isActive: false,
                  isOpen: true,
                  isNavigatedAway: false
                }
              ],
              spaceItems: [],
              todayTabItems: []
            });
          }
        }
      );

      const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
      render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

      const btn = await screen.findByLabelText('Acme Portal');
      let img = btn.querySelector('img');
      expect(img?.getAttribute('src')).toBe('data:image/png;base64,CORRUPT_INITIAL');

      // 1. Initial dataUrl fails -> steps to /_favicon/ fallback instead of locking onto monogram
      fireEvent.error(img!);
      img = btn.querySelector('img');
      expect(img).toBeInTheDocument();
      expect(img?.getAttribute('src')).toContain('/_favicon/');

      // 2. /_favicon/ also fails -> shows monogram 'A'
      fireEvent.error(img!);
      expect(btn.querySelector('img')).not.toBeInTheDocument();
      expect(btn.textContent).toContain('A');

      // 3. Reload finishes in background -> ARCTIC_EDGE_ITEMS_UPDATED delivers verified dataUrl -> recovers!
      await act(async () => {
        runtimeMessageListener?.({
          type: 'ARCTIC_EDGE_ITEMS_UPDATED',
          windowId: 10,
          quickAccessItems: [
            {
              id: 'qa-app',
              title: 'Acme Portal',
              url: 'https://portal.acme.com',
              faviconDataUrl: 'data:image/png;base64,RECOVERED_REAL_ICON',
              isActive: true,
              isOpen: true,
              isNavigatedAway: false
            }
          ],
          spaceItems: [],
          todayTabItems: []
        });
      });

      img = btn.querySelector('img');
      expect(img).toBeInTheDocument();
      expect(img?.getAttribute('src')).toBe('data:image/png;base64,RECOVERED_REAL_ICON');
    } finally {
      mockChrome.runtime.onMessage.addListener = origAddListener;
    }
  });

  it('does not resurrect the push rail when openSidePanelWindowIds updates after viewport resize already completed', async () => {
    const origInnerWidth = window.innerWidth;
    let mockViewportWidth = 1440;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      get: () => mockViewportWidth
    });
    const rectSpy = vi
      .spyOn(document.documentElement, 'getBoundingClientRect')
      .mockImplementation(
        () =>
          ({
            width: mockViewportWidth,
            height: 900,
            top: 0,
            left: 0,
            right: mockViewportWidth,
            bottom: 900,
            x: 0,
            y: 0,
            toJSON: () => ({})
          }) as DOMRect
      );

    try {
      mockChrome.__setLocalStorage({
        edgeTriggerEnabled: true,
        edgeTriggerMode: 'push',
        sidebarDockSide: 'left'
      });
      mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

      const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
      render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

      const expandBtn = await screen.findByLabelText('Show Arctic Sidebar');
      expect(document.documentElement.style.paddingLeft).toBe('36px');

      // 1. User clicks Expand -> holds 36px rail until Chrome shrinks viewport
      await act(async () => {
        fireEvent.click(expandBtn);
      });
      expect(screen.queryByTestId('newtab-edge-trigger')).toBeInTheDocument();

      // 2. Chrome shrinks viewport (1440 -> 1120) -> hold completes, rail unmounts and padding clears
      mockViewportWidth = 1120;
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(screen.queryByTestId('newtab-edge-trigger')).not.toBeInTheDocument();
      expect(document.documentElement.style.paddingLeft).toBe('');

      // 3. sidepanel.html finishes booting and writes openSidePanelWindowIds: [10] -> must NOT re-mount rail!
      await act(async () => {
        await chrome.storage.session.set({ openSidePanelWindowIds: [10] });
      });
      expect(screen.queryByTestId('newtab-edge-trigger')).not.toBeInTheDocument();
      expect(document.documentElement.style.paddingLeft).toBe('');
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, 'innerWidth', {
        configurable: true,
        value: origInnerWidth
      });
    }
  });

  it('handles EDGE_WINDOW_CHANGED migration, suppresses push padding in fullscreen, clamps tall folder flyouts, and hydrates cold folder favicons', async () => {
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 500
    });

    let runtimeMessageListener: ((msg: unknown) => void) | null = null;
    const origAddListener = mockChrome.runtime.onMessage.addListener;
    mockChrome.runtime.onMessage.addListener = vi.fn((fn: any) => {
      runtimeMessageListener = fn;
      return origAddListener(fn);
    }) as any;

    let backendWinId = 10;
    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string; windowId?: number };
        if (m?.type === 'GET_EDGE_TRIGGER_STATE') {
          sendResponse({
            windowId: m.windowId ?? backendWinId,
            openWindowIds: [],
            edgeTriggerEnabled: true,
            side: 'left',
            mode: 'push',
            quickAccessItems: [],
            spaceItems: [
              {
                type: 'folder',
                id: 'f-tall',
                title: 'Tall Folder',
                hasActiveChild: false,
                hasOpenChild: false,
                hasNavigatedAwayChild: false,
                itemCount: 1,
                children: [
                  {
                    type: 'bookmark',
                    id: 'f-cold-bm',
                    title: 'Cold Spec',
                    url: 'https://cold.example.com/spec',
                    faviconDataUrl: '',
                    isActive: false,
                    isOpen: false,
                    isNavigatedAway: false
                  }
                ]
              }
            ],
            todayTabItems:
              (m.windowId ?? backendWinId) === 10
                ? [
                    {
                      tabId: 111,
                      title: 'Win10 Today',
                      url: 'https://w10.example.com',
                      faviconDataUrl: '',
                      isActive: false
                    }
                  ]
                : [
                    {
                      tabId: 222,
                      title: 'Win20 Today',
                      url: 'https://w20.example.com',
                      faviconDataUrl: '',
                      isActive: true
                    }
                  ]
          });
        } else if (m?.type === 'GET_EDGE_FOLDER_FAVICONS') {
          sendResponse({
            ok: true,
            favicons: {
              'https://cold.example.com/spec': 'data:image/png;base64,LAZY_FOLDER_ICON'
            }
          });
        }
      }
    );

    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        return this.getAttribute?.('role') === 'menu' ? 380 : 28;
      }
    });

    try {
      mockChrome.__setLocalStorage({
        edgeTriggerEnabled: true,
        edgeTriggerMode: 'push',
        sidebarDockSide: 'left'
      });
      mockChrome.__setSessionStorage({ openSidePanelWindowIds: [] });

      const winIdRef = { current: 10 } as React.MutableRefObject<number | null>;
      render(<NewTabEdgeTrigger theme="dark" colorTheme="glacier-blue" windowIdRef={winIdRef} />);

      expect(await screen.findByLabelText('Win10 Today')).toBeInTheDocument();
      expect(document.documentElement.style.paddingLeft).toBe('36px');

      // 1. Opening a tall 380px folder near y=420 in a 500px-high viewport clamps top to 500 - 380 - 8 = 112px (never clipped at 260px)
      const folderBtn = screen.getByLabelText('Tall Folder');
      vi.spyOn(folderBtn, 'getBoundingClientRect').mockReturnValue({
        top: 420,
        bottom: 448,
        left: 4,
        right: 32,
        width: 28,
        height: 28,
        x: 4,
        y: 420,
        toJSON: () => ({})
      } as DOMRect);

      await act(async () => {
        fireEvent.click(folderBtn);
      });

      const menu = screen.getByRole('menu', { name: 'Tall Folder' });
      expect(menu.style.top).toBe('112px');

      // Cold folder item hydrated via GET_EDGE_FOLDER_FAVICONS
      const coldImg = screen.getByText('Cold Spec').closest('button')?.querySelector('img');
      expect(coldImg?.getAttribute('src')).toBe('data:image/png;base64,LAZY_FOLDER_ICON');

      // 2. Fullscreen suppresses rail and removes 36px root padding cleanly
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: document.documentElement
      });
      await act(async () => {
        document.dispatchEvent(new Event('fullscreenchange'));
      });
      expect(screen.queryByTestId('newtab-edge-trigger')).not.toBeInTheDocument();
      expect(document.documentElement.style.paddingLeft).toBe('');

      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: null
      });
      await act(async () => {
        document.dispatchEvent(new Event('fullscreenchange'));
      });
      expect(await screen.findByTestId('newtab-edge-trigger')).toBeInTheDocument();
      expect(document.documentElement.style.paddingLeft).toBe('36px');

      // 3. Moving tab to Window 20 via EDGE_WINDOW_CHANGED updates windowId, re-hydrates Window 20 items, and targets Window 20 on Expand
      backendWinId = 20;
      await act(async () => {
        runtimeMessageListener?.({
          type: 'EDGE_WINDOW_CHANGED',
          windowId: 20,
          openWindowIds: []
        });
      });

      expect(await screen.findByLabelText('Win20 Today')).toBeInTheDocument();
      expect(screen.queryByLabelText('Win10 Today')).not.toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByLabelText('Show Arctic Sidebar'));
      });
      expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 20 });
    } finally {
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: null
      });
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: origInnerHeight
      });
      if (origOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      }
      mockChrome.runtime.onMessage.addListener = origAddListener;
    }
  });
});
