import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { FolderNode } from './FolderNode';
import { endDragSession, startDragSession } from '../utils/dnd';

function createBaseFolderProps(overrides: Partial<React.ComponentProps<typeof FolderNode>> = {}) {
  const node: chrome.bookmarks.BookmarkTreeNode = {
    id: 'folder-1',
    parentId: 'root-space',
    title: 'Engineering',
    children: [
      {
        id: 'bm-1',
        parentId: 'folder-1',
        title: 'GitHub Issues',
        url: 'https://github.com/issues'
      },
      {
        id: 'subfolder-1',
        parentId: 'folder-1',
        title: 'Design Docs',
        children: []
      }
    ],
    ...overrides.node
  };

  return {
    node,
    collapsedFolderIds: { 'folder-1': false, 'subfolder-1': false },
    onToggleCollapse: vi.fn(),
    bindingsByBookmarkId: {},
    activeTabId: null,
    onRowClick: vi.fn(),
    onFaviconClick: vi.fn(),
    onCloseTab: vi.fn(),
    onCreateFolder: vi.fn(),
    ...overrides
  };
}

describe('FolderNode Component', () => {
  it('renders folder header, child bookmarks, and nested subfolders when expanded', () => {
    const props = createBaseFolderProps();
    render(<FolderNode {...props} />);

    expect(screen.getByText('Engineering')).toBeInTheDocument();
    expect(screen.getByText('GitHub Issues')).toBeInTheDocument();
    expect(screen.getByText('Design Docs')).toBeInTheDocument();
    expect(screen.getByText('Empty folder')).toBeInTheDocument();
  });

  it('toggles folder collapse when clicking the folder header', () => {
    const props = createBaseFolderProps({
      collapsedFolderIds: { 'folder-1': true }
    });
    render(<FolderNode {...props} />);

    expect(screen.queryByText('GitHub Issues')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Engineering'));
    expect(props.onToggleCollapse).toHaveBeenCalledWith('folder-1');
  });

  it('creates a new subfolder via the inline subfolder form', () => {
    const props = createBaseFolderProps();
    const { container } = render(<FolderNode {...props} />);

    const newSubfolderBtn = container.querySelector('[data-tooltip="New subfolder"]');
    expect(newSubfolderBtn).toBeInTheDocument();
    fireEvent.click(newSubfolderBtn!);

    const input = screen.getByPlaceholderText('Subfolder name...');
    fireEvent.change(input, { target: { value: 'API Specs' } });
    fireEvent.submit(input.closest('form')!);

    expect(props.onCreateFolder).toHaveBeenCalledWith('folder-1', 'API Specs');
  });

  it('supports inline folder rename on double-click and saves new folder title', () => {
    const onRenameFolder = vi.fn();
    const props = createBaseFolderProps({ onRenameFolder });

    render(<FolderNode {...props} />);

    fireEvent.doubleClick(screen.getByText('Engineering'));

    const input = screen.getByDisplayValue('Engineering');
    fireEvent.change(input, { target: { value: 'Platform Engineering' } });
    fireEvent.submit(input.closest('form')!);

    expect(onRenameFolder).toHaveBeenCalledWith('folder-1', 'Platform Engineering');
  });

  it('provides context menu actions including archiving all open tabs inside the folder', () => {
    const onOpenContextMenu = vi.fn();
    const onDiscardTab = vi.fn();
    const onDeleteBookmark = vi.fn();
    const props = createBaseFolderProps({
      onOpenContextMenu,
      onDiscardTab,
      onDeleteBookmark,
      bindingsByBookmarkId: {
        'bm-1': {
          bookmarkId: 'bm-1',
          tabId: 101,
          windowId: 10,
          originalUrl: 'https://github.com/issues',
          currentUrl: 'https://github.com/issues',
          currentTitle: 'GitHub Issues',
          isNavigatedAway: false
        }
      }
    });

    render(<FolderNode {...props} />);

    const folderRow = screen.getByText('Engineering').closest('[role="button"]')!;
    fireEvent.contextMenu(folderRow);

    expect(onOpenContextMenu).toHaveBeenCalledTimes(1);
    const menuItems = onOpenContextMenu.mock.calls[0][1];

    const archiveItem = menuItems.find((item: { label: string }) =>
      item.label.includes('Archive All Tabs in Folder (1 open)')
    );
    expect(archiveItem).toBeDefined();
    archiveItem.action();
    expect(onDiscardTab).toHaveBeenCalledWith(101);

    const deleteItem = menuItems.find((item: { label: string }) => item.label === 'Delete Folder');
    expect(deleteItem).toBeDefined();
    deleteItem.action();
    expect(onDeleteBookmark).toHaveBeenCalledWith('folder-1');
  });

  it('drops openTab and bookmark OUTSIDE the folder when dropped on top or bottom edge zones of a collapsed folder', () => {
    const onDropItemToFolder = vi.fn();
    const props = createBaseFolderProps({
      node: {
        id: 'folder-1',
        parentId: 'root-space',
        index: 2,
        title: 'Engineering',
        children: []
      },
      collapsedFolderIds: { 'folder-1': true },
      onDropItemToFolder
    });

    render(<FolderNode {...props} />);
    const folderRow = screen.getByText('Engineering').closest('[role="button"]') as HTMLElement;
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

    // 1. Drop an openTab on the bottom zone (clientY = 32 of 34px) -> inserts AFTER folder-1 in root-space (index 3)
    fireEvent.dragOver(folderRow, { clientY: 32, dataTransfer: { dropEffect: 'move' } });
    expect(folderRow.className).toContain('theme-drag-over-bottom');
    fireEvent.drop(folderRow, {
      clientY: 32,
      dataTransfer: {
        getData: (type: string) =>
          type === 'application/json'
            ? JSON.stringify({ type: 'openTab', tabId: 77, url: 'https://news.ycombinator.com' })
            : ''
      }
    });
    expect(onDropItemToFolder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'openTab', tabId: 77 }),
      'root-space',
      3
    );

    // 2. Drop a bookmark on the top zone (clientY = 3 of 34px) -> inserts BEFORE folder-1 in root-space (index 2)
    onDropItemToFolder.mockClear();
    fireEvent.dragOver(folderRow, { clientY: 3, dataTransfer: { dropEffect: 'move' } });
    expect(folderRow.className).toContain('theme-drag-over-top');
    fireEvent.drop(folderRow, {
      clientY: 3,
      dataTransfer: {
        getData: (type: string) =>
          type === 'application/json'
            ? JSON.stringify({ type: 'bookmark', id: 'bm-99', ids: ['bm-99'] })
            : ''
      }
    });
    expect(onDropItemToFolder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'bookmark', id: 'bm-99' }),
      'root-space',
      2
    );

    // 3. Drop on middle zone (clientY = 17 of 34px) -> drops INSIDE folder-1
    onDropItemToFolder.mockClear();
    fireEvent.dragOver(folderRow, { clientY: 17, dataTransfer: { dropEffect: 'move' } });
    expect(folderRow.className).toContain('theme-drag-over-inside');
    fireEvent.drop(folderRow, {
      clientY: 17,
      dataTransfer: {
        getData: (type: string) =>
          type === 'application/json'
            ? JSON.stringify({ type: 'openTab', tabId: 88, url: 'https://react.dev' })
            : ''
      }
    });
    expect(onDropItemToFolder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'openTab', tabId: 88 }),
      'folder-1'
    );
  });

  it('prevents circular drops of an ancestor folder into its own descendant subfolder', () => {
    const onDropItemToFolder = vi.fn();
    const props = createBaseFolderProps({ onDropItemToFolder });

    render(<FolderNode {...props} />);
    const subfolderRow = screen.getByText('Design Docs').closest('[role="button"]')!;

    fireEvent.drop(subfolderRow, {
      dataTransfer: {
        getData: (type: string) =>
          type === 'application/json'
            ? JSON.stringify({ type: 'folder', id: 'folder-1', parentId: 'root-space', index: 0 })
            : ''
      }
    });

    expect(onDropItemToFolder).not.toHaveBeenCalled();
  });

  it('does not trigger folder rename when double-clicking the New subfolder hover button', () => {
    const onStartRename = vi.fn();
    const props = createBaseFolderProps({ onStartRename });
    const { container } = render(<FolderNode {...props} />);

    const newSubfolderBtn = container.querySelector('[data-tooltip="New subfolder"]') as HTMLElement;
    fireEvent.doubleClick(newSubfolderBtn);

    expect(onStartRename).not.toHaveBeenCalled();
  });

  it('falls back to activeDrag session on drop when dataTransfer JSON is empty and clears stuck drop indicators on Escape', () => {
    const onDropItemToFolder = vi.fn();
    const props = createBaseFolderProps({ onDropItemToFolder });
    render(<FolderNode {...props} />);

    const folderRow = screen.getByText('Engineering').closest('[role="button"]') as HTMLElement;

    // Hovering sets dropState, pressing Escape resets it immediately
    startDragSession({ type: 'openTab', tabId: 42, url: 'https://vite.dev', title: 'Vite' });
    fireEvent.dragOver(folderRow, { clientY: 16, dataTransfer: { dropEffect: 'move' } });
    expect(folderRow.className).toContain('theme-drag-over-inside');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(folderRow.className).not.toContain('theme-drag-over-inside');

    // Dropping with empty dataTransfer.getData succeeds via in-memory activeDrag fallback
    startDragSession({ type: 'openTab', tabId: 42, url: 'https://vite.dev', title: 'Vite' });
    fireEvent.drop(folderRow, {
      clientY: 16,
      dataTransfer: { getData: () => '' }
    });

    expect(onDropItemToFolder).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'openTab', tabId: 42, url: 'https://vite.dev' }),
      'folder-1'
    );
    endDragSession();
  });

  it('passes recursive: true on Alt+Click of folder row and opens direct folder links in background tabs on Middle-Click', () => {
    const onToggleCollapse = vi.fn();
    const onOpenInNewTab = vi.fn();
    const props = createBaseFolderProps({
      onToggleCollapse,
      onOpenInNewTab,
      node: {
        id: 'folder-1',
        title: 'Engineering',
        children: [
          { id: 'b-1', title: 'React Docs', url: 'https://react.dev' },
          { id: 'b-2', title: 'Vite Docs', url: 'https://vite.dev' },
          { id: 'b-scratch', title: 'Scratchpad Backup', url: 'https://arctic.local/scratchpad#x' },
          { id: 'sub-1', title: 'Subfolder', children: [] }
        ]
      }
    });

    render(<FolderNode {...props} />);
    const folderRow = screen.getByText('Engineering').closest('[role="button"]') as HTMLElement;

    fireEvent.click(folderRow, { altKey: true });
    expect(onToggleCollapse).toHaveBeenCalledWith('folder-1', { recursive: true });

    fireEvent(folderRow, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onOpenInNewTab).toHaveBeenCalledTimes(2);
    expect(onOpenInNewTab).toHaveBeenNthCalledWith(1, 'https://react.dev', { active: false });
    expect(onOpenInNewTab).toHaveBeenNthCalledWith(2, 'https://vite.dev', { active: false });
  });

  it('does not hijack Enter/Space on focused child buttons, prevents blur-save after Escape rename cancel, and closes empty subfolder form on blur', () => {
    const onToggleCollapse = vi.fn();
    const onRenameFolder = vi.fn();
    const onCreateFolder = vi.fn();
    const onOpenInNewTab = vi.fn();
    const props = createBaseFolderProps({
      onToggleCollapse,
      onRenameFolder,
      onCreateFolder,
      onOpenInNewTab,
      node: {
        id: 'folder-1',
        parentId: 'root-space',
        title: 'Engineering',
        children: [
          { id: 'b-js', title: 'Bookmarklet', url: 'javascript:alert(1)' },
          { id: 'b-ok', title: 'Docs', url: 'https://docs.example.com' }
        ]
      }
    });

    const { container } = render(<FolderNode {...props} />);

    // 1. Enter/Space on focused child "New subfolder" button must NOT toggle folder collapse
    const newSubfolderBtn = container.querySelector('[data-tooltip="New subfolder"]') as HTMLElement;
    fireEvent.keyDown(newSubfolderBtn, { key: 'Enter' });
    fireEvent.keyDown(newSubfolderBtn, { key: ' ' });
    expect(onToggleCollapse).not.toHaveBeenCalled();

    // 2. Empty subfolder input closes cleanly on outside blur
    fireEvent.click(newSubfolderBtn);
    const subInput = screen.getByPlaceholderText('Subfolder name...');
    fireEvent.blur(subInput, { relatedTarget: document.body });
    expect(screen.queryByPlaceholderText('Subfolder name...')).not.toBeInTheDocument();
    expect(onCreateFolder).not.toHaveBeenCalled();

    // 3. Inline rename cancelled with Escape (even if followed by blur) does NOT save cancelled title; IME Escape is ignored
    fireEvent.doubleClick(screen.getByText('Engineering'));
    const renameInput = screen.getByDisplayValue('Engineering');
    fireEvent.change(renameInput, { target: { value: 'Cancelled Name' } });
    fireEvent.keyDown(renameInput, { key: 'Escape', isComposing: true });
    expect(screen.getByDisplayValue('Cancelled Name')).toBeInTheDocument();

    fireEvent.keyDown(renameInput, { key: 'Escape', isComposing: false });
    fireEvent.blur(renameInput, { relatedTarget: document.body });
    expect(onRenameFolder).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    // 4. Middle-click skips javascript: bookmarklets
    const folderRow = screen.getByText('Engineering').closest('[role="button"]') as HTMLElement;
    fireEvent(folderRow, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(onOpenInNewTab).toHaveBeenCalledTimes(1);
    expect(onOpenInNewTab).toHaveBeenCalledWith('https://docs.example.com', { active: false });
  });
});
