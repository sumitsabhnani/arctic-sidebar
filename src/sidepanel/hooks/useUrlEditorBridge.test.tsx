import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockChrome } from '../../test/setup';
import { useUrlEditorBridge, type OpenUrlEditorDescriptor } from './useUrlEditorBridge';

interface BridgeHarnessApi {
  isUrlEditorOpen: boolean;
  sidebarSessionId: string | null;
  sidebarInitialUrl: string | null;
  canPromoteToCenterScreen: boolean;
  openUrlEditor: (desc: OpenUrlEditorDescriptor) => Promise<void>;
  promoteSidebarToCenterScreen: (draft: {
    value: string;
    selectionStart: number;
    selectionEnd: number;
  }) => void;
  handleSidebarCancel: () => void;
}

let latestApi: BridgeHarnessApi | null = null;

function BridgeHarness() {
  const bridge = useUrlEditorBridge({ theme: 'dark', colorTheme: 'glacier-blue' });
  latestApi = {
    isUrlEditorOpen: bridge.isUrlEditorOpen,
    sidebarSessionId: bridge.sidebarRequest?.sessionId ?? null,
    sidebarInitialUrl: bridge.sidebarRequest?.initialUrl ?? null,
    canPromoteToCenterScreen: bridge.canPromoteToCenterScreen,
    openUrlEditor: bridge.openUrlEditor,
    promoteSidebarToCenterScreen: bridge.promoteSidebarToCenterScreen,
    handleSidebarCancel: bridge.handleSidebarCancel
  };
  return <div>{bridge.renderFocusProxy()}</div>;
}

function makeDescriptor(overrides: Partial<OpenUrlEditorDescriptor> = {}): OpenUrlEditorDescriptor {
  return {
    mode: 'bookmark',
    badgeLabel: 'Saved URL',
    title: 'Docs',
    initialUrl: 'https://docs.example.com/guide',
    placeholder: 'https://example.com',
    allowSearchQuery: false,
    primaryActionLabel: 'Save',
    secondaryActionLabel: 'Save & Navigate',
    selectAllOnOpen: false,
    onSubmit: vi.fn(),
    ...overrides
  };
}

describe('useUrlEditorBridge', () => {
  beforeEach(() => {
    latestApi = null;
    mockChrome.permissions.contains.mockResolvedValue(true);
    mockChrome.permissions.request.mockResolvedValue(true);
    mockChrome.scripting.executeScript.mockResolvedValue([]);
  });

  it('opens center overlay with focus proxy, deduplicates identical sync IPCs, isolates multi-window tab activation, and closes remote overlay on unmount', async () => {
    vi.spyOn(mockChrome.tabs, 'query').mockResolvedValue([
      { id: 42, windowId: 1, active: true, url: 'https://docs.example.com/guide' } as chrome.tabs.Tab
    ]);
    const tabsSendSpy = vi
      .spyOn(mockChrome.tabs, 'sendMessage')
      .mockImplementation(async (_tabId: number, msg: unknown) => {
        const m = msg as { type?: string };
        if (m.type === 'ARCTIC_OPEN_URL_EDITOR') {
          return { ok: true, tabHasFocus: false };
        }
        return { ok: true };
      });

    const { unmount } = render(<BridgeHarness />);

    await act(async () => {
      await latestApi!.openUrlEditor(makeDescriptor());
    });

    expect(latestApi!.isUrlEditorOpen).toBe(true);
    expect(latestApi!.sidebarSessionId).toBeNull();
    const proxy = screen.getByTestId('url-editor-focus-proxy') as HTMLTextAreaElement;
    expect(proxy.value).toBe('https://docs.example.com/guide');

    // Clear initial mount sync and verify onChange + identical onSelect only sends ONE sync message
    tabsSendSpy.mockClear();
    fireEvent.change(proxy, {
      target: {
        value: 'https://docs.example.com/\r\nv2',
        selectionStart: 29,
        selectionEnd: 29
      }
    });
    fireEvent.select(proxy);

    const syncCalls = tabsSendSpy.mock.calls.filter(
      ([, payload]) => (payload as { type?: string })?.type === 'ARCTIC_SYNC_URL_EDITOR'
    );
    expect(syncCalls).toHaveLength(1);
    expect((syncCalls[0][1] as { payload: { value: string; selectionStart: number } }).payload).toEqual(
      expect.objectContaining({
        value: 'https://docs.example.com/v2',
        selectionStart: 27,
        selectionEnd: 27
      })
    );

    // Tab activation in ANOTHER window (windowId: 2) must NOT close Window 1's URL editor
    const activatedCalls = mockChrome.tabs.onActivated.addListener.mock.calls;
    const onActivatedListener = activatedCalls[activatedCalls.length - 1][0] as (
      info: chrome.tabs.TabActiveInfo
    ) => void;
    act(() => {
      onActivatedListener({ tabId: 99, windowId: 2 });
    });
    expect(latestApi!.isUrlEditorOpen).toBe(true);
    expect(screen.getByTestId('url-editor-focus-proxy')).toBeInTheDocument();

    // Unmounting Side Panel sends ARCTIC_CLOSE_URL_EDITOR so no dead dialog stays stranded on page
    tabsSendSpy.mockClear();
    unmount();
    expect(tabsSendSpy).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ type: 'ARCTIC_CLOSE_URL_EDITOR' })
    );
  });

  it('tears down remote session cleanly when the host tab reloads/navigates (status=loading)', async () => {
    vi.spyOn(mockChrome.tabs, 'query').mockResolvedValue([
      { id: 42, windowId: 1, active: true, url: 'https://docs.example.com/guide' } as chrome.tabs.Tab
    ]);
    (mockChrome.tabs.sendMessage as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      tabHasFocus: false
    });

    render(<BridgeHarness />);
    await act(async () => {
      await latestApi!.openUrlEditor(makeDescriptor());
    });
    expect(latestApi!.isUrlEditorOpen).toBe(true);

    const updatedCalls = mockChrome.tabs.onUpdated.addListener.mock.calls;
    const onUpdatedListener = updatedCalls[updatedCalls.length - 1][0] as (
      tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab
    ) => void;
    act(() => {
      onUpdatedListener(42, { status: 'loading' }, { id: 42, windowId: 1 } as chrome.tabs.Tab);
    });
    expect(latestApi!.isUrlEditorOpen).toBe(false);
    expect(screen.queryByTestId('url-editor-focus-proxy')).not.toBeInTheDocument();
  });

  it('prevents an older slow openUrlEditor call from clobbering a newer openUrlEditor session', async () => {
    let resolveFirstQuery!: (tabs: chrome.tabs.Tab[]) => void;
    const firstQueryPromise = new Promise<chrome.tabs.Tab[]>((res) => {
      resolveFirstQuery = res;
    });

    vi.spyOn(mockChrome.tabs, 'query')
      .mockImplementationOnce(() => firstQueryPromise)
      .mockResolvedValueOnce([
        { id: 10, windowId: 1, active: true, url: 'chrome://extensions' } as chrome.tabs.Tab
      ]);

    render(<BridgeHarness />);

    const firstOpen = latestApi!.openUrlEditor(
      makeDescriptor({ initialUrl: 'https://stale.example.com' })
    );
    const secondOpen = latestApi!.openUrlEditor(
      makeDescriptor({ initialUrl: 'https://fresh.example.com' })
    );

    await act(async () => {
      await secondOpen;
    });
    expect(latestApi!.sidebarInitialUrl).toBe('https://fresh.example.com');

    // Now let the older slow call finish -> must NOT overwrite fresh session
    await act(async () => {
      resolveFirstQuery([
        { id: 10, windowId: 1, active: true, url: 'chrome://extensions' } as chrome.tabs.Tab
      ]);
      await firstOpen;
    });
    expect(latestApi!.sidebarInitialUrl).toBe('https://fresh.example.com');
  });

  it('aborts promoteSidebarToCenterScreen if the sidebar modal was cancelled while awaiting permissions.request', async () => {
    mockChrome.permissions.contains.mockResolvedValue(false);
    let resolvePermRequest!: (granted: boolean) => void;
    mockChrome.permissions.request.mockImplementation(
      () =>
        new Promise<boolean>((res) => {
          resolvePermRequest = res;
        })
    );
    vi.spyOn(mockChrome.tabs, 'query').mockResolvedValue([
      { id: 55, windowId: 1, active: true, url: 'https://example.com' } as chrome.tabs.Tab
    ]);
    const sendSpy = (
      mockChrome.tabs.sendMessage as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ ok: true, tabHasFocus: false });

    render(<BridgeHarness />);
    await act(async () => {
      await latestApi!.openUrlEditor(makeDescriptor());
    });
    expect(latestApi!.canPromoteToCenterScreen).toBe(true);

    act(() => {
      latestApi!.promoteSidebarToCenterScreen({
        value: 'https://example.com/draft',
        selectionStart: 0,
        selectionEnd: 25
      });
      // User closes sidebar modal before answering Chrome's permission dialog
      latestApi!.handleSidebarCancel();
    });

    await act(async () => {
      resolvePermRequest(true);
      await Promise.resolve();
    });

    expect(latestApi!.isUrlEditorOpen).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('submits valid drafts locally or falls back to sidebar modal when remote proxy target becomes unreachable on Enter', async () => {
    const onSubmit = vi.fn();
    vi.spyOn(mockChrome.tabs, 'query').mockResolvedValue([
      { id: 77, windowId: 1, active: true, url: 'https://docs.example.com' } as chrome.tabs.Tab
    ]);
    vi.spyOn(mockChrome.tabs, 'sendMessage').mockImplementation(async (_tabId, msg) => {
      const m = msg as { type?: string };
      if (m.type === 'ARCTIC_OPEN_URL_EDITOR') {
        return { ok: true, tabHasFocus: false };
      }
      if (m.type === 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY') {
        return { ok: false };
      }
      return { ok: true };
    });

    render(<BridgeHarness />);
    await act(async () => {
      await latestApi!.openUrlEditor(makeDescriptor({ onSubmit }));
    });

    const proxy = screen.getByTestId('url-editor-focus-proxy') as HTMLTextAreaElement;
    fireEvent.change(proxy, {
      target: {
        value: 'docs.example.com/updated',
        selectionStart: 24,
        selectionEnd: 24
      }
    });

    await act(async () => {
      fireEvent.keyDown(proxy, { key: 'Enter' });
    });

    expect(onSubmit).toHaveBeenCalledWith('primary', 'https://docs.example.com/updated');
    expect(latestApi!.isUrlEditorOpen).toBe(false);

    // Invalid draft when remote overlay is unreachable falls back to visible Sidebar modal instead of trapping user
    await act(async () => {
      await latestApi!.openUrlEditor(makeDescriptor({ onSubmit }));
    });
    const proxy2 = screen.getByTestId('url-editor-focus-proxy') as HTMLTextAreaElement;
    fireEvent.change(proxy2, {
      target: { value: 'not a valid url', selectionStart: 15, selectionEnd: 15 }
    });
    await act(async () => {
      fireEvent.keyDown(proxy2, { key: 'Enter' });
    });
    expect(latestApi!.sidebarInitialUrl).toBe('not a valid url');
  });
});
