import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockChrome } from '../test/setup';
import type { UrlEditorRequest } from '../sidepanel/utils/urlEditor';

describe('urlEditorOverlay content script', () => {
  let messageListener: (
    msg: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
    sendResponse: (res?: unknown) => void
  ) => void;

  beforeEach(async () => {
    document.querySelectorAll('#arctic-url-editor-host').forEach((el) => el.remove());
    (mockChrome.runtime.onMessage.addListener as ReturnType<typeof vi.fn>).mockClear();
    vi.resetModules();
    await import('./urlEditorOverlay');
    const calls = (mockChrome.runtime.onMessage.addListener as ReturnType<typeof vi.fn>).mock.calls;
    messageListener = calls[calls.length - 1][0];
  });

  function sendToContentScript(msg: Record<string, unknown>): unknown {
    let capturedResponse: unknown;
    messageListener(msg, {} as chrome.runtime.MessageSender, (res: unknown) => {
      capturedResponse = res;
    });
    return capturedResponse;
  }

  function makeOverlayRequest(overrides: Partial<UrlEditorRequest> = {}): UrlEditorRequest {
    return {
      sessionId: 'overlay-sess-1',
      mode: 'bookmark',
      badgeLabel: 'Saved URL',
      title: 'Linear Issue',
      initialUrl: 'https://linear.app/team/issue/ARC-42?filter=assigned',
      placeholder: 'https://example.com',
      allowSearchQuery: false,
      primaryActionLabel: 'Save',
      secondaryActionLabel: 'Save & Navigate',
      selectAllOnOpen: false,
      themeMode: 'dark',
      isSoft: true,
      colorTheme: 'nordic-dusk',
      accentColor: '#88c0d0',
      ...overrides
    };
  }

  it('opens a Shadow DOM center-screen <dialog>, isolates keystrokes from the host page, syncs proxy input, and submits cleanly', () => {
    const sendMessageSpy = vi.spyOn(chrome.runtime, 'sendMessage');
    const hostPageKeySpy = vi.fn();
    document.addEventListener('keydown', hostPageKeySpy);

    try {
      vi.spyOn(window, 'focus').mockImplementation(() => {});
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);

      const openRes = sendToContentScript({
        type: 'ARCTIC_OPEN_URL_EDITOR',
        request: makeOverlayRequest()
      }) as { ok: boolean; tabHasFocus: boolean };

      expect(openRes).toEqual({ ok: true, tabHasFocus: false });

      const host = document.getElementById('arctic-url-editor-host') as HTMLElement;
      expect(host).toBeTruthy();
      expect(host.getAttribute('style') || '').not.toContain('all: initial');
      const shadow = host.shadowRoot!;
      const dialog = shadow.querySelector('dialog')!;
      expect(dialog.hasAttribute('open')).toBe(true);

      const textarea = shadow.querySelector('textarea.url-input') as HTMLTextAreaElement;
      expect(textarea.value).toBe('https://linear.app/team/issue/ARC-42?filter=assigned');

      // Mirror is visible while OS focus remains in Side Panel proxy
      const mirror = shadow.querySelector('.proxy-mirror') as HTMLElement;
      expect(mirror.style.display).toBe('block');

      // Sync updated draft from Side Panel focus proxy
      sendToContentScript({
        type: 'ARCTIC_SYNC_URL_EDITOR',
        payload: {
          sessionId: 'overlay-sess-1',
          value: 'https://linear.app/team/issue/ARC-99?filter=all',
          selectionStart: 0,
          selectionEnd: 47,
          proxyActive: true
        }
      });
      expect(textarea.value).toBe('https://linear.app/team/issue/ARC-99?filter=all');
      expect(mirror.querySelector('mark.proxy-selection')?.textContent).toBe(
        'https://linear.app/team/issue/ARC-99?filter=all'
      );

      // Keystrokes inside Shadow DOM do not leak to host page shortcut listeners
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', bubbles: true, composed: true })
      );
      expect(hostPageKeySpy).not.toHaveBeenCalled();

      // Submit from proxy dispatches ARCTIC_URL_EDITOR_EVENT and removes overlay host
      const submitRes = sendToContentScript({
        type: 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY',
        sessionId: 'overlay-sess-1',
        action: 'primary',
        value: 'linear.app/team/issue/ARC-100'
      }) as { ok: boolean; submitted: boolean; value: string };

      expect(submitRes).toEqual({
        ok: true,
        submitted: true,
        value: 'https://linear.app/team/issue/ARC-100'
      });
      expect(sendMessageSpy).toHaveBeenCalledWith({
        type: 'ARCTIC_URL_EDITOR_EVENT',
        sessionId: 'overlay-sess-1',
        event: 'submitted',
        action: 'primary',
        value: 'https://linear.app/team/issue/ARC-100'
      });
      expect(document.getElementById('arctic-url-editor-host')).toBeNull();
    } finally {
      document.removeEventListener('keydown', hostPageKeySpy);
    }
  });

  it('supports bare domains/localhost/IPv6 with ports & queries and blocks obfuscated javascript: schemes', () => {
    vi.spyOn(window, 'focus').mockImplementation(() => {});
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);

    sendToContentScript({
      type: 'ARCTIC_OPEN_URL_EDITOR',
      request: makeOverlayRequest({ initialUrl: 'staging.internal.dev:8443?env=qa#top' })
    });

    const host = document.getElementById('arctic-url-editor-host')!;
    const shadow = host.shadowRoot!;
    const paramsBtn = shadow.querySelector('.ghost-pill-btn') as HTMLButtonElement;
    expect(paramsBtn.style.display).toBe('inline-flex');
    expect(paramsBtn.textContent).toContain('Params (1)');

    // Rejects obfuscated java\tscript: scheme
    const blockedRes = sendToContentScript({
      type: 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY',
      sessionId: 'overlay-sess-1',
      action: 'primary',
      value: 'java\tscript:alert(1)'
    }) as { ok: boolean; submitted: boolean; error?: string };
    expect(blockedRes.submitted).toBe(false);
    expect(blockedRes.error).toBe('Unsupported URL scheme.');

    // Accepts bare domain with custom port + query
    const validRes = sendToContentScript({
      type: 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY',
      sessionId: 'overlay-sess-1',
      action: 'primary',
      value: 'staging.internal.dev:8443?env=prod'
    }) as { ok: boolean; submitted: boolean; value?: string };
    expect(validRes).toEqual({
      ok: true,
      submitted: true,
      value: 'https://staging.internal.dev:8443?env=prod'
    });
  });

  it('isolates clipboard/input events from host page, dismisses on Escape (ignoring IME), and preserves param focus on window focus', () => {
    const sendMessageSpy = vi.spyOn(chrome.runtime, 'sendMessage');
    const hostClipboardSpy = vi.fn();
    document.addEventListener('paste', hostClipboardSpy);
    document.addEventListener('copy', hostClipboardSpy);
    document.addEventListener('input', hostClipboardSpy);

    try {
      vi.spyOn(window, 'focus').mockImplementation(() => {});
      const hasFocusSpy = vi.spyOn(document, 'hasFocus').mockReturnValue(false);

      sendToContentScript({
        type: 'ARCTIC_OPEN_URL_EDITOR',
        request: makeOverlayRequest({
          initialUrl: 'https://docs.example.com/v1?env=dev',
          liveTabUrl: 'https://docs.example.com/v2?env=staging',
          accentColor: '#fff; } .card { display: none',
          faviconDataUrl: 'https://tracker.invalid/icon.png'
        })
      });

      const host = document.getElementById('arctic-url-editor-host')!;
      const shadow = host.shadowRoot!;
      const styleText = shadow.querySelector('style')!.textContent || '';
      expect(styleText).not.toContain('.card { display: none');
      expect(shadow.querySelector('img.site-favicon')).toBeNull();

      const textarea = shadow.querySelector('textarea.url-input') as HTMLTextAreaElement;

      // Composed copy, paste, and input events inside Shadow DOM must not leak to document
      textarea.dispatchEvent(new Event('copy', { bubbles: true, composed: true }));
      textarea.dispatchEvent(new Event('paste', { bubbles: true, composed: true }));
      textarea.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      expect(hostClipboardSpy).not.toHaveBeenCalled();

      // Clicking "Use Current URL" updates value and hides the live-url banner
      const banner = shadow.querySelector('.live-url-banner') as HTMLElement;
      expect(banner.style.display).toBe('flex');
      const useLiveBtn = shadow.querySelector('.live-url-btn') as HTMLButtonElement;
      hasFocusSpy.mockReturnValue(true);
      useLiveBtn.click();
      expect(textarea.value).toBe('https://docs.example.com/v2?env=staging');
      expect(banner.style.display).toBe('none');

      // Open Params editor, focus param key input, and verify window focus does not yank focus back to textarea
      const paramsBtn = shadow.querySelector('.ghost-pill-btn') as HTMLButtonElement;
      paramsBtn.click();
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      const keyInput = shadow.querySelector('input.param-key') as HTMLInputElement;
      keyInput.focus();
      const textareaFocusSpy = vi.spyOn(textarea, 'focus');
      window.dispatchEvent(new Event('focus'));
      expect(textareaFocusSpy).not.toHaveBeenCalled();

      // IME Enter inside parameter input does not submit
      keyInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: true,
          keyCode: 229,
          bubbles: true
        })
      );
      expect(document.getElementById('arctic-url-editor-host')).toBeTruthy();

      // IME Escape does not close dialog, whereas clean Escape closes and emits cancelled
      const dialog = shadow.querySelector('dialog')!;
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          isComposing: true,
          keyCode: 229,
          bubbles: true
        })
      );
      expect(document.getElementById('arctic-url-editor-host')).toBeTruthy();

      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(document.getElementById('arctic-url-editor-host')).toBeNull();
      expect(sendMessageSpy).toHaveBeenCalledWith({
        type: 'ARCTIC_URL_EDITOR_EVENT',
        sessionId: 'overlay-sess-1',
        event: 'cancelled'
      });
    } finally {
      document.removeEventListener('paste', hostClipboardSpy);
      document.removeEventListener('copy', hostClipboardSpy);
      document.removeEventListener('input', hostClipboardSpy);
    }
  });
});
