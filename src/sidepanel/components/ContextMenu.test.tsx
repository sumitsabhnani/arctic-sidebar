import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ContextMenu, buildMenuSections, type ContextMenuItem } from './ContextMenu';

describe('ContextMenu component', () => {
  it('renders menu items and triggers actions on click', () => {
    const handleAction = vi.fn();
    const handleClose = vi.fn();

    const items: ContextMenuItem[] = [
      { label: 'Copy Link', action: handleAction },
      { label: 'Disabled Action', action: vi.fn(), disabled: true },
      { label: 'Delete', action: vi.fn(), danger: true, dividerBefore: true }
    ];

    render(<ContextMenu x={100} y={100} items={items} onClose={handleClose} />);

    expect(screen.getByText('Copy Link')).toBeInTheDocument();
    expect(screen.getByText('Disabled Action')).toBeInTheDocument();
    expect(screen.getByText('Delete')).toBeInTheDocument();

    // Click regular action
    fireEvent.click(screen.getByText('Copy Link'));
    expect(handleAction).toHaveBeenCalledTimes(1);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('prevents clicking disabled items (negative scenario)', () => {
    const disabledAction = vi.fn();
    const handleClose = vi.fn();

    const items: ContextMenuItem[] = [
      { label: 'Disabled Item', action: disabledAction, disabled: true }
    ];

    render(<ContextMenu x={50} y={50} items={items} onClose={handleClose} />);
    const btn = screen.getByText('Disabled Item').closest('button')!;
    expect(btn).toBeDisabled();

    fireEvent.click(btn);
    expect(disabledAction).not.toHaveBeenCalled();
    expect(handleClose).not.toHaveBeenCalled();
  });

  it('supports expandable submenus for Move to Space', () => {
    const handleSubAction = vi.fn();
    const handleClose = vi.fn();

    const items: ContextMenuItem[] = [
      {
        label: 'Move to Space',
        submenu: [
          { label: 'Work Space', action: handleSubAction },
          { label: 'Personal Space', action: vi.fn() }
        ]
      }
    ];

    render(<ContextMenu x={50} y={50} items={items} onClose={handleClose} />);

    // Submenu is initially not visible
    expect(screen.queryByText('Work Space')).not.toBeInTheDocument();

    // Click parent item to expand submenu
    fireEvent.click(screen.getByText('Move to Space'));
    expect(screen.getByText('Work Space')).toBeInTheDocument();
    expect(screen.getByText('Personal Space')).toBeInTheDocument();

    // Click child option
    fireEvent.click(screen.getByText('Work Space'));
    expect(handleSubAction).toHaveBeenCalledTimes(1);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('closes menu when Escape key is pressed', () => {
    const handleClose = vi.fn();
    render(<ContextMenu x={50} y={50} items={[{ label: 'Item 1', action: vi.fn() }]} onClose={handleClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('applies neutral styling to standard icons and danger styling to danger icons', () => {
    const items: ContextMenuItem[] = [
      { label: 'Standard Item', icon: <span data-testid="std-icon">std</span> },
      { label: 'Danger Item', icon: <span data-testid="danger-icon">danger</span>, danger: true }
    ];

    render(<ContextMenu x={50} y={50} items={items} onClose={vi.fn()} />);

    const stdIconContainer = screen.getByTestId('std-icon').parentElement!;
    expect(stdIconContainer.className).toContain('text-zinc-400');
    expect(stdIconContainer.className).not.toContain('text-rose-500');

    const dangerIconContainer = screen.getByTestId('danger-icon').parentElement!;
    expect(dangerIconContainer.className).toContain('text-rose-500');
  });

  it('closes menu when window blurs (e.g. clicking on webpage outside sidepanel)', () => {
    const handleClose = vi.fn();
    render(<ContextMenu x={50} y={50} items={[{ label: 'Item 1', action: vi.fn() }]} onClose={handleClose} />);

    fireEvent.blur(window);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('closes menu when window scrolls', () => {
    const handleClose = vi.fn();
    render(<ContextMenu x={50} y={50} items={[{ label: 'Item 1', action: vi.fn() }]} onClose={handleClose} />);

    fireEvent.scroll(window);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('closes menu when cursor leaves the sidepanel document after grace window (without hair-triggering at 100ms)', () => {
    vi.useFakeTimers();
    const handleClose = vi.fn();
    render(<ContextMenu x={50} y={50} items={[{ label: 'Item 1', action: vi.fn() }]} onClose={handleClose} />);

    fireEvent.mouseLeave(document.documentElement);
    vi.advanceTimersByTime(100);
    expect(handleClose).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(handleClose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('cancels close if cursor briefly leaves and re-enters sidepanel within grace period', () => {
    vi.useFakeTimers();
    const handleClose = vi.fn();
    render(<ContextMenu x={50} y={50} items={[{ label: 'Item 1', action: vi.fn() }]} onClose={handleClose} />);

    fireEvent.mouseLeave(document.documentElement);
    vi.advanceTimersByTime(150);
    fireEvent.mouseEnter(document.documentElement);
    vi.advanceTimersByTime(300);

    expect(handleClose).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('does not auto-expand or auto-collapse submenus on hover, toggling only on explicit click while ignoring background tab loads', async () => {
    vi.useFakeTimers();
    const handleClose = vi.fn();
    const items: ContextMenuItem[] = [
      {
        label: 'Move to Space',
        submenu: [{ label: 'Work', action: vi.fn() }]
      },
      {
        label: 'Copy Link',
        action: vi.fn()
      }
    ];

    render(<ContextMenu x={60} y={60} items={items} onClose={handleClose} />);

    // Hovering Move to Space must NOT auto-open submenu even after resting for 600ms
    const moveBtn = screen.getByText('Move to Space').closest('button')!;
    fireEvent.mouseOver(moveBtn);
    fireEvent.mouseEnter(moveBtn);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByText('Work')).not.toBeInTheDocument();

    // Explicit click opens submenu
    fireEvent.click(moveBtn);
    expect(screen.getByText('Work')).toBeInTheDocument();

    // Hovering a sibling item must NOT auto-collapse the open submenu
    const copyBtn = screen.getByText('Copy Link').closest('button')!;
    fireEvent.mouseOver(copyBtn);
    fireEvent.mouseEnter(copyBtn);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.getByText('Work')).toBeInTheDocument();

    // Clicking Move to Space again collapses submenu without closing the menu
    fireEvent.click(moveBtn);
    expect(screen.queryByText('Work')).not.toBeInTheDocument();
    expect(handleClose).not.toHaveBeenCalled();

    // Background tab status/url updates must NOT abruptly dismiss the open menu
    const { mockChrome } = await import('../../test/setup');
    await mockChrome.__triggerTabUpdated(1, { status: 'complete', url: 'https://example.com/loaded' });
    expect(handleClose).not.toHaveBeenCalled();

    vi.useRealTimers();
  });

  it('plays a non-interactive fade-out exit clone when unmounting in real browser layout', () => {
    const exitCtrl: { finish?: () => void } = {};
    const origAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn().mockImplementation(() => {
      const anim = {
        playState: 'running',
        cancel: vi.fn(),
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null
      };
      exitCtrl.finish = () => anim.onfinish?.();
      return anim as unknown as Animation;
    });

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 50,
      top: 50,
      right: 250,
      bottom: 150,
      width: 200,
      height: 100,
      x: 50,
      y: 50,
      toJSON: () => ({})
    } as DOMRect);

    try {
      const { unmount } = render(
        <ContextMenu x={50} y={50} items={[{ label: 'Copy Link', action: vi.fn() }]} onClose={vi.fn()} />
      );

      unmount();

      const exitGhost = document.querySelector('[data-context-menu-exit="true"]') as HTMLElement | null;
      expect(exitGhost).not.toBeNull();
      expect(exitGhost?.style.pointerEvents).toBe('none');

      exitCtrl.finish?.();
      expect(document.querySelector('[data-context-menu-exit="true"]')).toBeNull();
    } finally {
      HTMLElement.prototype.animate = origAnimate;
      rectSpy.mockRestore();
    }
  });

  it('supports keyboard navigation (ArrowDown/ArrowUp/ArrowRight/ArrowLeft) and restores trigger focus on Escape without propagating', () => {
    const handleClose = vi.fn();
    const windowBubbleSpy = vi.fn();
    window.addEventListener('keydown', windowBubbleSpy);

    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Row Trigger';
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();

    const items: ContextMenuItem[] = [
      { label: 'First Action', action: vi.fn() },
      { label: 'Skipped Disabled', action: vi.fn(), disabled: true },
      {
        label: 'Move to Space',
        submenu: [
          { label: 'Work', action: vi.fn() },
          { label: 'Personal', action: vi.fn(), dividerBefore: true }
        ]
      }
    ];

    try {
      render(<ContextMenu x={50} y={50} items={items} onClose={handleClose} />);

      // ArrowDown focuses first enabled item, then skips disabled item to Move to Space
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(screen.getByText('First Action').closest('button'));

      fireEvent.keyDown(window, { key: 'ArrowDown' });
      const submenuTrigger = screen.getByText('Move to Space').closest('button')!;
      expect(document.activeElement).toBe(submenuTrigger);

      // ArrowRight expands submenu and focuses first submenu option
      fireEvent.keyDown(submenuTrigger, { key: 'ArrowRight' });
      const workBtn = screen.getByText('Work').closest('button')!;
      expect(document.activeElement).toBe(workBtn);

      // ArrowLeft collapses submenu and returns focus to Move to Space
      fireEvent.keyDown(workBtn, { key: 'ArrowLeft' });
      expect(screen.queryByText('Work')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(submenuTrigger);

      // Escape closes menu, restores focus to triggerBtn, and blocks bubble propagation
      windowBubbleSpy.mockClear();
      fireEvent.keyDown(submenuTrigger, { key: 'Escape' });
      expect(handleClose).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(triggerBtn);
      expect(windowBubbleSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', windowBubbleSpy);
      triggerBtn.remove();
    }
  });

  it('switches between multiple submenus only on click and ignores other-window Chrome tab events', () => {
    const origGetCurrent = chrome.windows.getCurrent;
    chrome.windows.getCurrent = vi.fn((cb?: (win: chrome.windows.Window) => void) => {
      const win = { id: 10 } as chrome.windows.Window;
      cb?.(win);
      return Promise.resolve(win);
    }) as unknown as typeof chrome.windows.getCurrent;

    let activatedListener: ((info: chrome.tabs.TabActiveInfo) => void) | undefined;
    let highlightedListener: ((info: chrome.tabs.TabHighlightInfo) => void) | undefined;
    const origOnHighlighted = chrome.tabs.onHighlighted;
    const addActSpy = vi
      .spyOn(chrome.tabs.onActivated, 'addListener')
      .mockImplementation((fn) => {
        activatedListener = fn;
      });
    (chrome.tabs as unknown as { onHighlighted: unknown }).onHighlighted = {
      addListener: vi.fn((fn: (info: chrome.tabs.TabHighlightInfo) => void) => {
        highlightedListener = fn;
      }),
      removeListener: vi.fn()
    };

    const handleClose = vi.fn();
    const items: ContextMenuItem[] = [
      {
        label: 'New Document',
        submenu: [{ label: 'Google Doc', action: vi.fn() }]
      },
      {
        label: 'Move to Space',
        submenu: [{ label: 'Work', action: vi.fn() }]
      },
      { label: 'Delete Tab', action: vi.fn(), danger: true }
    ];

    try {
      render(<ContextMenu x={60} y={60} items={items} onClose={handleClose} />);

      // Click New Document submenu
      fireEvent.click(screen.getByText('New Document'));
      expect(screen.getByText('Google Doc')).toBeInTheDocument();

      // Hovering Move to Space does NOT switch open submenu; clicking it DOES switch
      fireEvent.mouseEnter(screen.getByText('Move to Space').closest('button')!);
      expect(screen.getByText('Google Doc')).toBeInTheDocument();
      expect(screen.queryByText('Work')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Move to Space'));
      expect(screen.queryByText('Google Doc')).not.toBeInTheDocument();
      expect(screen.getByText('Work')).toBeInTheDocument();

      // Tab activation in another window (windowId 99 !== 10) or single-tab highlight shift must NOT close menu
      activatedListener?.({ tabId: 5, windowId: 99 });
      highlightedListener?.({ windowId: 10, tabIds: [1] });
      expect(handleClose).not.toHaveBeenCalled();

      // Tab activation in the same window (windowId 10) DOES close menu
      activatedListener?.({ tabId: 6, windowId: 10 });
      expect(handleClose).toHaveBeenCalledTimes(1);
    } finally {
      chrome.windows.getCurrent = origGetCurrent;
      (chrome.tabs as unknown as { onHighlighted: unknown }).onHighlighted = origOnHighlighted;
      addActSpy.mockRestore();
    }
  });

  it('buildMenuSections skips empty sections, prevents leading dividers, and renders semantic hr separators', () => {
    const sections = buildMenuSections([
      [],
      [{ label: 'Copy Link', action: vi.fn(), dividerBefore: true }],
      [],
      [
        { label: 'Edit', submenu: [{ label: 'Rename Tab', action: vi.fn() }] },
        { label: 'Pin / Move', submenu: [{ label: 'Unpin Tab', action: vi.fn() }] }
      ],
      [{ label: 'Delete Tab', action: vi.fn(), danger: true }]
    ]);

    expect(sections.map((s) => ({ label: s.label, dividerBefore: Boolean(s.dividerBefore) }))).toEqual([
      { label: 'Copy Link', dividerBefore: false },
      { label: 'Edit', dividerBefore: true },
      { label: 'Pin / Move', dividerBefore: false },
      { label: 'Delete Tab', dividerBefore: true }
    ]);

    render(<ContextMenu x={40} y={40} items={sections} onClose={vi.fn()} />);
    const separators = document.body.querySelectorAll('.arctic-context-menu hr[aria-hidden="true"]');
    expect(separators.length).toBe(2);
  });

  it('sets directional data-placement-y near viewport bottom and smoothly animates submenu slot expand & collapse without scrolling or jumping', () => {
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { value: 500, configurable: true });

    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains('arctic-context-menu')) {
        const hasExpandedSubmenu = Boolean(this.querySelector('[data-submenu-for]'));
        const hasCollapsingGhost = Boolean(this.querySelector('[data-submenu-collapsing-for]'));
        const h = 96 + (hasExpandedSubmenu ? 60 : 0) + (hasCollapsingGhost ? 60 : 0);
        return {
          width: 192,
          height: h,
          top: 380,
          left: 40,
          right: 232,
          bottom: 380 + h,
          x: 40,
          y: 380,
          toJSON: () => ({})
        } as DOMRect;
      }
      if (
        this.hasAttribute?.('data-submenu-for') ||
        this.hasAttribute?.('data-submenu-collapsing-for')
      ) {
        return {
          width: 176,
          height: 60,
          top: 412,
          left: 48,
          right: 224,
          bottom: 472,
          x: 48,
          y: 412,
          toJSON: () => ({})
        } as DOMRect;
      }
      return {
        width: 0,
        height: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({})
      } as DOMRect;
    });

    const origAnimate = HTMLElement.prototype.animate;
    const animateCalls: Array<{
      target: HTMLElement;
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
      anim: { onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void };
    }> = [];
    HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, keyframes, options) {
      const anim = {
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null,
        cancel: vi.fn()
      };
      animateCalls.push({
        target: this,
        keyframes: keyframes as Keyframe[],
        options: options as KeyframeAnimationOptions,
        anim
      });
      return anim as unknown as Animation;
    });

    try {
      const items: ContextMenuItem[] = [
        { label: 'Copy Link', action: vi.fn() },
        {
          label: 'Edit',
          submenu: [
            { label: 'Rename Tab', action: vi.fn() },
            { label: 'Edit URL...', action: vi.fn() }
          ]
        },
        { label: 'Delete Tab', action: vi.fn(), danger: true }
      ];

      render(<ContextMenu x={40} y={460} items={items} onClose={vi.fn()} />);
      const menuEl = document.body.querySelector('.arctic-context-menu') as HTMLDivElement;
      expect(menuEl).not.toBeNull();
      expect(menuEl.dataset.placementY).toBe('above');
      expect(menuEl.className).not.toContain('bg-white');

      // 1. Expand submenu -> animates the inline [data-submenu-for] slot from 0px to 60px and glides menu upward smoothly without scrolling top items
      fireEvent.click(screen.getByText('Edit'));
      const subExpandCall = animateCalls.find((c) => c.target.hasAttribute('data-submenu-for'));
      expect(subExpandCall).toBeDefined();
      expect(subExpandCall!.keyframes[0]).toMatchObject({ height: '0px', opacity: 0 });
      expect(subExpandCall!.keyframes[1]).toMatchObject({ height: '60px', opacity: 1 });
      expect(menuEl.scrollTop).toBe(0);

      const topWhileExpanded = menuEl.style.top;

      // 2. Collapse submenu -> keeps menu top anchored under cursor and collapses non-interactive inline ghost from 60px to 0px
      animateCalls.length = 0;
      fireEvent.click(screen.getByText('Edit'));
      expect(menuEl.style.top).toBe(topWhileExpanded);

      const ghostEl = menuEl.querySelector('[data-submenu-collapsing-for="1"]') as HTMLDivElement;
      expect(ghostEl).not.toBeNull();
      expect(ghostEl.getAttribute('aria-hidden')).toBe('true');
      ghostEl.querySelectorAll('button').forEach((b) => expect(b.disabled).toBe(true));

      const subCollapseCall = animateCalls.find((c) => c.target === ghostEl);
      expect(subCollapseCall).toBeDefined();
      expect(subCollapseCall!.keyframes[0]).toMatchObject({ height: '60px', opacity: 1 });
      expect(subCollapseCall!.keyframes[1]).toMatchObject({ height: '0px', opacity: 0 });

      subCollapseCall!.anim.onfinish?.();
      expect(menuEl.querySelector('[data-submenu-collapsing-for="1"]')).toBeNull();
    } finally {
      HTMLElement.prototype.animate = origAnimate;
      rectSpy.mockRestore();
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true });
    }
  });

  it('supports split menu rows with direct primary action and separate chevron-down submenu toggle', () => {
    const primaryAction = vi.fn();
    const subAction = vi.fn();
    const onClose = vi.fn();

    const items: ContextMenuItem[] = [
      {
        label: 'Move to Quick Access',
        action: primaryAction,
        submenuToggleLabel: 'Move to another space',
        submenu: [{ label: 'Move to Work', action: subAction }]
      }
    ];

    render(<ContextMenu x={60} y={60} items={items} onClose={onClose} />);

    // Submenu initially collapsed
    expect(screen.queryByText('Move to Work')).not.toBeInTheDocument();

    // Clicking the chevron toggle expands submenu without running primaryAction or closing menu
    const toggleBtn = screen.getByRole('button', { name: 'Move to another space' });
    fireEvent.click(toggleBtn);
    expect(primaryAction).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Move to Work')).toBeInTheDocument();

    // Clicking a submenu item runs subAction and closes
    fireEvent.click(screen.getByText('Move to Work'));
    expect(subAction).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clicking the main label button executes primaryAction directly and closes
    onClose.mockClear();
    fireEvent.click(screen.getByText('Move to Quick Access'));
    expect(primaryAction).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('allows expanding a split row submenu even when the primary action is disabled (submenuDisabled=false)', () => {
    const primaryAction = vi.fn();
    const subAction = vi.fn();
    const onClose = vi.fn();

    const items: ContextMenuItem[] = [
      {
        label: 'Pin to Quick Access',
        action: primaryAction,
        disabled: true,
        submenuDisabled: false,
        submenuToggleLabel: 'More pin and move options',
        submenu: [{ label: 'Move to Work', action: subAction }]
      }
    ];

    render(<ContextMenu x={60} y={60} items={items} onClose={onClose} />);

    expect(screen.getByText('Pin to Quick Access').closest('button')).toBeDisabled();
    const toggleBtn = screen.getByRole('button', { name: 'More pin and move options' });
    expect(toggleBtn).not.toBeDisabled();

    fireEvent.click(toggleBtn);
    expect(screen.getByText('Move to Work')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Move to Work'));
    expect(subAction).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
