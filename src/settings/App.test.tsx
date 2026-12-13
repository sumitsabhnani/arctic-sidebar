import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { SettingsApp } from './App';
import { openArcticSettingsPage } from '../shared/openSettings';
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

  it('skips background shortcut polling when document is hidden', async () => {
    vi.useFakeTimers();
    try {
      const getAllSpy = vi.spyOn(chrome.commands, 'getAll');
      render(<SettingsApp />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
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
});
