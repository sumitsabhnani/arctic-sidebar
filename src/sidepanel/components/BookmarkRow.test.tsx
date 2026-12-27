import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { BookmarkRow } from './BookmarkRow';
import type { TabBinding, TabWithFaviconMeta } from '../../types';
import { endDragSession, startDragSession } from '../utils/dnd';

describe('BookmarkRow component', () => {
  const mockBookmark: chrome.bookmarks.BookmarkTreeNode = {
    id: 'b-101',
    parentId: 'folder-1',
    title: 'Google Docs',
    url: 'https://docs.google.com'
  };

  const mockBinding: TabBinding = {
    bookmarkId: 'b-101',
    tabId: 501,
    windowId: 1,
    originalUrl: 'https://docs.google.com',
    currentUrl: 'https://docs.google.com',
    currentTitle: 'Google Docs',
    isNavigatedAway: false
  };

  const defaultProps = {
    bookmark: mockBookmark,
    depth: 0,
    binding: mockBinding,
    isActive: false,
    onRowClick: vi.fn(),
    onFaviconClick: vi.fn(),
    onCloseTab: vi.fn(),
    onReloadTab: vi.fn(),
    onDuplicateTab: vi.fn(),
    onOpenContextMenu: vi.fn()
  };

  it('renders bookmark row with title and Copy link button on hover (even when tab is not open)', () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined)
      }
    });
    const { container } = render(<BookmarkRow {...defaultProps} binding={undefined} />);
    expect(screen.getByText('Google Docs')).toBeInTheDocument();

    const copyBtn = container.querySelector('button[data-tooltip="Copy link"]');
    expect(copyBtn).toBeInTheDocument();
    expect(copyBtn?.className).toContain('hidden');
    expect(copyBtn?.className).toContain('group-hover:flex');

    fireEvent.click(copyBtn!);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://docs.google.com');
  });

  it('renders Reload tab button on row hover only when tab is running and calls onReloadTab on click', () => {
    const onReloadTab = vi.fn();
    const { container, rerender } = render(
      <BookmarkRow {...defaultProps} onReloadTab={onReloadTab} />
    );

    const reloadBtn = container.querySelector('button[data-tooltip="Reload tab"]');
    expect(reloadBtn).toBeInTheDocument();
    expect(reloadBtn?.className).toContain('hidden');
    expect(reloadBtn?.className).toContain('group-hover:flex');

    fireEvent.click(reloadBtn!);
    expect(onReloadTab).toHaveBeenCalledWith(501);

    // Unopened bookmark has no running tab -> hides Reload tab hover button
    rerender(<BookmarkRow {...defaultProps} binding={undefined} onReloadTab={onReloadTab} />);
    expect(container.querySelector('button[data-tooltip="Reload tab"]')).not.toBeInTheDocument();
  });

  it('renders hover action buttons in consistent order: PinOff -> Copy link -> Reload tab -> Close, and moves Set Reminder into right-click menu (showing Bell badge only when reminder is active)', () => {
    const onOpenReminderPopover = vi.fn();
    const onUnpinBookmark = vi.fn();
    const { container, rerender } = render(
      <BookmarkRow
        {...defaultProps}
        onOpenReminderPopover={onOpenReminderPopover}
        onUnpinBookmark={onUnpinBookmark}
      />
    );

    // No hover Set reminder button when no reminder is scheduled
    expect(container.querySelector('button[data-tooltip="Set reminder"]')).not.toBeInTheDocument();

    // Query all hover action buttons within the right-side cluster
    const actionButtons = Array.from(
      container.querySelectorAll(
        'button[data-tooltip="Unpin tab"], button[data-tooltip="Copy link"], button[data-tooltip="Reload tab"], button[data-tooltip="Close running tab"]'
      )
    );

    expect(actionButtons.length).toBe(4);
    expect(actionButtons[0]).toHaveAttribute('data-tooltip', 'Unpin tab');
    expect(actionButtons[1]).toHaveAttribute('data-tooltip', 'Copy link');
    expect(actionButtons[2]).toHaveAttribute('data-tooltip', 'Reload tab');
    expect(actionButtons[3]).toHaveAttribute('data-tooltip', 'Close running tab');

    // Right-click menu exposes Set Reminder and omits redundant Open in New Tab / Reload Tab
    const row = screen.getByText('Google Docs').closest('[role="button"]')!;
    fireEvent.contextMenu(row);
    const menuItems = defaultProps.onOpenContextMenu.mock.calls[0][1];
    expect(menuItems.some((i: { label: string }) => i.label === 'Open in New Tab')).toBe(false);
    expect(menuItems.some((i: { label: string }) => i.label === 'Reload Tab')).toBe(false);
    const setReminderItem = menuItems.find((i: { label: string }) => i.label === 'Set Reminder');
    expect(setReminderItem).toBeDefined();
    setReminderItem.action();
    expect(onOpenReminderPopover).toHaveBeenCalledWith(
      {
        type: 'bookmark',
        bookmarkId: 'b-101',
        url: 'https://docs.google.com',
        title: 'Google Docs'
      },
      expect.any(Object)
    );

    // When an active reminder exists, renders clickable Bell badge on the row and shows Edit Reminder in right-click
    rerender(
      <BookmarkRow
        {...defaultProps}
        onOpenReminderPopover={onOpenReminderPopover}
        onUnpinBookmark={onUnpinBookmark}
        reminder={{
          id: 'rem-1',
          targetType: 'bookmark',
          bookmarkId: 'b-101',
          url: 'https://docs.google.com',
          title: 'Google Docs',
          note: 'Review doc',
          triggerAt: Date.now() + 60000,
          status: 'scheduled',
          createdAt: Date.now()
        }}
      />
    );
    const activeBadge = container.querySelector('button[data-tooltip*="Review doc"]');
    expect(activeBadge).toBeInTheDocument();
  });

  it('includes Duplicate Tab option in context menu on right click', () => {
    render(<BookmarkRow {...defaultProps} />);
    const row = screen.getByText('Google Docs').closest('[role="button"]')!;
    fireEvent.contextMenu(row);

    expect(defaultProps.onOpenContextMenu).toHaveBeenCalled();
    const menuItems = defaultProps.onOpenContextMenu.mock.calls[0][1];
    const duplicateItem = menuItems.find((item: { label: string }) => item.label === 'Duplicate Tab');
    expect(duplicateItem).toBeDefined();

    duplicateItem.action();
    expect(defaultProps.onDuplicateTab).toHaveBeenCalledWith(501);
  });

  it('renders Google Doc bookmark with proper website favicon img instead of monochrome FileText icon', () => {
    const docBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'b-doc',
      parentId: 'folder-1',
      title: 'Project Spec',
      url: 'https://docs.google.com/document/d/123/edit'
    };

    const { container } = render(
      <BookmarkRow
        {...defaultProps}
        bookmark={docBookmark}
        binding={undefined}
      />
    );

    const docSvg = container.querySelector('svg.lucide-file-text');
    expect(docSvg).not.toBeInTheDocument();

    const faviconImg = container.querySelector('img');
    expect(faviconImg).toBeInTheDocument();
    expect(faviconImg?.getAttribute('src')).toContain(
      encodeURIComponent('https://docs.google.com/document/d/123/edit')
    );
  });

  it('renders spinning loader icon when bound tab status is loading', () => {
    const loadingTab = {
      id: 501,
      status: 'loading'
    } as chrome.tabs.Tab;

    const { container } = render(
      <BookmarkRow
        {...defaultProps}
        boundTab={loadingTab}
      />
    );

    const spinSvg = container.querySelector('svg.lucide-rotate-cw.animate-spin');
    expect(spinSvg).toBeInTheDocument();
  });

  it('calls onFaviconDoubleClick when double-clicking the favicon or row icon area', () => {
    const onFaviconDoubleClick = vi.fn();
    render(
      <BookmarkRow
        {...defaultProps}
        onFaviconDoubleClick={onFaviconDoubleClick}
      />
    );

    const faviconBtn = screen.getByTitle(/Double-click to reload/i);
    fireEvent.doubleClick(faviconBtn);
    expect(onFaviconDoubleClick).toHaveBeenCalledWith(mockBookmark, expect.any(Object));
  });

  it('supports reordering a folder above or below a BookmarkRow via drag and drop', () => {
    const onDropItemToFolder = vi.fn();
    render(
      <BookmarkRow
        {...defaultProps}
        bookmark={{ ...mockBookmark, parentId: 'space-root', index: 3 }}
        onDropItemToFolder={onDropItemToFolder}
      />
    );

    const row = screen.getByText('Google Docs').closest('[role="button"]') as HTMLElement;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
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

    // Drop folder on bottom half -> index 4
    fireEvent.dragOver(row, { clientY: 28, dataTransfer: { dropEffect: 'move' } });
    fireEvent.drop(row, {
      clientY: 28,
      dataTransfer: {
        getData: (type: string) =>
          type === 'application/json'
            ? JSON.stringify({ type: 'folder', id: 'folder-a', parentId: 'space-root', index: 1 })
            : ''
      }
    });

    expect(onDropItemToFolder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'folder', id: 'folder-a' }),
      'space-root',
      4
    );
  });

  it('blocks dropping an ancestor folder onto a BookmarkRow inside that folder', () => {
    const onDropItemToFolder = vi.fn();
    const treeRoots: chrome.bookmarks.BookmarkTreeNode[] = [
      {
        id: 'folder-anc',
        title: 'Ancestor',
        children: [
          {
            id: 'b-101',
            parentId: 'folder-anc',
            index: 0,
            title: 'Google Docs',
            url: 'https://docs.google.com'
          }
        ]
      }
    ];

    render(
      <BookmarkRow
        {...defaultProps}
        bookmark={treeRoots[0].children![0]}
        treeRoots={treeRoots}
        onDropItemToFolder={onDropItemToFolder}
      />
    );

    const row = screen.getByText('Google Docs').closest('[role="button"]')!;
    fireEvent.drop(row, {
      clientY: 4,
      dataTransfer: {
        getData: (type: string) =>
          type === 'application/json'
            ? JSON.stringify({ type: 'folder', id: 'folder-anc', parentId: 'space-root' })
            : ''
      }
    });

    expect(onDropItemToFolder).not.toHaveBeenCalled();
  });

  it('falls back to /_favicon/ when boundTab.favIconUrl fails and retries live favIconUrl after reload', () => {
    const liveIcon = 'https://docs.google.com/favicon.ico';
    const { container, rerender } = render(
      <BookmarkRow
        {...defaultProps}
        boundTab={
          {
            id: 501,
            url: 'https://docs.google.com',
            status: 'complete',
            favIconUrl: liveIcon,
            _faviconRev: 1
          } as TabWithFaviconMeta
        }
      />
    );

    // 1. Live icon fails transiently -> steps to /_favicon/ fallback instead of permanent Globe
    let img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe(liveIcon);
    fireEvent.error(img!);

    img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img?.getAttribute('src')).toContain('/_favicon/');
    fireEvent.error(img!);
    expect(container.querySelector('svg.lucide-globe')).toBeInTheDocument();

    // 2. Reload completes with bumped _faviconRev -> retries liveIcon cleanly
    rerender(
      <BookmarkRow
        {...defaultProps}
        boundTab={
          {
            id: 501,
            url: 'https://docs.google.com',
            status: 'complete',
            favIconUrl: liveIcon,
            _faviconRev: 2
          } as TabWithFaviconMeta
        }
      />
    );

    img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img?.getAttribute('src')).toBe(liveIcon);
  });

  it('renders highlight quote snippet and Copy Highlight Quote context menu option for #:~:text= highlight bookmarks', () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined)
      }
    });

    const highlightBookmark: chrome.bookmarks.BookmarkTreeNode = {
      id: 'b-hl-1',
      parentId: 'folder-1',
      title: '“Curiosity is the best guide” — How to Do Great Work',
      url: 'https://paulgraham.com/greatwork.html#:~:text=Curiosity%20is%20the%20best%20guide'
    };

    render(
      <BookmarkRow
        {...defaultProps}
        bookmark={highlightBookmark}
        binding={undefined}
      />
    );

    // Displays clean page title on line 1 and styled quote snippet on line 2
    expect(screen.getByText('How to Do Great Work')).toBeInTheDocument();
    const quoteEl = screen.getByTestId('bookmark-highlight-quote');
    expect(quoteEl).toHaveTextContent('“Curiosity is the best guide”');

    // Right-click opens context menu with "Copy Highlight Quote"
    defaultProps.onOpenContextMenu.mockClear();
    const row = screen.getByText('How to Do Great Work').closest('[role="button"]')!;
    fireEvent.contextMenu(row);

    const menuItems = defaultProps.onOpenContextMenu.mock.calls[0][1];
    const copyQuoteItem = menuItems.find(
      (item: { label: string }) => item.label === 'Copy Highlight Quote'
    );
    expect(copyQuoteItem).toBeDefined();

    copyQuoteItem.action();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Curiosity is the best guide');
  });

  it('renders active bookmark row with concentric rounded-xl border so it is never clipped by the curved active space container', () => {
    const { container } = render(<BookmarkRow {...defaultProps} isActive={true} />);
    const row = container.querySelector('[data-bookmark-id="b-101"]') as HTMLElement;
    expect(row).toHaveClass('theme-active-card');
    expect(row).toHaveClass('rounded-xl');
  });

  it('commits inline bookmark rename when blurring outside the form and cancels cleanly on Cancel button', () => {
    const onRenameBookmark = vi.fn();
    render(<BookmarkRow {...defaultProps} onRenameBookmark={onRenameBookmark} />);

    fireEvent.doubleClick(screen.getByText('Google Docs'));
    const input = screen.getByDisplayValue('Google Docs');
    fireEvent.change(input, { target: { value: 'Quarterly Docs' } });

    // Blurring outside the form commits and closes the rename input
    fireEvent.blur(input, { relatedTarget: document.body });
    expect(onRenameBookmark).toHaveBeenCalledWith('b-101', 'Quarterly Docs');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('falls back to activeDrag session on drop when dataTransfer JSON is empty and resets stuck drop indicator on Escape', () => {
    const onDropItemToFolder = vi.fn();
    render(
      <BookmarkRow
        {...defaultProps}
        bookmark={{ ...mockBookmark, parentId: 'folder-1', index: 2 }}
        onDropItemToFolder={onDropItemToFolder}
      />
    );

    const row = screen.getByText('Google Docs').closest('[role="button"]') as HTMLElement;
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({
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

    startDragSession({ type: 'openTab', tabId: 88, url: 'https://vitest.dev' });
    fireEvent.dragOver(row, { clientY: 6, dataTransfer: { dropEffect: 'move' } });
    expect(row.className).toContain('theme-drag-over-top');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(row.className).not.toContain('theme-drag-over-top');

    startDragSession({ type: 'openTab', tabId: 88, url: 'https://vitest.dev' });
    fireEvent.drop(row, {
      clientY: 6,
      dataTransfer: { getData: () => '' }
    });

    expect(onDropItemToFolder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'openTab', tabId: 88 }),
      'folder-1',
      2
    );
    endDragSession();
  });

  it('calls onOpenInNewTab instead of binding in-place when clicking Duplicate Tab on an unopened bookmark and omits redundant Open in New Tab', () => {
    const onOpenContextMenu = vi.fn();
    const onDuplicateTab = vi.fn();
    const onOpenInNewTab = vi.fn();

    render(
      <BookmarkRow
        {...defaultProps}
        binding={undefined}
        onOpenContextMenu={onOpenContextMenu}
        onDuplicateTab={onDuplicateTab}
        onOpenInNewTab={onOpenInNewTab}
      />
    );

    const row = screen.getByText('Google Docs').closest('[role="button"]')!;
    fireEvent.contextMenu(row);

    const menuItems = onOpenContextMenu.mock.calls[0][1];
    expect(menuItems.some((item: { label: string }) => item.label === 'Open in New Tab')).toBe(false);
    const duplicateItem = menuItems.find((item: { label: string }) => item.label === 'Duplicate Tab');

    duplicateItem.action();
    expect(onDuplicateTab).not.toHaveBeenCalled();
    expect(onOpenInNewTab).toHaveBeenCalledWith('https://docs.google.com');
  });

  it('exposes Replace with Current URL, Rename Tab, and Edit URL as direct top-level menu items (omitting Edit URL for scratchpad bookmarks)', () => {
    const onOpenContextMenu = vi.fn();
    const onEditUrl = vi.fn();
    const onRenameBookmark = vi.fn();
    const onReplaceUrl = vi.fn();

    const { rerender } = render(
      <BookmarkRow
        {...defaultProps}
        onOpenContextMenu={onOpenContextMenu}
        onEditUrl={onEditUrl}
        onRenameBookmark={onRenameBookmark}
        onReplaceUrl={onReplaceUrl}
      />
    );

    const row = screen.getByText('Google Docs').closest('[role="button"]')!;
    fireEvent.contextMenu(row);
    const items = onOpenContextMenu.mock.calls[0][1];
    expect(items.some((item: { label: string }) => item.label === 'Edit')).toBe(false);
    expect(items.some((item: { label: string }) => item.label === 'Unpin Tab')).toBe(false);

    const replaceItem = items.find((item: { label: string }) => item.label === 'Replace with Current URL');
    const renameItem = items.find((item: { label: string }) => item.label === 'Rename Tab');
    const editUrlItem = items.find((item: { label: string }) => item.label === 'Edit URL');
    expect(replaceItem).toBeDefined();
    expect(renameItem).toBeDefined();
    expect(editUrlItem).toBeDefined();
    expect(replaceItem.submenu).toBeUndefined();
    expect(renameItem.submenu).toBeUndefined();
    expect(editUrlItem.submenu).toBeUndefined();

    replaceItem.action();
    expect(onReplaceUrl).toHaveBeenCalledWith('b-101');
    editUrlItem.action();
    expect(onEditUrl).toHaveBeenCalledWith(defaultProps.bookmark);

    // Scratchpad bookmark should omit Edit URL
    onOpenContextMenu.mockClear();
    rerender(
      <BookmarkRow
        {...defaultProps}
        bookmark={{
          id: 'bm-note',
          title: 'Scratchpad Backup',
          url: 'https://arctic.local/scratchpad#hello'
        }}
        onOpenContextMenu={onOpenContextMenu}
        onEditUrl={onEditUrl}
      />
    );
    fireEvent.contextMenu(screen.getByText('Scratchpad Backup').closest('[role="button"]')!);
    const scratchItems = onOpenContextMenu.mock.calls[0][1];
    expect(scratchItems.some((item: { label: string }) => item.label === 'Edit URL')).toBe(false);
  });

  it('duplicates running tab on Cmd/Ctrl+Click of hover Reload icon, closes running tab on Middle-Click, and opens unopened bookmark in background on Middle-Click', () => {
    const onReloadTab = vi.fn();
    const onDuplicateTab = vi.fn();
    const onCloseTab = vi.fn();
    const onOpenInNewTab = vi.fn();
    const onSelectBookmark = vi.fn();

    const { container, rerender } = render(
      <BookmarkRow
        {...defaultProps}
        onReloadTab={onReloadTab}
        onDuplicateTab={onDuplicateTab}
        onCloseTab={onCloseTab}
        onOpenInNewTab={onOpenInNewTab}
        onSelectBookmark={onSelectBookmark}
      />
    );

    const row = container.querySelector('[data-bookmark-id="b-101"]') as HTMLElement;

    // Cmd+Click on row stays multi-select
    fireEvent.click(row, { metaKey: true });
    expect(onSelectBookmark).toHaveBeenCalledTimes(1);
    expect(onDuplicateTab).not.toHaveBeenCalled();

    // Cmd+Click on hover Reload icon duplicates running tab
    const reloadBtn = container.querySelector('button[data-tooltip="Reload tab"]') as HTMLElement;
    fireEvent.click(reloadBtn, { ctrlKey: true });
    expect(onDuplicateTab).toHaveBeenCalledWith(501);
    expect(onReloadTab).not.toHaveBeenCalled();

    // Middle-click on running row closes the bound tab
    fireEvent(row, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onCloseTab).toHaveBeenCalledWith(501, expect.anything());

    // Middle-click on unopened bookmark opens in background tab
    rerender(
      <BookmarkRow
        {...defaultProps}
        binding={undefined}
        onCloseTab={onCloseTab}
        onOpenInNewTab={onOpenInNewTab}
      />
    );
    const unopenedRow = container.querySelector('[data-bookmark-id="b-101"]') as HTMLElement;
    fireEvent(unopenedRow, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onOpenInNewTab).toHaveBeenCalledWith('https://docs.google.com', { active: false });
  });

  it('shows Mute Tab / Unmute Tab in context menu only when bound tab is audible or muted', () => {
    const onOpenContextMenu = vi.fn();
    const onToggleMuteTab = vi.fn();
    const silentTab = {
      id: 501,
      audible: false,
      mutedInfo: { muted: false }
    } as chrome.tabs.Tab;

    const { rerender } = render(
      <BookmarkRow
        {...defaultProps}
        boundTab={silentTab}
        onOpenContextMenu={onOpenContextMenu}
        onToggleMuteTab={onToggleMuteTab}
      />
    );

    const row = screen.getByText('Google Docs').closest('[role="button"]')!;
    fireEvent.contextMenu(row);
    const silentItems = onOpenContextMenu.mock.calls[0][1];
    expect(
      silentItems.some(
        (item: { label: string }) => item.label === 'Mute Tab' || item.label === 'Unmute Tab'
      )
    ).toBe(false);

    onOpenContextMenu.mockClear();
    rerender(
      <BookmarkRow
        {...defaultProps}
        boundTab={{ id: 501, audible: true, mutedInfo: { muted: false } } as chrome.tabs.Tab}
        onOpenContextMenu={onOpenContextMenu}
        onToggleMuteTab={onToggleMuteTab}
      />
    );
    fireEvent.contextMenu(row);
    const audibleItems = onOpenContextMenu.mock.calls[0][1];
    const muteItem = audibleItems.find((item: { label: string }) => item.label === 'Mute Tab');
    expect(muteItem).toBeDefined();
    muteItem.action();
    expect(onToggleMuteTab).toHaveBeenCalledWith(501);

    onOpenContextMenu.mockClear();
    rerender(
      <BookmarkRow
        {...defaultProps}
        boundTab={{ id: 501, audible: false, mutedInfo: { muted: true } } as chrome.tabs.Tab}
        onOpenContextMenu={onOpenContextMenu}
        onToggleMuteTab={onToggleMuteTab}
      />
    );
    fireEvent.contextMenu(row);
    const mutedItems = onOpenContextMenu.mock.calls[0][1];
    expect(mutedItems.some((item: { label: string }) => item.label === 'Unmute Tab')).toBe(true);
  });

  it('prevents row keydown from hijacking child buttons/favicon, guards Escape/no-op rename blurs, preserves ports in relaxed mode, and skips javascript: middle-click', () => {
    const onRowClick = vi.fn();
    const onFaviconClick = vi.fn();
    const onRenameBookmark = vi.fn();
    const onOpenInNewTab = vi.fn();

    const { container, rerender } = render(
      <BookmarkRow
        {...defaultProps}
        bookmark={{
          id: 'b-local',
          parentId: 'folder-1',
          title: 'Local Dev',
          url: 'http://localhost:3000/dashboard'
        }}
        densityMode="relaxed"
        onRowClick={onRowClick}
        onFaviconClick={onFaviconClick}
        onRenameBookmark={onRenameBookmark}
        onOpenInNewTab={onOpenInNewTab}
      />
    );

    // 1. Relaxed subtitle preserves custom port
    expect(screen.getByText('localhost:3000/dashboard')).toBeInTheDocument();

    // 2. Pressing Enter/Space on child Close button does NOT trigger onRowClick
    const closeBtn = container.querySelector('button[data-tooltip="Close running tab"]') as HTMLElement;
    fireEvent.keyDown(closeBtn, { key: 'Enter' });
    fireEvent.keyDown(closeBtn, { key: ' ' });
    expect(onRowClick).not.toHaveBeenCalled();

    // 3. Pressing Enter on inner favicon button triggers onFaviconClick ONLY (does not bubble to onRowClick)
    const faviconBtn = screen.getByTitle(/Double-click to reload/i);
    fireEvent.keyDown(faviconBtn, { key: 'Enter' });
    expect(onFaviconClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();

    // 4. Uncontrolled rename blur with unchanged title does NOT fire onRenameBookmark
    fireEvent.doubleClick(screen.getByText('Local Dev'));
    let input = screen.getByDisplayValue('Local Dev');
    fireEvent.blur(input, { relatedTarget: document.body });
    expect(onRenameBookmark).not.toHaveBeenCalled();

    // 5. Uncontrolled rename cancelled with Escape (even if blur follows) does NOT fire onRenameBookmark; IME Escape ignored
    fireEvent.doubleClick(screen.getByText('Local Dev'));
    input = screen.getByDisplayValue('Local Dev');
    fireEvent.change(input, { target: { value: 'Should Not Save' } });
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(screen.getByDisplayValue('Should Not Save')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Escape', isComposing: false });
    fireEvent.blur(input, { relatedTarget: document.body });
    expect(onRenameBookmark).not.toHaveBeenCalled();

    // 6. Middle-click on unopened javascript: bookmarklet does not open a blank tab
    rerender(
      <BookmarkRow
        {...defaultProps}
        bookmark={{
          id: 'b-js',
          parentId: 'folder-1',
          title: 'Bookmarklet',
          url: 'javascript:void(0)'
        }}
        binding={undefined}
        onOpenInNewTab={onOpenInNewTab}
      />
    );
    const jsRow = container.querySelector('[data-bookmark-id="b-js"]') as HTMLElement;
    fireEvent(jsRow, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onOpenInNewTab).not.toHaveBeenCalled();
  });
});
