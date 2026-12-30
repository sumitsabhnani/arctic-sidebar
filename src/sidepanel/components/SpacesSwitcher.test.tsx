import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { SpacesSwitcher } from './SpacesSwitcher';
import type { SpaceItem } from '../../types';
import { endDragSession, startDragSession } from '../utils/dnd';

describe('SpacesSwitcher component', () => {
  const mockSpaces: SpaceItem[] = [
    { id: 'home', name: 'Home', folderId: '10', icon: 'home' },
    { id: 'work', name: 'Work', folderId: '11', icon: 'briefcase' },
    { id: 'personal', name: 'Personal', folderId: '12', icon: 'user' }
  ];

  const defaultProps = {
    spaces: mockSpaces,
    activeSpaceId: 'home',
    onSelectSpace: vi.fn(),
    onCreateSpace: vi.fn(),
    onRenameSpace: vi.fn(),
    onDeleteSpace: vi.fn(),
    onDropItemToSpace: vi.fn(),
    onOpenContextMenu: vi.fn()
  };

  it('renders all space tabs and marks the active space', () => {
    render(<SpacesSwitcher {...defaultProps} />);
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByText('Work')).toBeInTheDocument();
    expect(screen.getByText('Personal')).toBeInTheDocument();

    const homeBtn = screen.getByText('Home').closest('button');
    expect(homeBtn).toHaveClass('theme-active-card');
  });

  it('switches space on click', () => {
    render(<SpacesSwitcher {...defaultProps} />);
    const workBtn = screen.getByText('Work').closest('button')!;
    fireEvent.click(workBtn);

    expect(defaultProps.onSelectSpace).toHaveBeenCalledWith('work');
  });

  it('opens new space form, selects icon and submits new space', () => {
    render(<SpacesSwitcher {...defaultProps} />);
    const addBtn = screen.getByTitle('Add New Space');
    fireEvent.click(addBtn);

    const input = screen.getByPlaceholderText(/Space name/i);
    expect(input).toBeInTheDocument();

    // Select 'Dev' icon
    const devIconBtn = screen.getByTitle('Dev');
    fireEvent.click(devIconBtn);

    fireEvent.change(input, { target: { value: 'Study & Research' } });
    fireEvent.submit(input.closest('form')!);

    expect(defaultProps.onCreateSpace).toHaveBeenCalledWith('Study & Research', 'code');
  });

  it('triggers right-click context menu with rename and delete options for non-Home spaces, and omits delete for Home', () => {
    defaultProps.onOpenContextMenu.mockClear();
    render(<SpacesSwitcher {...defaultProps} />);
    const workBtn = screen.getByText('Work').closest('button')!;
    fireEvent.contextMenu(workBtn);

    expect(defaultProps.onOpenContextMenu).toHaveBeenCalled();
    const workMenuItems = defaultProps.onOpenContextMenu.mock.calls[0][1];
    expect(workMenuItems.some((item: { label: string }) => item.label.includes('Rename "Work"'))).toBe(true);
    expect(workMenuItems.some((item: { label: string }) => item.label.includes('Remove "Work" Space'))).toBe(true);

    defaultProps.onOpenContextMenu.mockClear();
    const homeBtn = screen.getByText('Home').closest('button')!;
    fireEvent.contextMenu(homeBtn);
    const homeMenuItems = defaultProps.onOpenContextMenu.mock.calls[0][1];
    expect(homeMenuItems.some((item: { label: string }) => item.label.includes('Rename "Home"'))).toBe(true);
    expect(homeMenuItems.some((item: { label: string }) => item.label.includes('Remove "Home" Space'))).toBe(false);
  });

  it('handles item drop onto a space tab', () => {
    render(<SpacesSwitcher {...defaultProps} />);
    const personalBtn = screen.getByText('Personal').closest('button')!;

    const dropData = JSON.stringify({ type: 'openTab', tabId: 42, url: 'https://example.com' });
    fireEvent.drop(personalBtn, {
      dataTransfer: {
        getData: (type: string) => (type === 'application/json' ? dropData : '')
      }
    });

    expect(defaultProps.onDropItemToSpace).toHaveBeenCalledWith(
      { type: 'openTab', tabId: 42, url: 'https://example.com' },
      '12'
    );
  });

  it('renders settings button and triggers onOpenSettings on click', () => {
    const onOpenSettings = vi.fn();
    render(<SpacesSwitcher {...defaultProps} onOpenSettings={onOpenSettings} />);
    const settingsBtn = screen.getByTitle('Settings & Appearance');
    expect(settingsBtn).toBeInTheDocument();
    expect(screen.queryByTestId('settings-whats-new-dot')).not.toBeInTheDocument();
    fireEvent.click(settingsBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("displays subtle unread dot and updated accessible label on Settings gear when unreadWhatsNewVersion is present", () => {
    const onOpenSettings = vi.fn();
    render(
      <SpacesSwitcher
        {...defaultProps}
        onOpenSettings={onOpenSettings}
        unreadWhatsNewVersion="2.8.1"
      />
    );
    expect(screen.getByTestId('settings-whats-new-dot')).toBeInTheDocument();
    const settingsBtn = screen.getByRole('button', {
      name: "What's New in v2.8.1 — Settings & Appearance"
    });
    expect(settingsBtn).toHaveAttribute('data-tooltip', "What's New in v2.8.1");
    fireEvent.click(settingsBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('renders memory saver feed information bar when showMemorySaverBar is true', () => {
    render(
      <SpacesSwitcher
        {...defaultProps}
        showMemorySaverBar={true}
        discardedTabsCount={4}
      />
    );
    expect(screen.getByText(/Memory Saver Active: ~300 MB freed/i)).toBeInTheDocument();
  });

  it('renders memory saver active with 0 MB freed when no tabs are sleeping', () => {
    render(
      <SpacesSwitcher
        {...defaultProps}
        showMemorySaverBar={true}
        discardedTabsCount={0}
      />
    );
    expect(screen.getByText('Memory Saver Active: ~0 MB freed')).toBeInTheDocument();
  });

  it('does not render memory saver strip when showMemorySaverBar is false', () => {
    render(
      <SpacesSwitcher
        {...defaultProps}
        showMemorySaverBar={false}
      />
    );
    expect(screen.queryByText(/Memory Saver Active/i)).not.toBeInTheDocument();
  });

  it('sets aria-current="page" on active space pill and skips no-op window.prompt renames', () => {
    const onRenameSpace = vi.fn();
    const onOpenContextMenu = vi.fn();
    render(
      <SpacesSwitcher
        {...defaultProps}
        onRenameSpace={onRenameSpace}
        onOpenContextMenu={onOpenContextMenu}
      />
    );

    const homeBtn = screen.getByText('Home').closest('button')!;
    const workBtn = screen.getByText('Work').closest('button')!;
    expect(homeBtn).toHaveAttribute('aria-current', 'page');
    expect(workBtn).not.toHaveAttribute('aria-current');

    const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue('Work');
    try {
      fireEvent.contextMenu(workBtn);
      const menuItems = onOpenContextMenu.mock.calls[0][1];
      const renameItem = menuItems.find((i: { label: string }) => i.label === 'Rename "Work"');
      renameItem.action();
      expect(onRenameSpace).not.toHaveBeenCalled();

      promptSpy.mockReturnValue('Engineering');
      renameItem.action();
      expect(onRenameSpace).toHaveBeenCalledWith('work', 'Engineering');
    } finally {
      promptSpy.mockRestore();
    }
  });

  it('resolves activeDrag fallback on drop, preserves external link copy dropEffect, and clears stuck hover state on Escape', () => {
    const onDropItemToSpace = vi.fn();
    render(<SpacesSwitcher {...defaultProps} onDropItemToSpace={onDropItemToSpace} />);
    const workBtn = screen.getByText('Work').closest('button')!;

    // External link drag (no active internal drag, effectAllowed = copyLink) sets dropEffect = 'copy'
    const extTransfer = { effectAllowed: 'copyLink', dropEffect: 'none' };
    fireEvent.dragOver(workBtn, { dataTransfer: extTransfer });
    expect(extTransfer.dropEffect).toBe('copy');
    expect(workBtn.className).toContain('theme-drag-over-inside');
    fireEvent.dragLeave(workBtn, { relatedTarget: document.body });
    expect(workBtn.className).not.toContain('theme-drag-over-inside');

    // Escape clears stuck drag-over highlight during an active drag session
    startDragSession({ type: 'openTab', tabId: 99, url: 'https://react.dev', title: 'React' });
    fireEvent.dragOver(workBtn, { dataTransfer: { effectAllowed: 'copyMove', dropEffect: 'none' } });
    expect(workBtn.className).toContain('theme-drag-over-inside');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(workBtn.className).not.toContain('theme-drag-over-inside');

    // Drop with empty dataTransfer JSON resolves via activeDrag session fallback before ending session
    startDragSession({ type: 'openTab', tabId: 99, url: 'https://react.dev', title: 'React' });
    fireEvent.drop(workBtn, {
      dataTransfer: { getData: () => '' }
    });
    expect(onDropItemToSpace).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'openTab', tabId: 99, url: 'https://react.dev' }),
      '11'
    );
    endDragSession();
  });

  it('ignores Escape during IME composition and stops Escape propagation when closing new space form', () => {
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <SpacesSwitcher {...defaultProps} />
      </div>
    );

    fireEvent.click(screen.getByTitle('Add New Space'));
    const input = screen.getByPlaceholderText(/Space name/i);

    // Escape during IME composition keeps form open
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(screen.getByPlaceholderText(/Space name/i)).toBeInTheDocument();

    // Normal Escape closes form and stops propagation to parent
    parentKeyDown.mockClear();
    fireEvent.keyDown(input, { key: 'Escape', isComposing: false });
    expect(screen.queryByPlaceholderText(/Space name/i)).not.toBeInTheDocument();
    expect(parentKeyDown).not.toHaveBeenCalled();
  });
});
