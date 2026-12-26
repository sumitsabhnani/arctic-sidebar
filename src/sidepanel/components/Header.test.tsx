import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Header } from './Header';

describe('Header component', () => {
  const defaultProps = {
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
    activeTabUrl: 'https://news.ycombinator.com/news',
    isActiveTabLoading: false,
    isSearchOpen: false,
    theme: 'dark' as const,
    colorTheme: 'glacier-blue' as const,
    onSelectQuickAccessFolder: vi.fn(),
    onSelectWorkspaceFolder: vi.fn(),
    onResetFolders: vi.fn(),
    onToggleAllCollapsed: vi.fn(),
    onCreateFolder: vi.fn(),
    onCreateBookmark: vi.fn(),
    onSetAutoArchiveInterval: vi.fn(),
    onReloadActiveTab: vi.fn(),
    onStopLoadingActiveTab: vi.fn(),
    onNavigateActiveTab: vi.fn(),
    onGoBackActiveTab: vi.fn(),
    onToggleSearch: vi.fn(),
    onToggleTheme: vi.fn(),
    onSelectColorTheme: vi.fn(),
    onDiscardAllBackgroundTabs: vi.fn()
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // Mock navigator.clipboard
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined)
      }
    });
  });

  it('renders top address bar displaying clean domain and path', () => {
    render(<Header {...defaultProps} />);
    expect(screen.getByText('news.ycombinator.com/news')).toBeInTheDocument();
  });

  it('allows clicking address bar to edit URL and submitting navigation', () => {
    render(<Header {...defaultProps} />);
    const urlButton = screen.getByText('news.ycombinator.com/news');
    fireEvent.click(urlButton);

    const input = screen.getByPlaceholderText('Search Google or enter URL...');
    expect(input).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'github.com' } });
    fireEvent.submit(input.closest('form')!);

    expect(defaultProps.onNavigateActiveTab).toHaveBeenCalledWith('github.com');
  });

  it('copies current URL to clipboard on copy button click', () => {
    const { container } = render(<Header {...defaultProps} />);
    const copyBtn = container.querySelector('[data-tooltip="Copy URL"]') as HTMLElement;
    fireEvent.click(copyBtn);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://news.ycombinator.com/news');
  });

  it('triggers reload when reload button is clicked', () => {
    const { container } = render(<Header {...defaultProps} />);
    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]') as HTMLElement;
    fireEvent.click(reloadBtn);

    expect(defaultProps.onReloadActiveTab).toHaveBeenCalledTimes(1);
    expect(defaultProps.onReloadActiveTab).toHaveBeenCalledWith(false);
  });

  it('renders single clean reload button (no split dropdown arrow) and toggles reload menu with hard reload option on right-click', () => {
    const { container } = render(<Header {...defaultProps} />);
    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]') as HTMLElement;
    expect(reloadBtn).toBeInTheDocument();
    expect(screen.queryByLabelText('Reload options')).not.toBeInTheDocument();

    // Menu not visible initially
    expect(screen.queryByText('Hard Reload')).not.toBeInTheDocument();

    // Right-click reload button to open menu
    fireEvent.contextMenu(reloadBtn);
    expect(screen.getByText('Hard Reload')).toBeInTheDocument();
    expect(screen.getByText('Clear cache & reload')).toBeInTheDocument();
    expect(screen.getByText('Normal Reload')).toBeInTheDocument();

    // Click Hard Reload -> calls onReloadActiveTab(true)
    const hardReloadBtn = screen.getByText('Hard Reload').closest('button')!;
    fireEvent.click(hardReloadBtn);
    expect(defaultProps.onReloadActiveTab).toHaveBeenCalledWith(true);

    // Menu closes after selection
    expect(screen.queryByText('Hard Reload')).not.toBeInTheDocument();
  });

  it('allows normal reload from the right-click dropdown menu', () => {
    const { container } = render(<Header {...defaultProps} />);
    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]') as HTMLElement;
    fireEvent.contextMenu(reloadBtn);

    const normalReloadBtn = screen.getByText('Normal Reload').closest('button')!;
    fireEvent.click(normalReloadBtn);
    expect(defaultProps.onReloadActiveTab).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Hard Reload')).not.toBeInTheDocument();
  });

  it('opens reload dropdown on contextmenu right-click on reload button and closes on Escape', () => {
    const { container } = render(<Header {...defaultProps} />);
    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]') as HTMLElement;

    fireEvent.contextMenu(reloadBtn);
    expect(screen.getByText('Hard Reload')).toBeInTheDocument();

    // Press Escape to close
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Hard Reload')).not.toBeInTheDocument();
  });

  it('closes reload dropdown when window loses focus (e.g. clicking on webpage)', () => {
    const { container } = render(<Header {...defaultProps} />);
    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]') as HTMLElement;
    fireEvent.contextMenu(reloadBtn);
    expect(screen.getByText('Hard Reload')).toBeInTheDocument();

    // Click outside on the webpage triggers window blur
    fireEvent.blur(window);
    expect(screen.queryByText('Hard Reload')).not.toBeInTheDocument();
  });

  it('does NOT render the top + (new tab) button', () => {
    const { container } = render(<Header {...defaultProps} />);
    expect(container.querySelector('[data-tooltip*="New Tab"]')).not.toBeInTheDocument();
  });

  it('uses bottom-left and bottom-right tooltip alignments to avoid screen edge clipping', () => {
    const { container } = render(<Header {...defaultProps} />);

    // Backward button on the left edge -> must use data-tooltip-pos="bottom-left"
    const backBtn = container.querySelector('[data-tooltip="Back"]');
    expect(backBtn).toHaveAttribute('data-tooltip-pos', 'bottom-left');

    // Reload button on the right edge -> must use data-tooltip-pos="bottom-right"
    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]');
    expect(reloadBtn).toHaveAttribute('data-tooltip-pos', 'bottom-right');

    // Copy URL button on the right edge -> must use data-tooltip-pos="bottom-right"
    const copyBtn = container.querySelector('[data-tooltip="Copy URL"]');
    expect(copyBtn).toHaveAttribute('data-tooltip-pos', 'bottom-right');
  });

  it('does NOT render sub-action bar buttons (search, collapse folders, settings)', () => {
    const { container } = render(<Header {...defaultProps} />);

    expect(container.querySelector('[data-tooltip*="Search"]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-tooltip*="Collapse"]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-tooltip*="Settings"]')).not.toBeInTheDocument();
  });

  it('renders small backward button in the url bar and triggers onGoBackActiveTab', () => {
    const { container } = render(<Header {...defaultProps} />);

    const backBtn = container.querySelector('[data-tooltip="Back"]') as HTMLElement;
    expect(backBtn).toBeInTheDocument();
    fireEvent.click(backBtn);

    expect(defaultProps.onGoBackActiveTab).toHaveBeenCalledTimes(1);
  });

  it('renders top progress bar and switches reload button to stop/cancel button while isActiveTabLoading is true', () => {
    const { container, rerender } = render(<Header {...defaultProps} isActiveTabLoading={true} />);

    // Glowing progress bar rendered at top
    expect(container.querySelector('.arctic-nav-progress')).toBeInTheDocument();

    // Reloading indicator text badge is omitted for a cleaner URL bar
    expect(screen.queryByText('Reloading')).not.toBeInTheDocument();

    // Reload button is replaced by Stop loading (cancel) button with no animate-spin
    expect(container.querySelector('.animate-spin')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reload')).not.toBeInTheDocument();
    const stopBtn = screen.getByLabelText('Stop loading');
    expect(stopBtn).toBeInTheDocument();
    expect(stopBtn).toHaveAttribute('data-tooltip', 'Stop loading');
    expect(stopBtn).toHaveAttribute('data-tooltip-pos', 'bottom-right');

    // Clicking Stop loading calls onStopLoadingActiveTab instead of onReloadActiveTab
    fireEvent.click(stopBtn);
    expect(defaultProps.onStopLoadingActiveTab).toHaveBeenCalledTimes(1);
    expect(defaultProps.onReloadActiveTab).not.toHaveBeenCalled();

    // Right-clicking Stop loading does not open the reload menu
    fireEvent.contextMenu(stopBtn);
    expect(screen.queryByText('Hard Reload')).not.toBeInTheDocument();

    // Once loading finishes, reverts cleanly back to Reload button
    rerender(<Header {...defaultProps} isActiveTabLoading={false} />);
    expect(screen.queryByLabelText('Stop loading')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Reload')).toBeInTheDocument();
  });

  it('renders Hide sidebar button when onHideSidebar is provided and invokes callback on click', () => {
    const onHideSidebar = vi.fn();
    render(<Header {...defaultProps} onHideSidebar={onHideSidebar} sidebarDockSide="left" />);

    const hideBtn = screen.getByLabelText('Hide sidebar');
    expect(hideBtn).toBeInTheDocument();
    expect(hideBtn).toHaveAttribute('data-tooltip', 'Hide sidebar');

    fireEvent.click(hideBtn);
    expect(onHideSidebar).toHaveBeenCalledTimes(1);
  });

  it('upgrades Copy URL tooltip to Copied Highlight Link! when onCopyActiveTabUrl resolves copiedHighlight: true', async () => {
    const onCopyActiveTabUrl = vi.fn().mockResolvedValue({ copiedHighlight: true });
    const { container } = render(
      <Header {...defaultProps} onCopyActiveTabUrl={onCopyActiveTabUrl} />
    );

    const copyBtn = container.querySelector('[data-tooltip="Copy URL"]') as HTMLElement;
    fireEvent.click(copyBtn);

    expect(onCopyActiveTabUrl).toHaveBeenCalledWith('https://news.ycombinator.com/news');
    await new Promise((r) => setTimeout(r, 10));
    expect(copyBtn).toHaveAttribute('data-tooltip', 'Copied Highlight Link!');
  });

  it('displays local file:// URL cleanly and submits exact file:// URL on Enter', () => {
    const localFileUrl = 'file:///Users/sumit/Desktop/My%20Page.html';
    render(<Header {...defaultProps} activeTabUrl={localFileUrl} />);

    const urlButton = screen.getByText('file:///Users/sumit/Desktop/My Page.html');
    expect(urlButton).toBeInTheDocument();
    fireEvent.click(urlButton);

    const input = screen.getByPlaceholderText('Search Google or enter URL...') as HTMLInputElement;
    expect(input.value).toBe(localFileUrl);

    fireEvent.submit(input.closest('form')!);
    expect(defaultProps.onNavigateActiveTab).toHaveBeenCalledWith(localFileUrl);
  });

  it('resets copy feedback timer cleanly on rapid repeated clicks and swallows clipboard errors', async () => {
    vi.useFakeTimers();
    try {
      Object.assign(navigator, {
        clipboard: {
          writeText: vi.fn().mockRejectedValue(new Error('Document is not focused'))
        }
      });

      const { container, unmount } = render(<Header {...defaultProps} />);
      const copyBtn = container.querySelector('[data-tooltip="Copy URL"]') as HTMLElement;

      fireEvent.click(copyBtn);
      expect(copyBtn).toHaveAttribute('data-tooltip', 'Copied URL!');

      // Advance 1000ms (before 1500ms expiry) and click again
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      fireEvent.click(copyBtn);
      expect(copyBtn).toHaveAttribute('data-tooltip', 'Copied URL!');

      // At 1600ms total, the first timer would have expired if not cleared, but second click still has 900ms left
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(copyBtn).toHaveAttribute('data-tooltip', 'Copied URL!');

      // After full 1500ms from second click, resets cleanly back to Copy URL
      await act(async () => {
        await vi.advanceTimersByTimeAsync(950);
      });
      expect(copyBtn).toHaveAttribute('data-tooltip', 'Copy URL');

      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('invokes onOpenUrlEditor instead of cramped inline input when clicking the URL bar', () => {
    const onOpenUrlEditor = vi.fn();
    render(<Header {...defaultProps} onOpenUrlEditor={onOpenUrlEditor} />);

    fireEvent.click(screen.getByText('news.ycombinator.com/news'));
    expect(onOpenUrlEditor).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText('Search Google or enter URL...')).not.toBeInTheDocument();
  });

  it('duplicates active tab on Cmd/Ctrl+Click or Middle-Click on Reload, hard-reloads on Shift+Click, and opens Back in new tab on Cmd/Ctrl+Click or Middle-Click', () => {
    const onReloadActiveTab = vi.fn();
    const onDuplicateActiveTab = vi.fn();
    const onGoBackActiveTab = vi.fn();
    const onGoBackInNewTab = vi.fn();

    const { container } = render(
      <Header
        {...defaultProps}
        onReloadActiveTab={onReloadActiveTab}
        onDuplicateActiveTab={onDuplicateActiveTab}
        onGoBackActiveTab={onGoBackActiveTab}
        onGoBackInNewTab={onGoBackInNewTab}
        copyFeedbackSignal={{ nonce: 1, copiedHighlight: false }}
      />
    );

    const copyBtn = container.querySelector('[data-tooltip="Copied URL!"]') as HTMLElement;
    expect(copyBtn).toBeInTheDocument();

    const reloadBtn = container.querySelector('[data-tooltip="Reload (Cmd+R)"]') as HTMLElement;
    fireEvent.click(reloadBtn, { metaKey: true });
    expect(onDuplicateActiveTab).toHaveBeenCalledTimes(1);
    expect(onReloadActiveTab).not.toHaveBeenCalled();

    fireEvent(reloadBtn, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onDuplicateActiveTab).toHaveBeenCalledTimes(2);

    fireEvent.click(reloadBtn, { shiftKey: true });
    expect(onReloadActiveTab).toHaveBeenCalledWith(true);

    const backBtn = container.querySelector('[data-tooltip="Back"]') as HTMLElement;
    fireEvent.click(backBtn, { ctrlKey: true });
    expect(onGoBackInNewTab).toHaveBeenCalledTimes(1);
    expect(onGoBackActiveTab).not.toHaveBeenCalled();

    fireEvent(backBtn, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onGoBackInNewTab).toHaveBeenCalledTimes(2);
  });

  it('displays and copies valid external web URLs ending in /command.html or /newtab.html without misclassifying them as internal New Tab pages', () => {
    const githubCommandUrl = 'https://github.com/org/arctic-sidebar/blob/main/command.html';
    const { container } = render(<Header {...defaultProps} activeTabUrl={githubCommandUrl} />);

    expect(
      screen.getByText('github.com/org/arctic-sidebar/blob/main/command.html')
    ).toBeInTheDocument();
    expect(screen.queryByText('Search or enter URL...')).not.toBeInTheDocument();

    const copyBtn = container.querySelector('[data-tooltip="Copy URL"]') as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);
    fireEvent.click(copyBtn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(githubCommandUrl);
  });

  it('preserves non-default ports on localhost/HTTP(S) URLs and keeps non-HTTP scheme prefixes intact (M6, L1)', () => {
    const { rerender } = render(
      <Header {...defaultProps} activeTabUrl="http://localhost:3000/dashboard?tab=1" />
    );
    expect(screen.getByText('localhost:3000/dashboard?tab=1')).toBeInTheDocument();
    expect(screen.getByLabelText('Back')).toBeInTheDocument();
    expect(screen.getByLabelText('Copy URL')).toBeInTheDocument();

    // Standard port 443 on HTTPS is omitted cleanly
    rerender(<Header {...defaultProps} activeTabUrl="https://www.example.com:443/docs" />);
    expect(screen.getByText('example.com/docs')).toBeInTheDocument();

    // Non-HTTP schemes with empty URL.hostname retain their scheme prefix
    rerender(<Header {...defaultProps} activeTabUrl="blob:https://example.com/550e8400-e29b" />);
    expect(screen.getByText('blob:https://example.com/550e8400-e29b')).toBeInTheDocument();

    rerender(<Header {...defaultProps} activeTabUrl="view-source:https://example.com/index.html" />);
    expect(screen.getByText('view-source:https://example.com/index.html')).toBeInTheDocument();

    // Reload menu exposes menu/menuitem roles and clamps maxWidth for narrow Side Panels
    const reloadBtn = screen.getByLabelText('Reload');
    fireEvent.contextMenu(reloadBtn);
    const menu = screen.getByRole('menu');
    expect(menu.style.maxWidth).toBe('calc(100vw - 16px)');
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  });
});
