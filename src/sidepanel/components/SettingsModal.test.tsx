import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { SettingsModal } from './SettingsModal';
import { mockChrome } from '../../test/setup';

describe('SettingsModal component', () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    theme: 'dark' as const,
    colorTheme: 'glacier-blue' as const,
    quickAccessDensity: 'relaxed' as const,
    tabsDensity: 'relaxed' as const,
    showMemorySaverBar: true,
    allFolders: [
      { id: '10', title: 'Home', path: 'Arctic Sidebar / Home' },
      { id: '11', title: 'Work', path: 'Arctic Sidebar / Work' }
    ],
    activeFolderIds: {
      quickAccessId: '1',
      workspaceId: '10',
      defaultRootId: '0'
    },
    autoArchiveInterval: '24h' as const,
    onToggleTheme: vi.fn(),
    onSelectColorTheme: vi.fn(),
    onToggleQuickAccessDensity: vi.fn(),
    onToggleTabsDensity: vi.fn(),
    onToggleMemorySaverBar: vi.fn(),
    onSelectQuickAccessFolder: vi.fn(),
    onSelectWorkspaceFolder: vi.fn(),
    onResetFolders: vi.fn(),
    onSetAutoArchiveInterval: vi.fn(),
    onDiscardAllBackgroundTabs: vi.fn()
  };

  it('renders nothing when isOpen is false', () => {
    const { container } = render(<SettingsModal {...defaultProps} isOpen={false} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders settings sections when isOpen is true', () => {
    const { container } = render(<SettingsModal {...defaultProps} />);
    expect(screen.getByText('Settings & Appearance')).toBeInTheDocument();
    expect(screen.getByText('Theme & Appearance')).toBeInTheDocument();
    expect(screen.getByText('Quick Access Density')).toBeInTheDocument();
    expect(screen.getByText('Tabs Density')).toBeInTheDocument();
    expect(screen.getByText('Memory Saver Status Bar')).toBeInTheDocument();
    expect(screen.getByText('Folder Mapping')).toBeInTheDocument();
    expect(container.querySelector('.max-h-\\[60vh\\]')).not.toBeNull();
  });

  it('allows toggling dark and light mode', () => {
    render(<SettingsModal {...defaultProps} />);
    const lightBtn = screen.getByRole('button', { name: /Light/i });
    fireEvent.click(lightBtn);
    expect(defaultProps.onToggleTheme).toHaveBeenCalled();
  });

  it('allows selecting System and Soft theme modes', () => {
    const onSelectThemeMode = vi.fn();
    render(<SettingsModal {...defaultProps} onSelectThemeMode={onSelectThemeMode} />);
    const softBtn = screen.getByRole('button', { name: /Soft/i });
    fireEvent.click(softBtn);
    expect(onSelectThemeMode).toHaveBeenCalledWith('soft');

    const systemBtn = screen.getByRole('button', { name: /System/i });
    fireEvent.click(systemBtn);
    expect(onSelectThemeMode).toHaveBeenCalledWith('system');
  });

  it('allows selecting Comfort Mid-Tone palettes and Classic palettes', () => {
    render(<SettingsModal {...defaultProps} />);
    expect(screen.getByText('Comfort Mid-Tones')).toBeInTheDocument();
    expect(screen.getByText('Classic Palettes')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Nordic Dusk'));
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('nordic-dusk');

    fireEvent.click(screen.getByText('Everforest Mist'));
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('everforest-mist');

    fireEvent.click(screen.getByText('Velvet Frappé'));
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('velvet-frappe');

    fireEvent.click(screen.getByText('Warm Oatmeal'));
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('warm-oatmeal');

    const midnightBtn = screen.getByText('Midnight Amethyst');
    fireEvent.click(midnightBtn);
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('midnight-amethyst');

    const aquaLagoonBtn = screen.getByText('Aqua Lagoon');
    fireEvent.click(aquaLagoonBtn);
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('aqua-lagoon');

    const crystalAquaBtn = screen.getByText('Crystal Aqua');
    fireEvent.click(crystalAquaBtn);
    expect(defaultProps.onSelectColorTheme).toHaveBeenCalledWith('crystal-aqua');
  });

  it('allows switching between relaxed and compact density modes separately', () => {
    render(<SettingsModal {...defaultProps} />);
    const compactButtons = screen.getAllByRole('button', { name: 'Compact' });
    expect(compactButtons.length).toBe(2);

    // Toggle Quick Access density
    fireEvent.click(compactButtons[0]);
    expect(defaultProps.onToggleQuickAccessDensity).toHaveBeenCalledWith('compact');

    // Toggle Tabs & Bookmarks density
    fireEvent.click(compactButtons[1]);
    expect(defaultProps.onToggleTabsDensity).toHaveBeenCalledWith('compact');
  });

  it('allows toggling the memory saver status bar', () => {
    render(<SettingsModal {...defaultProps} />);
    const switchBtn = screen.getByRole('switch');
    fireEvent.click(switchBtn);
    expect(defaultProps.onToggleMemorySaverBar).toHaveBeenCalledWith(false);
  });

  it('triggers onDiscardAllBackgroundTabs and displays confirmation feedback', async () => {
    const onDiscard = vi.fn().mockResolvedValue(3);
    render(<SettingsModal {...defaultProps} onDiscardAllBackgroundTabs={onDiscard} />);
    const hibernateBtn = screen.getByRole('button', { name: 'Hibernate Tabs' });
    fireEvent.click(hibernateBtn);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Hibernated 3 background tabs/i)).toBeInTheDocument();
  });

  it('renders Sidebar Position section and clicking Open Settings opens Chrome Appearance', () => {
    render(<SettingsModal {...defaultProps} />);
    expect(screen.getByText('Sidebar Position (Left / Right)')).toBeInTheDocument();
    expect(screen.getByText(/Chrome places side panels on the right by default/i)).toBeInTheDocument();

    const openSettingsBtn = screen.getByRole('button', { name: /Open Settings/i });
    fireEvent.click(openSettingsBtn);

    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://settings/appearance' });
  });

  it('renders Edge Trigger When Hidden switch when onToggleEdgeTrigger is provided and toggles value', () => {
    const onToggleEdgeTrigger = vi.fn();
    render(
      <SettingsModal
        {...defaultProps}
        edgeTriggerEnabled={false}
        onToggleEdgeTrigger={onToggleEdgeTrigger}
      />
    );

    const edgeSwitch = screen.getByRole('switch', { name: 'Edge Trigger When Hidden' });
    expect(edgeSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(edgeSwitch);
    expect(onToggleEdgeTrigger).toHaveBeenCalledWith(true);
  });

  it('renders Edge Stripe Behavior selector when edgeTriggerEnabled is true and calls onChangeEdgeTriggerMode', () => {
    const onToggleEdgeTrigger = vi.fn();
    const onChangeEdgeTriggerMode = vi.fn();
    render(
      <SettingsModal
        {...defaultProps}
        edgeTriggerEnabled={true}
        edgeTriggerMode="push"
        onToggleEdgeTrigger={onToggleEdgeTrigger}
        onChangeEdgeTriggerMode={onChangeEdgeTriggerMode}
      />
    );

    expect(screen.getByText('Edge Stripe Behavior')).toBeInTheDocument();

    const hoverBtn = screen.getByRole('button', { name: 'Auto-Hide on Hover' });
    fireEvent.click(hoverBtn);
    expect(onChangeEdgeTriggerMode).toHaveBeenCalledWith('hover');

    const pushBtn = screen.getByRole('button', { name: 'Push Page (No overlap)' });
    fireEvent.click(pushBtn);
    expect(onChangeEdgeTriggerMode).toHaveBeenCalledWith('push');
  });

  it('displays live Sidebar Toggle Shortcut from chrome.commands, opens chrome://extensions/shortcuts, and updates on focus', async () => {
    mockChrome.__setCommands([
      { name: '_execute_action', description: 'Toggle Arctic Sidebar', shortcut: '' }
    ]);

    render(<SettingsModal {...defaultProps} />);

    // Initially unset -> shows 'Not set' badge and 'Set Shortcut' button
    const badge = await screen.findByTestId('sidebar-shortcut-badge');
    expect(badge).toHaveTextContent('Not set');

    const setShortcutBtn = screen.getByRole('button', { name: /Set Shortcut/i });
    await act(async () => {
      fireEvent.click(setShortcutBtn);
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });

    // User sets custom shortcut in Chrome Shortcuts page and focuses back -> badge updates live
    mockChrome.__setCommands([
      { name: '_execute_action', description: 'Toggle Arctic Sidebar', shortcut: '⌘⇧E' }
    ]);
    await act(async () => {
      fireEvent.focus(window);
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(screen.getByTestId('sidebar-shortcut-badge')).toHaveTextContent('⌘⇧E');
    expect(screen.getByRole('button', { name: /Change Shortcut/i })).toBeInTheDocument();

    // If chrome://extensions/shortcuts tab is already open in window, focuses it instead of opening a duplicate
    mockChrome.__setTabs([
      { id: 77, windowId: 10, url: 'chrome://extensions/shortcuts', active: false } as chrome.tabs.Tab
    ]);
    vi.mocked(chrome.tabs.create).mockClear();
    vi.mocked(chrome.tabs.update).mockClear();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Change Shortcut/i }));
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(chrome.tabs.update).toHaveBeenCalledWith(77, { active: true });
  });

  it('renders Page Focus & Media Keys on Tab Switch switch when onToggleTabPageFocus is provided and toggles value', () => {
    const onToggleTabPageFocus = vi.fn();
    render(
      <SettingsModal
        {...defaultProps}
        tabPageFocusEnabled={false}
        onToggleTabPageFocus={onToggleTabPageFocus}
      />
    );

    const pageFocusSwitch = screen.getByRole('switch', {
      name: 'Page Focus & Media Keys on Tab Switch'
    });
    expect(pageFocusSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(pageFocusSwitch);
    expect(onToggleTabPageFocus).toHaveBeenCalledWith(true);
  });

  it('renders On-Page Highlight Pill switch when onToggleHighlightPill is provided and toggles value', () => {
    const onToggleHighlightPill = vi.fn();
    const onChangeHighlightPillActions = vi.fn();
    render(
      <SettingsModal
        {...defaultProps}
        highlightPillEnabled={false}
        onToggleHighlightPill={onToggleHighlightPill}
        onChangeHighlightPillActions={onChangeHighlightPillActions}
      />
    );

    const pillSwitch = screen.getByRole('switch', {
      name: 'On-Page Highlight Pill (Share & Save Quotes)'
    });
    expect(pillSwitch).toHaveAttribute('aria-checked', 'false');
    // Sub-checklist stays collapsed when master feature toggle is off
    expect(screen.queryByText(/Visible Pill Buttons/i)).toBeNull();

    fireEvent.click(pillSwitch);
    expect(onToggleHighlightPill).toHaveBeenCalledWith(true);
  });

  it('allows independently configuring which buttons appear on the On-Page Highlight Pill when enabled', () => {
    const onToggleHighlightPill = vi.fn();
    const onChangeHighlightPillActions = vi.fn();
    const { rerender } = render(
      <SettingsModal
        {...defaultProps}
        highlightPillEnabled={true}
        highlightPillActions={{
          searchOrOpenLink: true,
          translate: true,
          copyText: true,
          copyLink: true,
          saveHighlight: true
        }}
        onToggleHighlightPill={onToggleHighlightPill}
        onChangeHighlightPillActions={onChangeHighlightPillActions}
      />
    );

    expect(screen.getByText('Visible Pill Buttons (5/5)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.map((cb) => cb.getAttribute('name'))).toEqual([
      'highlight-pill-copyText',
      'highlight-pill-copyLink',
      'highlight-pill-searchOrOpenLink',
      'highlight-pill-saveHighlight',
      'highlight-pill-translate'
    ]);

    const translateCheckbox = screen.getByRole('checkbox', { name: /Translate/i });
    expect(translateCheckbox).toBeChecked();
    fireEvent.click(translateCheckbox);
    expect(onChangeHighlightPillActions).toHaveBeenCalledWith({
      searchOrOpenLink: true,
      translate: false,
      copyText: true,
      copyLink: true,
      saveHighlight: true
    });

    // Re-render with subset (2/5) -> shows Select all button
    onChangeHighlightPillActions.mockClear();
    rerender(
      <SettingsModal
        {...defaultProps}
        highlightPillEnabled={true}
        highlightPillActions={{
          searchOrOpenLink: false,
          translate: true,
          copyText: false,
          copyLink: false,
          saveHighlight: true
        }}
        onToggleHighlightPill={onToggleHighlightPill}
        onChangeHighlightPillActions={onChangeHighlightPillActions}
      />
    );

    expect(screen.getByText('Visible Pill Buttons (2/5)')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Search Web/i })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Save Highlight/i })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Translate/i })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(onChangeHighlightPillActions).toHaveBeenCalledWith({
      searchOrOpenLink: true,
      translate: true,
      copyText: true,
      copyLink: true,
      saveHighlight: true
    });

    // Re-render with 0/5 selected -> displays helpful empty-selection notice
    rerender(
      <SettingsModal
        {...defaultProps}
        highlightPillEnabled={true}
        highlightPillActions={{
          searchOrOpenLink: false,
          translate: false,
          copyText: false,
          copyLink: false,
          saveHighlight: false
        }}
        onToggleHighlightPill={onToggleHighlightPill}
        onChangeHighlightPillActions={onChangeHighlightPillActions}
      />
    );

    expect(screen.getByText('Visible Pill Buttons (0/5)')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/No buttons selected/i);
  });

  it('closes modal when Escape key is pressed and skips background shortcut polling when document is hidden', async () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      const getAllSpy = vi.spyOn(chrome.commands, 'getAll');

      render(<SettingsModal {...defaultProps} onClose={onClose} />);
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

      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible'
      });

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible'
      });
      vi.useRealTimers();
    }
  });
});
