import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { SettingsApp } from './App';
import { openArcticSettingsPage } from '../shared/openSettings';
import { detectIsMacPlatform } from '../shared/shortcuts';
import { readThemeBootstrap, resetThemeBootstrapForTests } from '../sidepanel/utils/theme';
import { mockChrome } from '../test/setup';

describe('Full-page SettingsApp', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  it('renders Appearance section by default and switches theme mode, palettes, density, and Chrome Appearance', async () => {
    render(<SettingsApp />);

    expect(screen.getByRole('heading', { level: 1, name: 'Appearance' })).toBeInTheDocument();
    expect(screen.getByText('Theme Mode')).toBeInTheDocument();
    expect(screen.getByText('Color Palettes')).toBeInTheDocument();
    expect(screen.getByText('Comfort Mid-Tones')).toBeInTheDocument();
    expect(screen.getByText('Classic Palettes')).toBeInTheDocument();
    expect(screen.getByText('Quick Access Density')).toBeInTheDocument();
    expect(screen.getByText('Tabs Density')).toBeInTheDocument();

    // Switch theme modes
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    });
    expect(mockChrome.__getLocalStorage().theme).toBe('dark');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Soft' }));
    });
    expect(mockChrome.__getLocalStorage().theme).toBe('soft');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'System' }));
    });
    expect(mockChrome.__getLocalStorage().theme).toBe('system');

    // Select a Comfort palette -> also sets Soft theme mode
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Nordic Dusk/i }));
    });
    expect(mockChrome.__getLocalStorage().colorTheme).toBe('nordic-dusk');
    expect(mockChrome.__getLocalStorage().theme).toBe('soft');

    // Select a Classic palette
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Midnight Amethyst/i }));
    });
    expect(mockChrome.__getLocalStorage().colorTheme).toBe('midnight-amethyst');

    // Toggle Quick Access & Tabs density separately
    const compactButtons = screen.getAllByRole('button', { name: 'Compact' });
    expect(compactButtons).toHaveLength(2);
    await act(async () => {
      fireEvent.click(compactButtons[0]);
    });
    expect(mockChrome.__getLocalStorage().quickAccessDensity).toBe('compact');

    const relaxedButtons = screen.getAllByRole('button', { name: 'Relaxed' });
    await act(async () => {
      fireEvent.click(relaxedButtons[1]);
    });
    expect(mockChrome.__getLocalStorage().tabsDensity).toBe('relaxed');

    // Sidebar Position button opens chrome://settings/appearance
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Open Chrome Appearance/i }));
    });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://settings/appearance' });
  });

  it('configures Browsing & Overlays (Edge Trigger, Page Focus, and On-Page Highlight Pill actions)', async () => {
    mockChrome.__setHostPermissionsGranted(false);
    mockChrome.__setLocalStorage({
      edgeTriggerEnabled: false,
      edgeTriggerMode: 'push',
      tabPageFocusEnabled: false,
      highlightPillEnabled: false
    });

    render(<SettingsApp />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Browsing & Overlays' }));
    });

    expect(
      screen.getByRole('heading', { level: 1, name: 'Browsing & Overlays' })
    ).toBeInTheDocument();

    // Enable Edge Trigger (requests host permission and switches to Auto-Hide on Hover)
    const edgeSwitch = screen.getByRole('switch', { name: 'Edge Trigger When Hidden' });
    expect(edgeSwitch).toHaveAttribute('aria-checked', 'false');

    await act(async () => {
      fireEvent.click(edgeSwitch);
    });
    expect(chrome.permissions.request).toHaveBeenCalled();
    expect(mockChrome.__getLocalStorage().edgeTriggerEnabled).toBe(true);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'SYNC_EDGE_TRIGGER',
      injectIntoOpenTabs: true
    });

    const hoverBtn = await screen.findByRole('button', { name: 'Auto-Hide on Hover' });
    await act(async () => {
      fireEvent.click(hoverBtn);
    });
    expect(mockChrome.__getLocalStorage().edgeTriggerMode).toBe('hover');

    // Toggle Page Focus
    const pageFocusSwitch = screen.getByRole('switch', {
      name: 'Page Focus & Media Keys on Tab Switch'
    });
    await act(async () => {
      fireEvent.click(pageFocusSwitch);
    });
    expect(mockChrome.__getLocalStorage().tabPageFocusEnabled).toBe(true);

    // Enable On-Page Highlight Pill and configure individual button checkboxes
    const pillSwitch = screen.getByRole('switch', {
      name: 'On-Page Highlight Pill (Share & Save Quotes)'
    });
    expect(screen.queryByText(/Visible Pill Buttons/i)).toBeNull();

    await act(async () => {
      fireEvent.click(pillSwitch);
    });
    expect(mockChrome.__getLocalStorage().highlightPillEnabled).toBe(true);
    expect(await screen.findByText('Visible Pill Buttons (5/5)')).toBeInTheDocument();

    const translateCheckbox = screen.getByRole('checkbox', { name: /Translate/i });
    expect(translateCheckbox).toBeChecked();
    await act(async () => {
      fireEvent.click(translateCheckbox);
    });
    expect(screen.getByText('Visible Pill Buttons (4/5)')).toBeInTheDocument();
    expect(mockChrome.__getLocalStorage().highlightPillActions).toEqual({
      searchOrOpenLink: true,
      translate: false,
      copyText: true,
      copyLink: true,
      saveHighlight: true
    });

    // Uncheck remaining buttons -> displays empty selection notice and Select all restores all 5
    for (const label of [/Copy Text/i, /Copy Link/i, /Search Web/i, /Save Highlight/i]) {
      await act(async () => {
        fireEvent.click(screen.getByRole('checkbox', { name: label }));
      });
    }
    expect(screen.getByText('Visible Pill Buttons (0/5)')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/No buttons selected/i);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    });
    expect(screen.getByText('Visible Pill Buttons (5/5)')).toBeInTheDocument();
  });

  it('configures Tabs & Memory (Memory Saver bar, Hibernate Now, Auto-Archive)', async () => {
    mockChrome.__setTabs([
      {
        id: 1,
        windowId: 10,
        active: true,
        discarded: false,
        url: 'chrome-extension://mock-extension-id/settings.html',
        title: 'Arctic Settings'
      } as chrome.tabs.Tab,
      {
        id: 2,
        windowId: 10,
        active: false,
        discarded: false,
        url: 'https://example.com',
        title: 'Example'
      } as chrome.tabs.Tab,
      {
        id: 3,
        windowId: 10,
        active: false,
        discarded: false,
        url: 'https://github.com',
        title: 'GitHub'
      } as chrome.tabs.Tab
    ]);

    render(<SettingsApp />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tabs & Memory' }));
    });

    const memorySwitch = screen.getByRole('switch', { name: 'Memory Saver Status Bar' });
    expect(memorySwitch).toHaveAttribute('aria-checked', 'false');

    await act(async () => {
      fireEvent.click(memorySwitch);
    });
    expect(mockChrome.__getLocalStorage().showMemorySaverBar).toBe(true);

    // Hibernate background tabs (skips active settings tab)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hibernate Tabs' }));
    });
    expect(chrome.tabs.discard).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(/Hibernated 2 background tabs/i)).toBeInTheDocument();

    // Auto-Archive interval
    const archiveSelect = screen.getByLabelText(/Auto-Archive Inactive Unpinned Tabs/i);
    await act(async () => {
      fireEvent.change(archiveSelect, { target: { value: '7d' } });
    });
    expect(mockChrome.__getLocalStorage().autoArchiveInterval).toBe('7d');
  });

  it('displays Folders & Spaces mapping and resets defaults', async () => {
    render(<SettingsApp />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Folders & Spaces' }));
    });

    expect(screen.getByLabelText('Quick Access Folder (Top Grid)')).toBeInTheDocument();
    expect(screen.getByLabelText('Active Space Folder (Sidebar Tree)')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Reset Defaults/i }));
    });

    expect(
      await screen.findByText(/Reset folder mappings to default Arctic folders/i)
    ).toBeInTheDocument();
  });

  it('shows live Sidebar Toggle Shortcut, all Arctic shortcut groups, and platform toggle when navigated to #shortcuts', async () => {
    window.location.hash = '#shortcuts';
    mockChrome.__setCommands([
      { name: '_execute_action', description: 'Toggle Arctic Sidebar', shortcut: '' }
    ]);

    render(<SettingsApp />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Keyboard Shortcuts' })
    ).toBeInTheDocument();

    // Live Chrome shortcut badge
    const badge = await screen.findByTestId('sidebar-shortcut-badge');
    expect(badge).toHaveTextContent('Not set');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Set Shortcut/i }));
    });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });

    // Updates on focus when Chrome command changes
    mockChrome.__setCommands([
      { name: '_execute_action', description: 'Toggle Arctic Sidebar', shortcut: '⌘⇧E' }
    ]);
    await act(async () => {
      fireEvent.focus(window);
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(screen.getByTestId('sidebar-shortcut-badge')).toHaveTextContent('⌘⇧E');
    expect(screen.getByRole('button', { name: /Change Shortcut/i })).toBeInTheDocument();

    // Renders Sidebar, Command Bar, and Page Focus shortcut groups
    expect(screen.getByText('Tabs & Navigation')).toBeInTheDocument();
    expect(screen.getByText('Quick Access, Spaces & Panels')).toBeInTheDocument();
    expect(screen.getByText('Arctic Command Bar (New Tab)')).toBeInTheDocument();
    expect(screen.getByText('Open Hybrid URL Editor')).toBeInTheDocument();
    expect(screen.getByText('Toggle Scratchpad drawer')).toBeInTheDocument();

    // Switching platform legend updates displayed modifier keys
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Windows / Linux' }));
    });
    expect(screen.getAllByText('Ctrl').length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'macOS' }));
    });
    expect(screen.getAllByText('⌘').length).toBeGreaterThan(0);
  });

  it('filters settings and shortcuts across all categories via the search input', async () => {
    render(<SettingsApp />);

    const searchInput = screen.getByLabelText('Search settings and shortcuts');

    // Search for a shortcut from another section while on Appearance
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'Scratchpad' } });
    });
    expect(screen.getByText('Toggle Scratchpad drawer')).toBeInTheDocument();
    expect(screen.queryByText('Theme Mode')).not.toBeInTheDocument();

    // Search for a setting from Tabs & Memory
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'hibernate' } });
    });
    expect(screen.getByText('Sleep Background Tabs Now')).toBeInTheDocument();

    // Search with no matches displays empty state with Clear search button
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'zzznonexistentzzz' } });
    });
    expect(screen.getByText('No matching settings or shortcuts')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset search' }));
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Appearance' })).toBeInTheDocument();
  });

  it('skips background shortcut polling on non-shortcut sections and when document is hidden, and polls only while viewing Shortcuts', async () => {
    vi.useFakeTimers();
    try {
      const getAllSpy = vi.spyOn(chrome.commands, 'getAll');
      render(<SettingsApp />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      getAllSpy.mockClear();

      // Visible on Appearance (default) -> 0 background polling calls
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3500);
      });
      expect(getAllSpy).not.toHaveBeenCalled();

      // Switch to Keyboard Shortcuts -> polls while visible
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Keyboard Shortcuts' }));
      });
      getAllSpy.mockClear();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(getAllSpy).toHaveBeenCalledTimes(1);

      // Pauses polling when hidden
      getAllSpy.mockClear();
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden'
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3500);
      });
      expect(getAllSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible'
      });
      vi.useRealTimers();
    }
  });

  it('preserves audible background tabs during Hibernate Tabs, handles "/" shortcut from checkboxes, and survives slow loadSettings / rejected sendMessage / throwing matchMedia', async () => {
    resetThemeBootstrapForTests();
    let resolveInitialStorageGet: ((val: Record<string, unknown>) => void) | null = null;
    const origGet = chrome.storage.local.get;
    const origSendMessage = chrome.runtime.sendMessage;
    const origMatchMedia = window.matchMedia;

    try {
      mockChrome.__setHostPermissionsGranted(true);
      // 1. Slow initial storage read must NOT overwrite a faster user theme click (M2)
      chrome.storage.local.get = vi.fn((keys?: unknown) => {
        if (Array.isArray(keys) && keys.includes('theme') && !resolveInitialStorageGet) {
          return new Promise((resolve) => {
            resolveInitialStorageGet = resolve as (val: Record<string, unknown>) => void;
          });
        }
        return (origGet as (k?: unknown) => Promise<unknown>)(keys);
      }) as unknown as typeof chrome.storage.local.get;

      // Rejected MV3 runtime.sendMessage Promise must not cause unhandled rejections
      chrome.runtime.sendMessage = vi.fn(() =>
        Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'))
      ) as unknown as typeof chrome.runtime.sendMessage;

      window.matchMedia = vi.fn(() => {
        throw new Error('matchMedia unavailable');
      });

      mockChrome.__setTabs([
        {
          id: 1,
          windowId: 10,
          active: true,
          discarded: false,
          url: 'chrome-extension://mock-extension-id/settings.html'
        } as chrome.tabs.Tab,
        {
          id: 2,
          windowId: 10,
          active: false,
          discarded: false,
          audible: true,
          url: 'https://music.youtube.com/watch?v=1'
        } as chrome.tabs.Tab,
        {
          id: 3,
          windowId: 10,
          active: false,
          discarded: false,
          audible: false,
          url: 'https://docs.example.com'
        } as chrome.tabs.Tab
      ]);

      render(<SettingsApp />);

      // User clicks Dark (and System to exercise throwing matchMedia) before initial storage.get resolves
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'System' }));
        fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
      });

      // Now slow initial storage read resolves with stale 'light'
      await act(async () => {
        resolveInitialStorageGet?.({
          theme: 'light',
          colorTheme: 'glacier-blue',
          highlightPillEnabled: true
        });
      });

      // User's 'dark' click is preserved while untouched colorTheme hydrated to 'glacier-blue'
      expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
      expect(readThemeBootstrap()).toEqual({
        theme: 'dark',
        colorTheme: 'glacier-blue'
      });

      // 2. Rejected sendMessage Promise when toggling Highlight Pill off/on is swallowed cleanly
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Browsing & Overlays' }));
      });
      const translateCheckbox = await screen.findByRole('checkbox', { name: /Translate/i });

      // Pressing "/" while focused on a checkbox jumps focus to search input (L1)
      translateCheckbox.focus();
      fireEvent.keyDown(translateCheckbox, { key: '/' });
      expect(document.activeElement).toBe(screen.getByLabelText('Search settings and shortcuts'));

      const pillSwitch = screen.getByRole('switch', {
        name: 'On-Page Highlight Pill (Share & Save Quotes)'
      });
      await act(async () => {
        fireEvent.click(pillSwitch);
      });
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        type: 'SYNC_HIGHLIGHT_PILL',
        injectIntoOpenTabs: false
      });

      // 3. Hibernate Tabs skips audible tab #2 and only discards silent tab #3 (M5)
      vi.mocked(chrome.tabs.discard).mockClear();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Tabs & Memory' }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Hibernate Tabs' }));
      });

      expect(chrome.tabs.discard).toHaveBeenCalledTimes(1);
      expect(chrome.tabs.discard).toHaveBeenCalledWith(3);
      expect(
        await screen.findByText(/Hibernated 1 background tab.*1 playing audio kept awake/i)
      ).toBeInTheDocument();

      // 4. Client Hints platform detection (L1)
      expect(
        detectIsMacPlatform({
          platform: '',
          userAgent: 'Mozilla/5.0',
          userAgentData: { platform: 'macOS' }
        })
      ).toBe(true);
    } finally {
      chrome.storage.local.get = origGet;
      chrome.runtime.sendMessage = origSendMessage;
      window.matchMedia = origMatchMedia;
    }
  });

  it("renders What's New timeline, clears unread nav dot on visit, and supports version-pill, About, and release action links", async () => {
    mockChrome.__setLocalStorage({
      lastSeenWhatsNewVersion: '2.8.1',
      whatsNewUnreadVersion: '2.9.0'
    });

    render(<SettingsApp />);

    // Unread indicator dot appears next to What's New in left navigation while on Appearance
    expect(await screen.findByTestId('settings-nav-whats-new-dot')).toBeInTheDocument();

    // Clicking the header version pill jumps to #whats-new and clears the unread state
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /v2\.9\.0 — View What's New/i }));
    });

    expect(screen.getByRole('heading', { level: 1, name: "What's New" })).toBeInTheDocument();
    expect(screen.getByText('Latest Release')).toBeInTheDocument();
    expect(screen.getByText("What's New Timeline & Update Indicator")).toBeInTheDocument();
    expect(screen.queryByTestId('settings-nav-whats-new-dot')).not.toBeInTheDocument();
    expect(mockChrome.__getLocalStorage().whatsNewUnreadVersion).toBeNull();
    expect(mockChrome.__getLocalStorage().lastSeenWhatsNewVersion).toBe('2.9.0');

    // Action link inside a release card navigates to the target Settings section
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /View Shortcuts/i }));
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Keyboard Shortcuts' })
    ).toBeInTheDocument();

    // About & Support also links back to What's New
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'About & Support' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: "View What's New" }));
    });
    expect(screen.getByRole('heading', { level: 1, name: "What's New" })).toBeInTheDocument();

    // Searching "release notes" finds What's New cards
    const searchInput = screen.getByLabelText('Search settings and shortcuts');
    await act(async () => {
      fireEvent.change(searchInput, { target: { value: 'release notes' } });
    });
    expect(screen.getByText('Multi-Window Sync & Stability Polish')).toBeInTheDocument();
  });
});

describe('openArcticSettingsPage helper', () => {
  it('calls chrome.runtime.openOptionsPage when no section is specified', async () => {
    await openArcticSettingsPage();
    expect(chrome.runtime.openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it('focuses an already-open settings tab and updates its hash when deep-linking to a section', async () => {
    mockChrome.__setTabs([
      {
        id: 42,
        windowId: 10,
        active: false,
        url: 'chrome-extension://mock-extension-id/settings.html#appearance'
      } as chrome.tabs.Tab
    ]);

    vi.mocked(chrome.tabs.create).mockClear();
    vi.mocked(chrome.tabs.update).mockClear();

    await openArcticSettingsPage('shortcuts');

    expect(chrome.tabs.update).toHaveBeenCalledWith(42, {
      active: true,
      url: 'chrome-extension://mock-extension-id/settings.html#shortcuts'
    });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('prefers current-window pendingUrl settings tab and falls back to tabs.create if tabs.update fails on a closed tab (H3)', async () => {
    const origQuery = chrome.tabs.query;
    const origUpdate = chrome.tabs.update;
    try {
      const otherWindowTab = {
        id: 11,
        windowId: 1,
        active: false,
        url: 'chrome-extension://mock-extension-id/settings.html#about'
      } as chrome.tabs.Tab;
      const currentWindowLoadingTab = {
        id: 22,
        windowId: 2,
        active: false,
        url: '',
        pendingUrl: 'chrome-extension://mock-extension-id/settings.html#appearance'
      } as chrome.tabs.Tab;

      mockChrome.__setTabs([otherWindowTab, currentWindowLoadingTab]);
      chrome.tabs.query = vi.fn(async (queryInfo: chrome.tabs.QueryInfo) => {
        if (queryInfo?.currentWindow) return [currentWindowLoadingTab];
        return [otherWindowTab, currentWindowLoadingTab];
      }) as unknown as typeof chrome.tabs.query;

      vi.mocked(chrome.tabs.update).mockClear();
      vi.mocked(chrome.tabs.create).mockClear();

      await openArcticSettingsPage('shortcuts');
      expect(chrome.tabs.update).toHaveBeenCalledWith(22, {
        active: true,
        url: 'chrome-extension://mock-extension-id/settings.html#shortcuts'
      });
      expect(chrome.tabs.create).not.toHaveBeenCalled();

      // Simulate tab closing mid-race causing tabs.update to reject -> must fall back to tabs.create
      chrome.tabs.update = vi.fn(() =>
        Promise.reject(new Error('No tab with id: 22.'))
      ) as unknown as typeof chrome.tabs.update;

      await openArcticSettingsPage('folders');
      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: 'chrome-extension://mock-extension-id/settings.html#folders'
      });
    } finally {
      chrome.tabs.query = origQuery;
      chrome.tabs.update = origUpdate;
    }
  });
});
