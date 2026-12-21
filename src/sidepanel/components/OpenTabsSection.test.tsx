import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { OpenTabsSection } from './OpenTabsSection';

describe('OpenTabsSection component', () => {
  const mockTabs: chrome.tabs.Tab[] = [
    {
      id: 101,
      index: 0,
      windowId: 1,
      highlighted: false,
      active: true,
      pinned: false,
      incognito: false,
      url: 'https://news.ycombinator.com',
      title: 'Hacker News'
    } as chrome.tabs.Tab,
    {
      id: 102,
      index: 1,
      windowId: 1,
      highlighted: false,
      active: false,
      pinned: false,
      incognito: false,
      url: 'https://github.com/trending',
      title: 'GitHub Trending'
    } as chrome.tabs.Tab
  ];

  const defaultProps = {
    unpinnedTabs: mockTabs,
    activeTabId: 101,
    onFocusTab: vi.fn(),
    onCloseTab: vi.fn(),
    onCloseAll: vi.fn(),
    onCloseAllWindowTabs: vi.fn(),
    onPinToQuickAccess: vi.fn(),
    onPinToWorkspace: vi.fn(),
    onDuplicateTab: vi.fn(),
    onReloadTab: vi.fn(),
    onNewTab: vi.fn(),
    onToggleMuteTab: vi.fn(),
    onOpenContextMenu: vi.fn()
  };

  it('renders open tabs section cleanly without the Today\'s Tabs label and shows tab rows', () => {
    render(<OpenTabsSection {...defaultProps} />);
    expect(screen.queryByText(/Today's Tabs/i)).not.toBeInTheDocument();
    expect(screen.queryByText('(2 ACTIVE)')).not.toBeInTheDocument();
    expect(screen.getByText('Hacker News')).toBeInTheDocument();
    expect(screen.getByText('GitHub Trending')).toBeInTheDocument();
  });

  it('renders Clear button and chevron dropdown menu with Clear all tabs option', () => {
    render(<OpenTabsSection {...defaultProps} />);

    // Clear unpinned tabs button exists and calls onCloseAll
    const clearBtn = screen.getByTitle('Close unpinned tabs');
    expect(clearBtn).toBeInTheDocument();
    expect(clearBtn).not.toHaveTextContent('Clear');
    fireEvent.click(clearBtn);
    expect(defaultProps.onCloseAll).toHaveBeenCalledTimes(1);

    // Clear All button is NOT directly visible on the header (preventing accidental clicks)
    expect(screen.queryByTitle('Close all tabs in current window')).not.toBeInTheDocument();

    // Open dropdown menu via chevron
    const clearOptionsBtn = screen.getByTitle('Clear options');
    expect(clearOptionsBtn).toBeInTheDocument();
    fireEvent.click(clearOptionsBtn);

    // Now Clear all tabs option is revealed in dropdown
    const clearAllOption = screen.getByTitle('Close all tabs in current window');
    expect(clearAllOption).toBeInTheDocument();
    expect(clearAllOption).toHaveTextContent('Clear all tabs');

    // Click Clear all option
    fireEvent.click(clearAllOption);
    expect(defaultProps.onCloseAllWindowTabs).toHaveBeenCalledTimes(1);

    // Dropdown closes after selection
    expect(screen.queryByTitle('Close all tabs in current window')).not.toBeInTheDocument();
  });

  it('closes clear dropdown when Escape key is pressed or outside is clicked', () => {
    render(<OpenTabsSection {...defaultProps} />);

    const clearOptionsBtn = screen.getByTitle('Clear options');
    fireEvent.click(clearOptionsBtn);
    expect(screen.getByText('Clear all tabs')).toBeInTheDocument();

    // Press Escape
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Clear all tabs')).not.toBeInTheDocument();
  });

  it('closes clear dropdown when moving to main browser window (mouseleave or window blur)', () => {
    vi.useFakeTimers();
    render(<OpenTabsSection {...defaultProps} />);

    const clearOptionsBtn = screen.getByTitle('Clear options');
    fireEvent.click(clearOptionsBtn);
    expect(screen.getByText('Clear all tabs')).toBeInTheDocument();

    // Cursor leaves sidepanel document to main browser window
    fireEvent.mouseLeave(document.documentElement);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.queryByText('Clear all tabs')).not.toBeInTheDocument();

    // Reopen and test window blur (e.g. clicking into main window)
    fireEvent.click(clearOptionsBtn);
    expect(screen.getByText('Clear all tabs')).toBeInTheDocument();

    fireEvent.blur(window);
    expect(screen.queryByText('Clear all tabs')).not.toBeInTheDocument();

    vi.useRealTimers();
  });

  it('renders + button for New tab and triggers onNewTab on click', () => {
    render(<OpenTabsSection {...defaultProps} />);

    const newTabBtn = screen.getByRole('button', { name: /new tab/i });
    expect(newTabBtn).toBeInTheDocument();
    fireEvent.click(newTabBtn);
    expect(defaultProps.onNewTab).toHaveBeenCalledTimes(1);
  });

  it('renders Copy link button on open tab rows on hover and copies URL to clipboard', () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined)
      }
    });
    const { container } = render(<OpenTabsSection {...defaultProps} />);

    const copyButtons = container.querySelectorAll('button[data-tooltip="Copy link"]');
    expect(copyButtons.length).toBe(2);
    copyButtons.forEach((btn) => {
      expect(btn.className).toContain('hidden');
      expect(btn.className).toContain('group-hover:flex');
    });

    fireEvent.click(copyButtons[0]);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://news.ycombinator.com');
  });

  it('renders tab row hover buttons in consistent order: Pin -> Copy link -> Reload tab -> Close', () => {
    const onOpenReminderPopover = vi.fn();
    render(
      <OpenTabsSection
        {...defaultProps}
        onOpenReminderPopover={onOpenReminderPopover}
      />
    );

    // Get the first tab row's action cluster
    const firstTabRow = screen.getByText('Hacker News').closest('[role="button"]')!;
    const actionButtons = Array.from(
      firstTabRow.querySelectorAll(
        'button[data-tooltip="Pin to Active Space"], button[data-tooltip="Copy link"], button[data-tooltip="Reload tab"], button[data-tooltip="Close tab (Cmd+W)"]'
      )
    );

    expect(actionButtons.length).toBe(4);
    expect(actionButtons[0]).toHaveAttribute('data-tooltip', 'Pin to Active Space');
    expect(actionButtons[1]).toHaveAttribute('data-tooltip', 'Copy link');
    expect(actionButtons[2]).toHaveAttribute('data-tooltip', 'Reload tab');
    expect(actionButtons[3]).toHaveAttribute('data-tooltip', 'Close tab (Cmd+W)');
  });

  it('activates a tab when clicked', () => {
    render(<OpenTabsSection {...defaultProps} />);
    const secondTab = screen.getByText('GitHub Trending');
    fireEvent.click(secondTab);
    expect(defaultProps.onFocusTab).toHaveBeenCalledWith(102);
  });

  it('keeps Pin to Active Space button hidden on unhovered tabs (including active tab) to avoid layout shift', () => {
    const { container } = render(<OpenTabsSection {...defaultProps} />);
    const pinButtons = container.querySelectorAll('button[data-tooltip="Pin to Active Space"]');
    expect(pinButtons.length).toBe(2);
    pinButtons.forEach((btn) => {
      expect(btn.className).toContain('hidden');
      expect(btn.className).toContain('group-hover:flex');
    });
  });

  it('does not apply cursor-text or select-text to tab title so mouse pointer remains consistent', () => {
    render(<OpenTabsSection {...defaultProps} />);
    const titleElement = screen.getByText('Hacker News');
    expect(titleElement.className).not.toContain('cursor-text');
    expect(titleElement.className).not.toContain('select-text');
    expect(titleElement.className).toContain('select-none');
  });

  it('cancels previous tab edit when double-clicking another tab without changes', () => {
    const onRenameTab = vi.fn();
    render(<OpenTabsSection {...defaultProps} onRenameTab={onRenameTab} />);

    // Double click first tab
    const firstTab = screen.getByText('Hacker News');
    fireEvent.doubleClick(firstTab);

    // Input for first tab should appear
    const inputsAfterFirst = screen.getAllByRole('textbox');
    expect(inputsAfterFirst.length).toBe(1);
    expect(inputsAfterFirst[0]).toHaveValue('Hacker News');

    // Double click second tab without changing anything
    const secondTab = screen.getByText('GitHub Trending');
    fireEvent.doubleClick(secondTab);

    // Only one input should be present (the second tab's input)
    const inputsAfterSecond = screen.getAllByRole('textbox');
    expect(inputsAfterSecond.length).toBe(1);
    expect(inputsAfterSecond[0]).toHaveValue('GitHub Trending');
    expect(onRenameTab).not.toHaveBeenCalled();
  });

  it('saves previous tab edit when double-clicking another tab after title changes', () => {
    const onRenameTab = vi.fn();
    render(<OpenTabsSection {...defaultProps} onRenameTab={onRenameTab} />);

    // Double click first tab
    const firstTab = screen.getByText('Hacker News');
    fireEvent.doubleClick(firstTab);

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'HN Frontpage' } });

    // Double click second tab
    const secondTab = screen.getByText('GitHub Trending');
    fireEvent.doubleClick(secondTab);

    // Previous tab should have saved the change
    expect(onRenameTab).toHaveBeenCalledWith(101, 'HN Frontpage');

    // Second tab should now be in editing state
    const inputsAfterSecond = screen.getAllByRole('textbox');
    expect(inputsAfterSecond.length).toBe(1);
    expect(inputsAfterSecond[0]).toHaveValue('GitHub Trending');
  });

  it('renders spinning loader icon when tab status is loading', () => {
    const loadingTabs: chrome.tabs.Tab[] = [
      {
        id: 301,
        index: 0,
        windowId: 1,
        highlighted: false,
        active: true,
        pinned: false,
        incognito: false,
        url: 'https://loading-site.com',
        title: 'Loading Site',
        status: 'loading'
      } as chrome.tabs.Tab
    ];

    const { container } = render(
      <OpenTabsSection {...defaultProps} unpinnedTabs={loadingTabs} activeTabId={301} />
    );

    const spinSvg = container.querySelector('svg.lucide-rotate-cw.animate-spin');
    expect(spinSvg).toBeInTheDocument();
  });

  it('provides Move to Space in context menu excluding the active space when multiple spaces exist', () => {
    const onMoveTabToSpace = vi.fn();
    const mockSpaces = [
      { id: 'home', name: 'Home', folderId: 'f-home', colorTheme: 'glacier-blue' },
      { id: 'work', name: 'Work', folderId: 'f-work', colorTheme: 'emerald' }
    ];

    render(
      <OpenTabsSection
        {...defaultProps}
        activeSpaceId="home"
        spaces={mockSpaces}
        onMoveTabToSpace={onMoveTabToSpace}
      />
    );

    const firstTab = screen.getByText('Hacker News').closest('[role="button"]')!;
    fireEvent.contextMenu(firstTab);

    expect(defaultProps.onOpenContextMenu).toHaveBeenCalled();
    const menuItems = defaultProps.onOpenContextMenu.mock.calls[0][1];
    const pinQuickAccessItem = menuItems.find(
      (item: { label: string }) => item.label === 'Pin to Quick Access'
    );
    expect(pinQuickAccessItem).toBeDefined();
    const moveWorkItem = pinQuickAccessItem.submenu?.find(
      (item: { label: string }) => item.label === 'Move to Work'
    );
    expect(moveWorkItem).toBeDefined();

    // Trigger submenu move to Work space
    moveWorkItem.action();
    expect(onMoveTabToSpace).toHaveBeenCalledWith(101, 'work');
  });

  it('automatically scrolls down so the latest tab is in view when a new tab is opened', () => {
    const scrollIntoViewMock = vi.fn();
    const scrollToMock = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const { rerender } = render(
        <div
          data-testid="scroll-container"
          className="overflow-y-auto"
          style={{ height: '200px' }}
        >
          <OpenTabsSection {...defaultProps} unpinnedTabs={mockTabs} activeTabId={101} />
        </div>
      );

      const scrollContainer = screen.getByTestId('scroll-container');
      Object.defineProperty(scrollContainer, 'scrollHeight', {
        value: 850,
        configurable: true
      });
      scrollContainer.scrollTop = 0;
      scrollContainer.scrollTo = scrollToMock;

      // Initial render does not trigger scroll
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      // Simulate opening a new tab (tab 103)
      const newTab: chrome.tabs.Tab = {
        id: 103,
        index: 2,
        windowId: 1,
        highlighted: true,
        active: true,
        pinned: false,
        incognito: false,
        url: 'https://react.dev',
        title: 'React Documentation'
      } as chrome.tabs.Tab;

      rerender(
        <div
          data-testid="scroll-container"
          className="overflow-y-auto"
          style={{ height: '200px' }}
        >
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={[...mockTabs, newTab]}
            activeTabId={103}
          />
        </div>
      );

      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'nearest'
      });
      expect(scrollToMock).toHaveBeenCalledWith({
        top: 850,
        behavior: 'smooth'
      });
      expect(scrollContainer.scrollTop).toBe(850);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('shows Clear button and Clear options when unpinnedTabs is empty but hasOpenActiveSpaceTabs is true', () => {
    const onCloseAll = vi.fn();
    const onCloseAllWindowTabs = vi.fn();

    render(
      <OpenTabsSection
        {...defaultProps}
        unpinnedTabs={[]}
        hasOpenActiveSpaceTabs={true}
        onCloseAll={onCloseAll}
        onCloseAllWindowTabs={onCloseAllWindowTabs}
      />
    );

    expect(screen.getByText('No unpinned tabs open.')).toBeInTheDocument();

    const clearBtn = screen.getByTitle('Close unpinned tabs');
    const clearOptionsBtn = screen.getByTitle('Clear options');
    expect(clearBtn).toBeInTheDocument();
    expect(clearOptionsBtn).toBeInTheDocument();

    // Clicking the clear button when unpinnedTabs is empty opens the Clear options menu
    fireEvent.click(clearBtn);
    const clearAllOption = screen.getByTitle('Close all tabs in current window');
    expect(clearAllOption).toBeInTheDocument();

    fireEvent.click(clearAllOption);
    expect(onCloseAllWindowTabs).toHaveBeenCalledTimes(1);
  });

  it('hides Clear button when both unpinnedTabs is empty and hasOpenActiveSpaceTabs is false', () => {
    render(
      <OpenTabsSection
        {...defaultProps}
        unpinnedTabs={[]}
        hasOpenActiveSpaceTabs={false}
      />
    );

    expect(screen.queryByTitle('Close unpinned tabs')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Clear options')).not.toBeInTheDocument();
  });

  it('smoothly scrolls an already-open Today Tab into view when activeTabId switches to an off-screen tab (e.g. from Command Bar)', () => {
    const scrollToMock = vi.fn();
    const tabsList: chrome.tabs.Tab[] = [
      ...mockTabs,
      {
        id: 142,
        index: 9,
        windowId: 1,
        highlighted: false,
        active: false,
        pinned: false,
        incognito: false,
        url: 'https://www.amazon.de/b/ref=dp_bc_1?ie=UTF8&node=3167641',
        title: 'Amazon.de: Home & Kitchen'
      } as chrome.tabs.Tab
    ];

    const { rerender } = render(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '300px' }}
      >
        <OpenTabsSection {...defaultProps} unpinnedTabs={tabsList} activeTabId={101} />
      </div>
    );

    const scrollContainer = screen.getByTestId('scroll-container');
    Object.defineProperty(scrollContainer, 'scrollHeight', {
      value: 900,
      configurable: true
    });
    Object.defineProperty(scrollContainer, 'clientHeight', {
      value: 300,
      configurable: true
    });
    scrollContainer.scrollTop = 0;
    scrollContainer.scrollTo = scrollToMock;
    scrollContainer.getBoundingClientRect = () =>
      ({
        top: 100,
        bottom: 400,
        left: 0,
        right: 280,
        width: 280,
        height: 300,
        x: 0,
        y: 100,
        toJSON: () => ({})
      }) as DOMRect;

    const visibleRow = scrollContainer.querySelector('[data-tab-id="102"]') as HTMLElement;
    visibleRow.getBoundingClientRect = () =>
      ({
        top: 150,
        bottom: 184,
        left: 0,
        right: 280,
        width: 280,
        height: 34,
        x: 0,
        y: 150,
        toJSON: () => ({})
      }) as DOMRect;

    const offscreenAmazonRow = scrollContainer.querySelector(
      '[data-tab-id="142"]'
    ) as HTMLElement;
    offscreenAmazonRow.getBoundingClientRect = () =>
      ({
        top: 640,
        bottom: 674,
        left: 0,
        right: 280,
        width: 280,
        height: 34,
        x: 0,
        y: 640,
        toJSON: () => ({})
      }) as DOMRect;

    // 1. Switching to an ALREADY visible tab (102) does NOT jump/scroll
    rerender(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '300px' }}
      >
        <OpenTabsSection {...defaultProps} unpinnedTabs={tabsList} activeTabId={102} />
      </div>
    );
    expect(scrollToMock).not.toHaveBeenCalled();

    // 2. Switching to off-screen Amazon.de tab (142) via Command Bar scrolls container down smoothly
    rerender(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '300px' }}
      >
        <OpenTabsSection {...defaultProps} unpinnedTabs={tabsList} activeTabId={142} />
      </div>
    );

    // deltaDown = (674 - 400) + 12 = 286
    expect(scrollToMock).toHaveBeenCalledWith({
      top: 286,
      behavior: 'smooth'
    });
  });

  it('defers scrolling until Today Tabs uncollapses when revealRequest targets a tab while collapsed', () => {
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const { rerender } = render(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={mockTabs}
            activeTabId={101}
            isCollapsed={true}
          />
        </div>
      );

      // Command Bar activates tab 102 while section is still collapsed on first tick
      rerender(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={mockTabs}
            activeTabId={102}
            isCollapsed={true}
            revealRequest={{ tabId: 102, nonce: 1 }}
          />
        </div>
      );
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      // Sidebar auto-expands Today's Tabs -> deferred scroll fires immediately
      rerender(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={mockTabs}
            activeTabId={102}
            isCollapsed={false}
            revealRequest={{ tabId: 102, nonce: 1 }}
          />
        </div>
      );
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'nearest'
      });
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('passes resolved selected Tab objects to multi-select Pin actions and renders distinct Move vs Pin labels', () => {
    const onPinMultipleTabsToWorkspace = vi.fn();
    const onPinMultipleTabsToSpace = vi.fn();
    const onMoveMultipleTabsToSpace = vi.fn();
    const mockSpaces = [
      { id: 'home', name: 'Home', folderId: 'f-home', colorTheme: 'glacier-blue' },
      { id: 'work', name: 'Work', folderId: 'f-work', colorTheme: 'emerald' }
    ];
    const tabsWithNewTab: chrome.tabs.Tab[] = [
      ...mockTabs,
      {
        id: 103,
        index: 2,
        windowId: 1,
        highlighted: false,
        active: false,
        pinned: false,
        incognito: false,
        url: 'chrome://newtab/',
        title: 'New Tab'
      } as chrome.tabs.Tab
    ];
    const onOpenContextMenu = vi.fn();

    render(
      <OpenTabsSection
        {...defaultProps}
        unpinnedTabs={tabsWithNewTab}
        spaces={mockSpaces}
        selectedTabIds={new Set([101, 102, 103])}
        onOpenContextMenu={onOpenContextMenu}
        onPinMultipleTabsToWorkspace={onPinMultipleTabsToWorkspace}
        onPinMultipleTabsToSpace={onPinMultipleTabsToSpace}
        onMoveMultipleTabsToSpace={onMoveMultipleTabsToSpace}
      />
    );

    const firstRow = screen.getByText('Hacker News').closest('[role="button"]')!;
    fireEvent.contextMenu(firstRow);

    const menuItems = onOpenContextMenu.mock.calls[0][1];
    const labels = menuItems.map((i: { label: string }) => i.label);
    expect(labels).toContain('Move 3 Tabs to Space');
    expect(labels).toContain('Pin 3 Tabs to Active Space');
    expect(labels).toContain('Pin 3 Tabs to Space');

    const pinActiveItem = menuItems.find(
      (i: { label: string }) => i.label === 'Pin 3 Tabs to Active Space'
    );
    pinActiveItem.action();
    // Excludes chrome://newtab/ and passes actual Tab objects for 101 & 102
    expect(onPinMultipleTabsToWorkspace).toHaveBeenCalledWith([mockTabs[0], mockTabs[1]]);

    const pinSpaceItem = menuItems.find(
      (i: { label: string }) => i.label === 'Pin 3 Tabs to Space'
    );
    pinSpaceItem.submenu[1].action();
    expect(onPinMultipleTabsToSpace).toHaveBeenCalledWith([mockTabs[0], mockTabs[1]], 'f-work');
  });

  it('does not yank scroll to bottom when an inactive tab enters unpinnedTabs at the top or after switching to a bound tab', () => {
    const scrollToMock = vi.fn();
    const { rerender } = render(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '200px' }}
      >
        <OpenTabsSection {...defaultProps} unpinnedTabs={mockTabs} activeTabId={101} />
      </div>
    );

    const scrollContainer = screen.getByTestId('scroll-container');
    Object.defineProperty(scrollContainer, 'scrollHeight', {
      value: 900,
      configurable: true
    });
    scrollContainer.scrollTop = 40;
    scrollContainer.scrollTo = scrollToMock;

    // 1. User switches to a bound bookmark tab (id 500, not in unpinnedTabs)
    rerender(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '200px' }}
      >
        <OpenTabsSection {...defaultProps} unpinnedTabs={mockTabs} activeTabId={500} />
      </div>
    );
    expect(scrollToMock).not.toHaveBeenCalled();

    // 2. Later, user deletes that bookmark (or another top bookmark) so tab 500 enters unpinnedTabs at index 0
    const unpinnedAtTop: chrome.tabs.Tab = {
      id: 500,
      index: 0,
      windowId: 1,
      highlighted: false,
      active: true,
      pinned: false,
      incognito: false,
      url: 'https://docs.example.com',
      title: 'Docs'
    } as chrome.tabs.Tab;
    const inactiveUnpinnedAtTop: chrome.tabs.Tab = {
      id: 600,
      index: 0,
      windowId: 1,
      highlighted: false,
      active: false,
      pinned: false,
      incognito: false,
      url: 'https://bg.example.com',
      title: 'Background Tab'
    } as chrome.tabs.Tab;

    rerender(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '200px' }}
      >
        <OpenTabsSection
          {...defaultProps}
          unpinnedTabs={[inactiveUnpinnedAtTop, ...mockTabs]}
          activeTabId={500}
        />
      </div>
    );
    // Inactive tab unpinned at top never snaps scrollTop to scrollHeight (900)
    expect(scrollContainer.scrollTop).toBe(40);
    expect(scrollToMock).not.toHaveBeenCalled();

    // Even when previously activated bound tab 500 becomes unpinned later without activeTabId changing,
    // stale pendingScrollTabIdRef was cleared and scrollTop is not yanked to 900
    rerender(
      <div
        data-testid="scroll-container"
        className="overflow-y-auto"
        style={{ height: '200px' }}
      >
        <OpenTabsSection
          {...defaultProps}
          unpinnedTabs={[unpinnedAtTop, inactiveUnpinnedAtTop, ...mockTabs]}
          activeTabId={500}
        />
      </div>
    );
    expect(scrollContainer.scrollTop).toBe(40);
  });

  it('disables Clear unpinned tabs item inside Clear dropdown when unpinnedTabs is empty', () => {
    render(
      <OpenTabsSection
        {...defaultProps}
        unpinnedTabs={[]}
        hasOpenActiveSpaceTabs={true}
        onCloseAllWindowTabs={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTitle('Clear options'));
    const clearUnpinnedBtn = screen.getByText('Clear unpinned tabs').closest('button')!;
    expect(clearUnpinnedBtn).toBeDisabled();
  });

  it('keeps scroll position steady when activeTabId changes due to tab closure (suppressActiveTabAutoScroll), while still honoring explicit revealRequest', () => {
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewMock = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const threeTabs: chrome.tabs.Tab[] = [
        ...mockTabs,
        {
          id: 103,
          index: 2,
          windowId: 1,
          highlighted: false,
          active: false,
          pinned: false,
          incognito: false,
          url: 'https://third.example.com',
          title: 'Third Tab'
        } as chrome.tabs.Tab
      ];

      const { rerender } = render(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={threeTabs}
            activeTabId={103}
            suppressActiveTabAutoScroll={false}
          />
        </div>
      );
      scrollIntoViewMock.mockClear();

      // Closing active tab 103 causes Chrome to activate 101 with suppressActiveTabAutoScroll=true -> NO scroll yank!
      rerender(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={mockTabs}
            activeTabId={101}
            suppressActiveTabAutoScroll={true}
          />
        </div>
      );
      expect(scrollIntoViewMock).not.toHaveBeenCalled();

      // Explicit user switch afterward (suppressActiveTabAutoScroll=false) to 102 DOES scroll into view
      rerender(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={mockTabs}
            activeTabId={102}
            suppressActiveTabAutoScroll={false}
          />
        </div>
      );
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);

      // Explicit Command Bar revealRequest always scrolls even if suppressActiveTabAutoScroll is still true
      scrollIntoViewMock.mockClear();
      rerender(
        <div className="overflow-y-auto">
          <OpenTabsSection
            {...defaultProps}
            unpinnedTabs={mockTabs}
            activeTabId={101}
            suppressActiveTabAutoScroll={true}
            revealRequest={{ tabId: 101, nonce: 42 }}
          />
        </div>
      );
      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('renders + split-button dropdown with New Tab and document shortcuts, supports keyboard navigation, and closes Clear dropdown on toggle', () => {
    const onNewTab = vi.fn();
    const onCreateNewTabWithUrl = vi.fn();

    render(
      <OpenTabsSection
        {...defaultProps}
        onNewTab={onNewTab}
        onCreateNewTabWithUrl={onCreateNewTabWithUrl}
      />
    );

    // 1. Default click on + button creates a New Tab without opening the dropdown
    const plusBtn = screen.getByRole('button', { name: /^new tab$/i });
    fireEvent.click(plusBtn);
    expect(onNewTab).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Google Doc')).not.toBeInTheDocument();

    // 2. Open Clear options first, then click Create options chevron -> Clear menu closes and Create menu opens
    fireEvent.click(screen.getByTitle('Clear options'));
    expect(screen.getByText('Clear all tabs')).toBeInTheDocument();

    const createOptionsBtn = screen.getByTitle('Create options');
    fireEvent.click(createOptionsBtn);
    expect(screen.queryByText('Clear all tabs')).not.toBeInTheDocument();
    expect(screen.getByText('New Tab')).toBeInTheDocument();
    expect(screen.getByText('Google Doc')).toBeInTheDocument();
    expect(screen.getByText('Google Sheet')).toBeInTheDocument();
    expect(screen.getByText('Google Slides')).toBeInTheDocument();
    expect(screen.getByText('Notion Page')).toBeInTheDocument();
    expect(screen.getByText('GitHub Gist')).toBeInTheDocument();

    // 3. ArrowDown focuses first option (New Tab), ArrowDown again focuses Google Doc, Escape closes and restores focus to Create options button
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByText('New Tab').closest('button'));
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByText('Google Doc').closest('button'));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Google Doc')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(createOptionsBtn);

    // 4. Reopen and select Google Doc -> opens https://docs.new via onCreateNewTabWithUrl and closes dropdown
    fireEvent.click(createOptionsBtn);
    const createMenuEl = document.body.querySelector('.arctic-new-tab-dropdown-menu') as HTMLDivElement;
    expect(createMenuEl).not.toBeNull();
    expect(createMenuEl.className).not.toContain('bg-white');
    expect(createOptionsBtn.className).toContain('outline-none');

    fireEvent.click(screen.getByText('Google Doc'));
    expect(onCreateNewTabWithUrl).toHaveBeenCalledWith('https://docs.new');
    expect(screen.queryByText('Google Doc')).not.toBeInTheDocument();
  });

  it('positions + and Clear dropdowns cleanly above trigger with bottom-right transformOrigin when near the bottom Spaces dock', () => {
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      return {
        width: 44,
        height: 24,
        top: 500,
        bottom: 524,
        left: 260,
        right: 304,
        x: 260,
        y: 500,
        toJSON: () => ({})
      } as DOMRect;
    });

    try {
      render(
        <OpenTabsSection
          {...defaultProps}
          onNewTab={vi.fn()}
          onCreateNewTabWithUrl={vi.fn()}
        />
      );

      fireEvent.click(screen.getByTitle('Create options'));
      const newMenuEl = document.body.querySelector('.arctic-new-tab-dropdown-menu') as HTMLDivElement;
      expect(newMenuEl).not.toBeNull();
      expect(newMenuEl.dataset.placementY).toBe('above');
      expect(newMenuEl.style.transformOrigin).toBe('bottom right');

      fireEvent.click(screen.getByTitle('Clear options'));
      const clearMenuEl = document.body.querySelector('.arctic-clear-dropdown-menu') as HTMLDivElement;
      expect(clearMenuEl).not.toBeNull();
      expect(clearMenuEl.dataset.placementY).toBe('above');
      expect(clearMenuEl.style.transformOrigin).toBe('bottom right');
      expect(clearMenuEl.className).not.toContain('bg-white');
    } finally {
      rectSpy.mockRestore();
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true });
    }
  });
});
