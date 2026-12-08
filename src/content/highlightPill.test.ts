import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mockChrome } from '../test/setup';

describe('highlightPill content script (on-page floating selection pill)', () => {
  let capturedShadowRoots: ShadowRoot[] = [];
  const origAttachShadow = Element.prototype.attachShadow;

  beforeEach(() => {
    capturedShadowRoots = [];
    vi.resetModules();
    document.body.innerHTML = '';
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      const root = origAttachShadow.call(this, { ...init, mode: 'open' });
      capturedShadowRoots.push(root);
      return root;
    };
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined)
      }
    });
  });

  afterEach(() => {
    const win = window as Window & { __arcticHighlightPillCleanup?: () => void };
    if (typeof win.__arcticHighlightPillCleanup === 'function') {
      win.__arcticHighlightPillCleanup();
      delete win.__arcticHighlightPillCleanup;
    }
    window.getSelection()?.removeAllRanges();
    Element.prototype.attachShadow = origAttachShadow;
    document.getElementById('arctic-highlight-pill-host')?.remove();
  });

  it('mounts floating pill when text is selected on page, copies #:~:text= link, and saves highlight to active Space', async () => {
    mockChrome.__setLocalStorage({
      highlightPillEnabled: true,
      theme: 'dark'
    });

    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string };
        if (m?.type === 'SAVE_HIGHLIGHT_BOOKMARK') {
          sendResponse({ ok: true, bookmarkId: 'bm-hl-1', spaceName: 'Work' });
        }
      }
    );

    await import('./highlightPill');
    await new Promise((r) => setTimeout(r, 10));

    // Initially 0 DOM footprint when nothing is selected
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();

    // Select text inside an article paragraph
    const p = document.createElement('p');
    p.textContent = 'Arc lets you share a deep link to any highlighted quote.';
    document.body.appendChild(p);

    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 200, clientY: 140 })
    );
    await new Promise((r) => setTimeout(r, 25));

    const host = document.getElementById('arctic-highlight-pill-host');
    expect(host).not.toBeNull();
    expect(capturedShadowRoots.length).toBe(1);

    const actionBtn = capturedShadowRoots[0].querySelector(
      'button.arctic-hl-action-btn'
    ) as HTMLButtonElement;
    const copyTextBtn = capturedShadowRoots[0].querySelector(
      'button.arctic-hl-copy-text-btn'
    ) as HTMLButtonElement;
    const copyBtn = capturedShadowRoots[0].querySelector(
      'button.arctic-hl-copy-btn'
    ) as HTMLButtonElement;
    const saveBtn = capturedShadowRoots[0].querySelector(
      'button.arctic-hl-save-btn'
    ) as HTMLButtonElement;
    expect(actionBtn).not.toBeNull();
    expect(actionBtn.getAttribute('data-action')).toBe('search-web');
    expect(actionBtn.textContent).toContain('Search Web');
    expect(copyTextBtn).not.toBeNull();
    expect(copyTextBtn.textContent).toContain('Copy Text');
    expect(copyBtn).not.toBeNull();
    expect(saveBtn).not.toBeNull();

    // Verify default left-to-right toolbar button order:
    // 1. Copy Text, 2. Copy Link, 3. Search Web, 4. Save Highlight, 5. Translate
    const orderedPillButtons = Array.from(
      capturedShadowRoots[0].querySelectorAll('.arctic-hl-pill > button.arctic-hl-btn')
    ).map((b) => b.textContent);
    expect(orderedPillButtons).toEqual([
      'Copy Text',
      'Copy Link',
      'Search Web',
      'Save Highlight',
      'Translate'
    ]);

    // 1. Click "Copy Text" -> writes raw selected text to clipboard and shows "Copied Text!"
    copyTextBtn.click();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'Arc lets you share a deep link to any highlighted quote.'
    );
    expect(copyTextBtn.textContent).toContain('Copied Text!');

    // 2. Click "Copy Link" -> writes #:~:text=... URL to clipboard and shows "Copied Link!"
    copyBtn.click();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining(
        '#:~:text=Arc%20lets%20you%20share%20a%20deep%20link%20to%20any%20highlighted%20quote.'
      )
    );
    expect(copyBtn.textContent).toContain('Copied Link!');

    // 3. Click "Save Highlight" -> sends SAVE_HIGHLIGHT_BOOKMARK and shows "Saved to Work!"
    mockChrome.runtime.sendMessage.mockClear();
    saveBtn.click();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'SAVE_HIGHLIGHT_BOOKMARK',
        quote: 'Arc lets you share a deep link to any highlighted quote.',
        url: expect.stringContaining('#:~:text=')
      }),
      expect.any(Function)
    );
    expect(saveBtn.textContent).toContain('Saved to Work!');

    // Pressing Escape dismisses the pill immediately
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();
  });

  it('ignores selections inside editable inputs/textareas and unmounts on ARCTIC_REMOVE_HIGHLIGHT_PILL', async () => {
    mockChrome.__setLocalStorage({ highlightPillEnabled: true });
    await import('./highlightPill');
    await new Promise((r) => setTimeout(r, 10));

    const input = document.createElement('input');
    input.value = 'Text inside an input field';
    document.body.appendChild(input);
    input.focus();

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));

    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();
    input.remove();

    // Select normal paragraph text -> mounts pill
    const p = document.createElement('p');
    p.textContent = 'Valid article quote selection';
    document.body.appendChild(p);
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 25));
    expect(document.getElementById('arctic-highlight-pill-host')).not.toBeNull();

    // Receiving ARCTIC_REMOVE_HIGHLIGHT_PILL unmounts pill
    chrome.runtime.sendMessage({ type: 'ARCTIC_REMOVE_HIGHLIGHT_PILL' });
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();
  });

  it('automatically scrolls to and highlights #:~:text= passage on page load or hashchange', async () => {
    const p = document.createElement('p');
    p.textContent = 'Deep linked passage that should be highlighted on load.';
    document.body.appendChild(p);

    const origHref = window.location.href;
    window.history.replaceState(
      null,
      '',
      '#:~:text=Deep%20linked%20passage%20that%20should%20be%20highlighted'
    );

    try {
      await import('./highlightPill');
      await new Promise((r) => setTimeout(r, 15));

      const mark = p.querySelector('mark[data-arctic-highlight="true"]');
      expect(mark).not.toBeNull();
      expect(mark?.textContent).toBe('Deep linked passage that should be highlighted');
    } finally {
      window.history.replaceState(null, '', origHref);
    }
  });

  it('shows Open Link when selected text is a URL/domain or inline anchor link, and Search Web for regular text or code identifiers', async () => {
    mockChrome.__setLocalStorage({ highlightPillEnabled: true, theme: 'dark' });
    await import('./highlightPill');
    await new Promise((r) => setTimeout(r, 10));

    const selectElementContents = async (el: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 180, clientY: 120 })
      );
      await new Promise((r) => setTimeout(r, 25));
    };

    // 1. Plain-text URL wrapped in parentheses + punctuation -> shows Open Link & preserves balanced URL parens
    const urlSpan = document.createElement('span');
    urlSpan.textContent = '(https://en.wikipedia.org/wiki/Rust_(programming_language)).';
    document.body.appendChild(urlSpan);
    await selectElementContents(urlSpan);

    let root = capturedShadowRoots[capturedShadowRoots.length - 1];
    let actionBtn = root.querySelector('button.arctic-hl-action-btn') as HTMLButtonElement;
    expect(actionBtn.getAttribute('data-action')).toBe('open-link');
    expect(actionBtn.textContent).toContain('Open Link');

    mockChrome.runtime.sendMessage.mockClear();
    actionBtn.click();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      {
        type: 'OPEN_SELECTED_LINK',
        url: 'https://en.wikipedia.org/wiki/Rust_(programming_language)'
      },
      expect.any(Function)
    );
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();

    // 2. Unschemed domain with path -> shows Open Link with https://
    const domainSpan = document.createElement('span');
    domainSpan.textContent = 'github.com/vitejs/vite';
    document.body.appendChild(domainSpan);
    await selectElementContents(domainSpan);

    root = capturedShadowRoots[capturedShadowRoots.length - 1];
    actionBtn = root.querySelector('button.arctic-hl-action-btn') as HTMLButtonElement;
    expect(actionBtn.getAttribute('data-action')).toBe('open-link');

    mockChrome.runtime.sendMessage.mockClear();
    actionBtn.click();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      {
        type: 'OPEN_SELECTED_LINK',
        url: 'https://github.com/vitejs/vite'
      },
      expect.any(Function)
    );

    // 3. Inline <a href="..."> anchor text -> shows Open Link resolving anchor href
    const linkEl = document.createElement('a');
    linkEl.href = 'https://docs.example.com/getting-started';
    linkEl.textContent = 'Read Getting Started';
    document.body.appendChild(linkEl);
    await selectElementContents(linkEl);

    root = capturedShadowRoots[capturedShadowRoots.length - 1];
    actionBtn = root.querySelector('button.arctic-hl-action-btn') as HTMLButtonElement;
    expect(actionBtn.getAttribute('data-action')).toBe('open-link');

    mockChrome.runtime.sendMessage.mockClear();
    actionBtn.click();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      {
        type: 'OPEN_SELECTED_LINK',
        url: 'https://docs.example.com/getting-started'
      },
      expect.any(Function)
    );

    // 4. Code identifier / filename like "App.tsx" or plain phrase -> shows Search Web (not false-positive link)
    const codeSpan = document.createElement('span');
    codeSpan.textContent = 'App.tsx';
    document.body.appendChild(codeSpan);
    await selectElementContents(codeSpan);

    root = capturedShadowRoots[capturedShadowRoots.length - 1];
    actionBtn = root.querySelector('button.arctic-hl-action-btn') as HTMLButtonElement;
    expect(actionBtn.getAttribute('data-action')).toBe('search-web');
    expect(actionBtn.textContent).toContain('Search Web');

    mockChrome.runtime.sendMessage.mockClear();
    actionBtn.click();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      {
        type: 'SEARCH_SELECTED_TEXT',
        query: 'App.tsx'
      },
      expect.any(Function)
    );
  });

  it('Copy Link highlights the selected range in-place without mutating DOM or scrolling to an earlier duplicate', async () => {
    mockChrome.__setLocalStorage({ highlightPillEnabled: true, theme: 'dark' });
    const setHighlightSpy = vi.fn();
    const origCSS = (window as unknown as { CSS?: unknown }).CSS;
    const origHighlight = (window as unknown as { Highlight?: unknown }).Highlight;
    (window as unknown as { CSS: unknown }).CSS = {
      highlights: { set: setHighlightSpy }
    };
    (window as unknown as { Highlight: unknown }).Highlight = class MockHighlight {
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    };

    try {
      await import('./highlightPill');
      await new Promise((r) => setTimeout(r, 10));

      const firstPara = document.createElement('p');
      const firstScrollSpy = vi.fn();
      firstPara.scrollIntoView = firstScrollSpy;
      firstPara.textContent = 'Repeated phrase in document.';

      const secondPara = document.createElement('p');
      const secondScrollSpy = vi.fn();
      secondPara.scrollIntoView = secondScrollSpy;
      secondPara.textContent = 'Repeated phrase in document.';
      document.body.appendChild(firstPara);
      document.body.appendChild(secondPara);

      // Select the SECOND occurrence
      const range = document.createRange();
      range.selectNodeContents(secondPara);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      document.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 200, clientY: 160 })
      );
      await new Promise((r) => setTimeout(r, 25));

      const root = capturedShadowRoots[capturedShadowRoots.length - 1];
      const copyBtn = root.querySelector('button.arctic-hl-copy-btn') as HTMLButtonElement;
      copyBtn.click();

      // Zero <mark> elements inserted, zero scroll jumps to firstPara, and CSS.highlights receives secondPara's range
      expect(document.querySelectorAll('mark[data-arctic-highlight="true"]').length).toBe(0);
      expect(firstScrollSpy).not.toHaveBeenCalled();
      expect(secondScrollSpy).not.toHaveBeenCalled();
      expect(setHighlightSpy).toHaveBeenCalledTimes(1);
      const passedHighlight = setHighlightSpy.mock.calls[0][1] as { ranges: Range[] };
      expect(passedHighlight.ranges[0].startContainer.parentElement === secondPara || passedHighlight.ranges[0].startContainer === secondPara).toBe(true);
    } finally {
      (window as unknown as { CSS?: unknown }).CSS = origCSS;
      (window as unknown as { Highlight?: unknown }).Highlight = origHighlight;
    }
  });

  it('escapes HTML in spaceName, preserves selection on clipboard fallback, detaches listeners on remove, and ignores initial nav entry on hashchange', async () => {
    mockChrome.__setLocalStorage({ highlightPillEnabled: true, theme: 'dark' });

    // Simulate page originally loaded with a #:~:text= navigation entry that Chromium stripped from location.href
    const getEntriesSpy = vi
      .spyOn(performance, 'getEntriesByType')
      .mockImplementation((type: string) => {
        if (type === 'navigation') {
          return [
            { name: 'https://example.com/#/home:~:text=Initial%20boot%20quote' } as unknown as PerformanceEntry
          ];
        }
        return [];
      });

    const bootPara = document.createElement('p');
    bootPara.textContent = 'Initial boot quote in SPA.';
    document.body.appendChild(bootPara);
    const origScrollIntoView = Element.prototype.scrollIntoView;
    const bootScrollSpy = vi.fn();
    Element.prototype.scrollIntoView = bootScrollSpy;

    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string };
        if (m?.type === 'SAVE_HIGHLIGHT_BOOKMARK') {
          sendResponse({
            ok: true,
            bookmarkId: 'bm-xss',
            spaceName: '<img src=x onerror=alert(1)>'
          });
        }
      }
    );

    try {
      await import('./highlightPill');
      await new Promise((r) => setTimeout(r, 15));

      // Initial load used the navigation fallback once
      expect(bootScrollSpy).toHaveBeenCalledTimes(1);
      bootScrollSpy.mockClear();

      // Hash-route navigation must NOT fall back to initial navigation entry or re-scroll
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      expect(bootScrollSpy).not.toHaveBeenCalled();

      // Select text and test Save button XSS safety + clipboard fallback selection preservation
      const quotePara = document.createElement('p');
      quotePara.textContent = 'Safe selection text for fallback and XSS check.';
      document.body.appendChild(quotePara);

      const range = document.createRange();
      range.selectNodeContents(quotePara);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 25));

      const root = capturedShadowRoots[capturedShadowRoots.length - 1];
      const saveBtn = root.querySelector('button.arctic-hl-save-btn') as HTMLButtonElement;
      saveBtn.click();

      expect(saveBtn.querySelector('img')).toBeNull();
      expect(saveBtn.textContent).toBe('Saved to <img src=x onerror=alert(1)>!');

      // Force clipboard.writeText to reject and execCommand('copy') to fail -> reverts Copied Text! and keeps selection
      Object.assign(navigator, {
        clipboard: {
          writeText: vi.fn().mockRejectedValueOnce(new Error('Clipboard denied'))
        }
      });
      const origExecCommand = document.execCommand;
      document.execCommand = vi.fn().mockReturnValue(false);

      const copyTextBtn = root.querySelector('button.arctic-hl-copy-text-btn') as HTMLButtonElement;
      copyTextBtn.click();
      await new Promise((r) => setTimeout(r, 10));

      expect(copyTextBtn.getAttribute('data-success')).toBeNull();
      expect(copyTextBtn.textContent).toBe('Copy Text');
      expect(window.getSelection()?.toString()).toBe(
        'Safe selection text for fallback and XSS check.'
      );
      document.execCommand = origExecCommand;

      // ARCTIC_REMOVE_HIGHLIGHT_PILL detaches host-page selection listeners until re-enabled
      chrome.runtime.sendMessage({ type: 'ARCTIC_REMOVE_HIGHLIGHT_PILL' });
      expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();

      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 25));
      expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView;
      getEntriesSpy.mockRestore();
    }
  });

  it('opens Google Translate popup from selection pill, auto-detects source/target languages, supports target language switching, copies translation, and handles retry/open in Google Translate', async () => {
    mockChrome.__setLocalStorage({
      highlightPillEnabled: true,
      theme: 'dark'
    });

    let shouldFailNext = false;
    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as {
          type?: string;
          text?: string;
          targetLang?: string;
          pageLanguage?: string;
        };
        if (m?.type === 'TRANSLATE_SELECTED_TEXT') {
          if (shouldFailNext) {
            shouldFailNext = false;
            sendResponse({
              ok: false,
              targetLang: 'en',
              preferredLanguages: ['en', 'de'],
              error: 'Network offline'
            });
            return;
          }
          if (m.targetLang === 'es') {
            sendResponse({
              ok: true,
              translatedText: 'Buenos días a todos',
              detectedSourceLang: 'de',
              targetLang: 'es',
              preferredLanguages: ['en', 'de'],
              googleTranslateUrl:
                'https://translate.google.com/?sl=de&tl=es&text=Guten%20Morgen%20zusammen&op=translate'
            });
            return;
          }
          sendResponse({
            ok: true,
            translatedText: 'Good morning everyone <script>alert(1)</script>',
            detectedSourceLang: 'de',
            targetLang: 'en',
            preferredLanguages: ['en', 'de'],
            dictionary: [{ pos: 'phrase', terms: ['good morning all', 'hello everyone'] }],
            googleTranslateUrl:
              'https://translate.google.com/?sl=de&tl=en&text=Guten%20Morgen%20zusammen&op=translate'
          });
        }
      }
    );

    await import('./highlightPill');
    await new Promise((r) => setTimeout(r, 10));

    const article = document.createElement('article');
    article.setAttribute('lang', 'de-DE');
    const p = document.createElement('p');
    p.textContent = 'Guten Morgen zusammen';
    article.appendChild(p);
    document.body.appendChild(article);

    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 240, clientY: 160 })
    );
    await new Promise((r) => setTimeout(r, 25));

    const root = capturedShadowRoots[capturedShadowRoots.length - 1];
    const translateBtn = root.querySelector(
      'button.arctic-hl-translate-btn'
    ) as HTMLButtonElement;
    expect(translateBtn).not.toBeNull();
    expect(translateBtn.textContent).toContain('Translate');
    expect(translateBtn.getAttribute('aria-expanded')).toBe('false');

    // 1. Click Translate -> opens popup, sends TRANSLATE_SELECTED_TEXT with auto target & pageLanguage
    mockChrome.runtime.sendMessage.mockClear();
    translateBtn.click();

    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'TRANSLATE_SELECTED_TEXT',
        text: 'Guten Morgen zusammen',
        targetLang: 'auto',
        pageLanguage: 'de-DE'
      }),
      expect.any(Function)
    );

    const popup = root.querySelector('.arctic-hl-translate-popup') as HTMLDivElement;
    expect(popup).not.toBeNull();
    expect(translateBtn.getAttribute('aria-expanded')).toBe('true');
    expect(translateBtn.getAttribute('data-active')).toBe('true');

    // Displays detected source language ("German"), auto-selected target ("en"), XSS-safe translated text, and dictionary terms
    const sourceLangEl = popup.querySelector('.arctic-hl-source-lang') as HTMLSpanElement;
    const targetSelect = popup.querySelector('.arctic-hl-target-select') as HTMLSelectElement;
    const translatedTextEl = popup.querySelector('.arctic-hl-translated-text') as HTMLDivElement;
    expect(sourceLangEl.textContent).toBe('German');
    expect(targetSelect.value).toBe('en');
    // User's Chrome preferred languages ('en', 'de') appear at the very top of the dropdown
    expect(targetSelect.options[0].value).toBe('en');
    expect(targetSelect.options[1].value).toBe('de');
    expect(translatedTextEl.querySelector('script')).toBeNull();
    expect(translatedTextEl.textContent).toBe(
      'Good morning everyone <script>alert(1)</script>'
    );
    expect(popup.querySelector('.arctic-hl-dict-terms')?.textContent).toContain(
      'good morning all'
    );

    // Scrolling while popup is open does NOT unmount the popup
    window.dispatchEvent(new Event('scroll'));
    expect(root.querySelector('.arctic-hl-translate-popup')).not.toBeNull();

    // 2. Copy translation inside popup -> writes translated text to clipboard and keeps popup open
    const popupCopyBtn = popup.querySelector(
      'button.arctic-hl-copy-trans-btn'
    ) as HTMLButtonElement;
    popupCopyBtn.click();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'Good morning everyone <script>alert(1)</script>'
    );
    expect(popupCopyBtn.textContent).toContain('Copied!');
    expect(root.querySelector('.arctic-hl-translate-popup')).not.toBeNull();

    // 3. Switch target language in dropdown to Spanish ('es') -> re-translates in place (with error + Retry check)
    shouldFailNext = true;
    targetSelect.value = 'es';
    targetSelect.dispatchEvent(new Event('change', { bubbles: true }));

    const retryBtn = popup.querySelector('button.arctic-hl-retry-btn') as HTMLButtonElement;
    expect(retryBtn).not.toBeNull();
    expect(popup.textContent).toContain('Network offline');

    // Click Retry -> succeeds and updates translated text to Spanish
    retryBtn.click();
    expect(popup.querySelector('.arctic-hl-translated-text')?.textContent).toBe(
      'Buenos días a todos'
    );
    expect(targetSelect.value).toBe('es');

    // 4. Close button ('×') closes popup while keeping the selection pill available
    const closeBtn = popup.querySelector('button.arctic-hl-popup-close') as HTMLButtonElement;
    closeBtn.click();
    expect(root.querySelector('.arctic-hl-translate-popup')).toBeNull();
    expect(translateBtn.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById('arctic-highlight-pill-host')).not.toBeNull();

    // Re-opening hits session cache for instant display, and clicking "Google Translate" opens full web view
    translateBtn.click();
    const reopenedPopup = root.querySelector('.arctic-hl-translate-popup') as HTMLDivElement;
    expect(reopenedPopup).not.toBeNull();
    const openGtBtn = reopenedPopup.querySelector(
      'button.arctic-hl-open-gt-btn'
    ) as HTMLButtonElement;
    mockChrome.runtime.sendMessage.mockClear();
    openGtBtn.click();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      {
        type: 'OPEN_SELECTED_LINK',
        url: 'https://translate.google.com/?sl=de&tl=en&text=Guten%20Morgen%20zusammen&op=translate'
      },
      expect.any(Function)
    );
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();
  });

  it('filters visible buttons and dividers dynamically based on highlightPillActions and unmounts when zero buttons are selected', async () => {
    mockChrome.__setLocalStorage({
      highlightPillEnabled: true,
      highlightPillActions: {
        searchOrOpenLink: false,
        translate: true,
        copyText: false,
        copyLink: false,
        saveHighlight: true
      },
      theme: 'dark'
    });

    mockChrome.runtime.onMessage.addListener(
      (
        msg: unknown,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (resp?: unknown) => void
      ) => {
        const m = msg as { type?: string };
        if (m?.type === 'TRANSLATE_SELECTED_TEXT') {
          sendResponse({
            ok: true,
            translatedText: 'Hello world',
            detectedSourceLang: 'fr',
            targetLang: 'en',
            preferredLanguages: ['en']
          });
        }
      }
    );

    await import('./highlightPill');
    await new Promise((r) => setTimeout(r, 10));

    const p = document.createElement('p');
    p.textContent = 'Bonjour tout le monde';
    document.body.appendChild(p);

    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 200, clientY: 140 })
    );
    await new Promise((r) => setTimeout(r, 25));

    const root = capturedShadowRoots[capturedShadowRoots.length - 1];
    const getVisibleButtons = () =>
      Array.from(root.querySelectorAll('button.arctic-hl-btn')).filter(
        (b) => !(b as HTMLButtonElement).hidden && (b as HTMLButtonElement).closest('.arctic-hl-pill')
      ) as HTMLButtonElement[];
    const getVisibleSeps = () =>
      Array.from(root.querySelectorAll('.arctic-hl-sep')).filter(
        (s) => !(s as HTMLDivElement).hidden
      ) as HTMLDivElement[];

    // Only Save Highlight + Translate visible -> 2 buttons in configured order and strictly 1 divider between them
    expect(getVisibleButtons().map((b) => b.textContent)).toEqual(['Save Highlight', 'Translate']);
    expect(getVisibleSeps()).toHaveLength(1);

    // Open Translate popup, then live-update storage to disable Translate and leave only Copy Text
    const translateBtn = root.querySelector('button.arctic-hl-translate-btn') as HTMLButtonElement;
    translateBtn.click();
    expect(root.querySelector('.arctic-hl-translate-popup')).not.toBeNull();

    await chrome.storage.local.set({
      highlightPillActions: {
        searchOrOpenLink: false,
        translate: false,
        copyText: true,
        copyLink: false,
        saveHighlight: false
      }
    });

    // Translate popup closes automatically, only Copy Text remains with 0 dividers
    expect(root.querySelector('.arctic-hl-translate-popup')).toBeNull();
    expect(getVisibleButtons().map((b) => b.textContent)).toEqual(['Copy Text']);
    expect(getVisibleSeps()).toHaveLength(0);

    // Unchecking all 5 buttons unmounts the pill cleanly and prevents empty ghost pill on selection
    await chrome.storage.local.set({
      highlightPillActions: {
        searchOrOpenLink: false,
        translate: false,
        copyText: false,
        copyLink: false,
        saveHighlight: false
      }
    });
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();

    document.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, clientX: 200, clientY: 140 })
    );
    await new Promise((r) => setTimeout(r, 25));
    expect(document.getElementById('arctic-highlight-pill-host')).toBeNull();
  });
});
