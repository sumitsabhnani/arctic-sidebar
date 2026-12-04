// @chrome-workaround(tab-page-focus-and-media-keys): Clicking a tab in chrome.sidePanel keeps OS focus inside sidepanel.html instead of focusing the active web page.
export const PAGE_SCRIPTING_ORIGINS = ['http://*/*', 'https://*/*'];

export interface ForwardedKeyPayload {
  key: string;
  code: string;
  shiftKey: boolean;
}

export interface ForwardedTerminalKeyPayload {
  key: string;
  code: string;
  keyCode: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const terminalTabStateMap = new Map<number, boolean>();
const terminalStateListeners = new Set<(tabId: number, hasTerminal: boolean) => void>();

export function getKnownTabHasTerminal(tabId: number | null | undefined): boolean {
  if (typeof tabId !== 'number') return false;
  return terminalTabStateMap.get(tabId) === true;
}

export function setKnownTabHasTerminal(tabId: number, hasTerminal: boolean): void {
  const prev = terminalTabStateMap.get(tabId);
  if (hasTerminal) {
    terminalTabStateMap.set(tabId, true);
  } else {
    terminalTabStateMap.delete(tabId);
  }
  if (prev !== (hasTerminal ? true : undefined)) {
    for (const listener of terminalStateListeners) {
      try {
        listener(tabId, hasTerminal);
      } catch {
        // ignore listener errors
      }
    }
  }
}

export function clearKnownTabTerminalState(tabId: number): void {
  setKnownTabHasTerminal(tabId, false);
}

export function subscribeTabTerminalState(
  listener: (tabId: number, hasTerminal: boolean) => void
): () => void {
  terminalStateListeners.add(listener);
  return () => {
    terminalStateListeners.delete(listener);
  };
}

const TERMINAL_SPECIAL_KEYS = new Set([
  'Enter',
  'Backspace',
  'Tab',
  'Delete',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Insert',
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12'
]);

export function isBridgedTerminalKey(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'> & {
    isComposing?: boolean;
  }
): boolean {
  if (e.isComposing || e.metaKey) return false;
  if (
    e.key === 'Control' ||
    e.key === 'Alt' ||
    e.key === 'Shift' ||
    e.key === 'Meta' ||
    e.key === 'CapsLock' ||
    e.key === 'OS' ||
    e.key === 'Dead' ||
    e.key === 'Unidentified'
  ) {
    return false;
  }
  if (e.key.length === 1) return true;
  return TERMINAL_SPECIAL_KEYS.has(e.key);
}

let lastKeyboardActivationAt = 0;

/**
 * Marks that a sidebar row or tile was just activated via keyboard (Enter/Space)
 * so pointer-only row blurring preserves keyboard Tab navigation focus.
 */
export function markKeyboardRowActivation(): void {
  lastKeyboardActivationAt = Date.now();
}

export function isEditableSidebarElement(el: Element | null): boolean {
  let target: Element | null = el;
  while (target && (target as HTMLElement).shadowRoot?.activeElement) {
    target = (target as HTMLElement).shadowRoot!.activeElement;
  }
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  const rawCe = target.getAttribute('contenteditable');
  if (rawCe !== null) {
    const ce = rawCe.toLowerCase();
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
  }
  const role = (target.getAttribute('role') || '').toLowerCase();
  return (
    role === 'textbox' ||
    role === 'searchbox' ||
    role === 'combobox' ||
    role === 'spinbutton'
  );
}

/**
 * Blurs the currently focused sidebar row/button after a pointer click so
 * document.activeElement returns to document.body (preventing Space/Enter from
 * re-clicking the row and allowing media/scroll keys to bridge to the active tab).
 * Preserves focus when activated via keyboard or when an input/editor is focused.
 */
export function blurSidebarActiveElementIfPointer(): void {
  if (typeof document === 'undefined') return;
  if (Date.now() - lastKeyboardActivationAt < 120) {
    return;
  }
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== document.documentElement &&
    !isEditableSidebarElement(active)
  ) {
    active.blur();
  }
}

export function isInjectableWebUrl(url?: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'chromewebstore.google.com' || host === 'microsoftedge.microsoft.com') {
      return false;
    }
    if (
      host === 'chrome.google.com' &&
      (parsed.pathname === '/webstore' || parsed.pathname.startsWith('/webstore/'))
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function hasPageScriptingPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return false;
  try {
    return Boolean(await chrome.permissions.contains({ origins: PAGE_SCRIPTING_ORIGINS }));
  } catch {
    return false;
  }
}

export async function isTabPageFocusSettingEnabled(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.get) return true;
  try {
    const res = await chrome.storage.local.get(['tabPageFocusEnabled']);
    return res.tabPageFocusEnabled !== false;
  } catch {
    return true;
  }
}

export function isBridgedTabKey(
  e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>
): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (e.key === ' ') return true;
  if (e.shiftKey) return false;

  switch (e.key) {
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown':
    case 'PageUp':
    case 'PageDown':
    case 'Home':
    case 'End':
      return true;
    default: {
      const lower = e.key.toLowerCase();
      return lower === 'j' || lower === 'k' || lower === 'l' || lower === 'm';
    }
  }
}

/**
 * Self-contained function executed inside the target tab via chrome.scripting.executeScript.
 * IMPORTANT: Must not reference any outer module closures.
 */
export function focusPageOrPlayerInDocument(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;

  let active = document.activeElement as HTMLElement | null;
  if (active && active.id === 'arctic-edge-trigger-host' && typeof active.blur === 'function') {
    active.blur();
    active = document.activeElement as HTMLElement | null;
  }

  const isVisibleElement = (el: HTMLElement): boolean => {
    if (el.closest('[hidden]')) return false;
    const ownerWin = el.ownerDocument?.defaultView || window;
    const style = ownerWin.getComputedStyle ? ownerWin.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  };

  const focusSafely = (el: HTMLElement, dispatchFocusIfUnfocused: boolean = false): boolean => {
    if (!el.hasAttribute('tabindex') && el.tabIndex < 0) {
      el.tabIndex = -1;
    }
    const ownerDoc = el.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    try {
      ownerWin.focus();
    } catch {
      // ignore
    }
    try {
      el.focus({ preventScroll: true });
      if (
        dispatchFocusIfUnfocused &&
        ownerDoc.activeElement === el &&
        typeof ownerDoc.hasFocus === 'function' &&
        !ownerDoc.hasFocus() &&
        typeof FocusEvent === 'function'
      ) {
        el.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      }
      return true;
    } catch {
      return false;
    }
  };

  const isTerminalElement = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    if (el.classList?.contains('xterm-helper-textarea')) return true;
    if (el.tagName === 'X-SCREEN') return true;
    const roleDesc = (el.getAttribute?.('aria-roledescription') || '').toLowerCase();
    if (roleDesc === 'terminal') return true;
    const ariaLabel = (el.getAttribute?.('aria-label') || '').toLowerCase();
    const role = (el.getAttribute?.('role') || '').toLowerCase();
    if ((el.tagName === 'TEXTAREA' || role === 'textbox') && ariaLabel.includes('terminal')) {
      return true;
    }
    if (
      el.tagName === 'TEXTAREA' &&
      Boolean(
        el.closest?.(
          '.xterm, .xterm-screen, [aria-roledescription="terminal" i], [data-terminal], .terminal, #terminal, .terminal-container, .terminal-wrapper, [data-testid*="terminal" i]'
        )
      )
    ) {
      return true;
    }
    return Boolean(
      el.closest?.('.xterm, [aria-roledescription="terminal" i], [data-terminal]')
    );
  };

  const findTerminalTarget = (rootDoc: Document): HTMLElement | null => {
    const selectors = [
      'textarea.xterm-helper-textarea',
      '.xterm textarea',
      'x-screen[contenteditable], x-screen[tabindex], x-screen',
      'textarea[aria-roledescription="terminal" i], [aria-roledescription="terminal" i] textarea',
      'textarea[aria-label*="terminal" i], [role="textbox"][aria-label*="terminal" i]',
      '[data-terminal] textarea, .terminal-wrapper textarea, .terminal-container textarea, .terminal textarea, #terminal textarea, [data-testid*="terminal" i] textarea',
      '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal[tabindex], #terminal[tabindex]'
    ];

    const collectRoots = (root: Document | ShadowRoot, out: Array<Document | ShadowRoot>) => {
      out.push(root);
      const all = root.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        const sr = (all[i] as HTMLElement).shadowRoot;
        if (sr) {
          collectRoots(sr, out);
        }
      }
    };

    const roots: Array<Document | ShadowRoot> = [];
    collectRoots(rootDoc, roots);

    const isContainerUsable = (el: HTMLElement): boolean => {
      const container =
        el.closest<HTMLElement>(
          '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal-wrapper, .terminal-container, .terminal, #terminal'
        ) || el;
      if (!isVisibleElement(container)) return false;
      const rect = container.getBoundingClientRect?.();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        if (rect.width < 80 || rect.height < 40) return false;
      }
      return true;
    };

    for (const sel of selectors) {
      let bestEl: HTMLElement | null = null;
      let bestScore = -1;
      for (const r of roots) {
        const matches = Array.from(r.querySelectorAll<HTMLElement>(sel));
        for (const el of matches) {
          if (!isContainerUsable(el)) continue;
          const container =
            el.closest<HTMLElement>(
              '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal-wrapper, .terminal-container, .terminal, #terminal'
            ) || el;
          const rect = container.getBoundingClientRect?.();
          const area = rect ? rect.width * rect.height : 0;
          const hasFocusClass = container.classList?.contains('focus') ? 1_000_000 : 0;
          const score = hasFocusClass + area;
          if (score > bestScore) {
            bestScore = score;
            bestEl = el;
          }
        }
      }
      if (bestEl) return bestEl;
    }

    // Check accessible same-origin iframes
    const iframes = Array.from(rootDoc.querySelectorAll('iframe'));
    for (const frame of iframes) {
      if (!isVisibleElement(frame)) continue;
      try {
        const frameDoc = frame.contentDocument;
        if (frameDoc) {
          const found = findTerminalTarget(frameDoc);
          if (found) return found;
        }
      } catch {
        // Cross-origin iframe; handled separately by allFrames executeScript
      }
    }

    return null;
  };

  // If the page already has a focused terminal element, re-assert focus cleanly without stealing from other controls
  const isIdleBody =
    !active || active === document.body || active === document.documentElement;
  if (!isIdleBody) {
    let deepActive: HTMLElement | null = active;
    while (deepActive && deepActive.shadowRoot && deepActive.shadowRoot.activeElement) {
      deepActive = deepActive.shadowRoot.activeElement as HTMLElement;
    }
    if (isTerminalElement(deepActive)) {
      return focusSafely(deepActive!, true);
    }
    if (deepActive && deepActive.tagName === 'IFRAME') {
      try {
        const frameDoc = (deepActive as HTMLIFrameElement).contentDocument;
        if (frameDoc) {
          const frameTerminal = findTerminalTarget(frameDoc);
          if (frameTerminal) {
            return focusSafely(frameTerminal, true);
          }
        }
      } catch {
        // Cross-origin iframe
      }
    }
    return false;
  }

  try {
    window.focus();
  } catch {
    // ignore
  }

  const host = (window.location?.hostname || '').toLowerCase();
  const path = window.location?.pathname || '';
  const isYouTube =
    host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
  const isYouTubeShorts = isYouTube && path.startsWith('/shorts/');
  const isYouTubeWatch =
    isYouTube &&
    (path === '/watch' || path.startsWith('/embed/') || path.startsWith('/live/'));

  if (isYouTubeShorts || isYouTubeWatch) {
    const preferred = isYouTubeShorts
      ? document.getElementById('shorts-player') ||
        document.querySelector<HTMLElement>('#shorts-container .html5-video-player') ||
        document.getElementById('movie_player')
      : document.getElementById('movie_player') ||
        document.querySelector<HTMLElement>('.html5-video-player');

    if (preferred && isVisibleElement(preferred)) {
      return focusSafely(preferred);
    }
  }

  const viewportH = window.innerHeight || document.documentElement?.clientHeight || 0;
  const viewportW = window.innerWidth || document.documentElement?.clientWidth || 0;
  const videos = Array.from(document.querySelectorAll('video'));
  const qualifyingVideos = videos
    .map((v) => {
      if (!isVisibleElement(v)) return null;
      const rect = v.getBoundingClientRect();
      if (rect.width < 200 || rect.height < 120) return null;
      // Ignore muted looping decorative hero/background videos without controls
      if (v.muted && v.loop && !v.controls) return null;
      const isActivelyPlaying = !v.paused && !v.ended;
      const isInViewport =
        (viewportH <= 0 || (rect.bottom > 0 && rect.top < viewportH)) &&
        (viewportW <= 0 || (rect.right > 0 && rect.left < viewportW));
      if (!isActivelyPlaying && !isInViewport) return null;
      const hasPlayerWrapper = Boolean(
        v.closest('.html5-video-player, .video-js, .plyr, [data-player]')
      );
      const isRealPlayer =
        Boolean(v.controls) || (!v.paused && !v.ended && !v.muted) || hasPlayerWrapper;
      if (!isRealPlayer) return null;
      return { video: v, area: rect.width * rect.height, playing: !v.paused };
    })
    .filter(
      (item): item is { video: HTMLVideoElement; area: number; playing: boolean } =>
        item !== null
    )
    .sort((a, b) => {
      if (a.playing !== b.playing) return a.playing ? -1 : 1;
      return b.area - a.area;
    });

  if (qualifyingVideos.length > 0) {
    const targetVideo = qualifyingVideos[0].video;
    const wrapper = targetVideo.closest<HTMLElement>('.html5-video-player, .video-js, .plyr');
    return focusSafely(wrapper || targetVideo);
  }

  const terminalTarget = findTerminalTarget(document);
  if (terminalTarget) {
    return focusSafely(terminalTarget, true);
  }

  return false;
}

/**
 * Self-contained function executed across all frames (`allFrames: true`) to detect
 * and focus a visible web terminal (xterm.js, hterm, VS Code / Cloud Shell / Jupyter / ttyd).
 * IMPORTANT: Must not reference any outer module closures.
 */
export function focusTerminalInDocument(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;

  const isVisibleElement = (el: HTMLElement): boolean => {
    if (el.closest('[hidden]')) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  };

  const isTerminalElement = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    if (el.classList?.contains('xterm-helper-textarea')) return true;
    if (el.tagName === 'X-SCREEN') return true;
    const roleDesc = (el.getAttribute?.('aria-roledescription') || '').toLowerCase();
    if (roleDesc === 'terminal') return true;
    const ariaLabel = (el.getAttribute?.('aria-label') || '').toLowerCase();
    const role = (el.getAttribute?.('role') || '').toLowerCase();
    if ((el.tagName === 'TEXTAREA' || role === 'textbox') && ariaLabel.includes('terminal')) {
      return true;
    }
    if (
      el.tagName === 'TEXTAREA' &&
      Boolean(
        el.closest?.(
          '.xterm, .xterm-screen, [aria-roledescription="terminal" i], [data-terminal], .terminal, #terminal, .terminal-container, .terminal-wrapper, [data-testid*="terminal" i]'
        )
      )
    ) {
      return true;
    }
    return Boolean(
      el.closest?.('.xterm, [aria-roledescription="terminal" i], [data-terminal]')
    );
  };

  const focusTerminalEl = (el: HTMLElement): boolean => {
    if (!el.hasAttribute('tabindex') && el.tabIndex < 0) {
      el.tabIndex = -1;
    }
    try {
      window.focus();
    } catch {
      // ignore
    }
    try {
      el.focus({ preventScroll: true });
      if (
        document.activeElement === el &&
        typeof document.hasFocus === 'function' &&
        !document.hasFocus() &&
        typeof FocusEvent === 'function'
      ) {
        el.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
      }
      return true;
    } catch {
      return false;
    }
  };

  let active = document.activeElement as HTMLElement | null;
  if (active && active.id === 'arctic-edge-trigger-host' && typeof active.blur === 'function') {
    active.blur();
    active = document.activeElement as HTMLElement | null;
  }
  while (active && active.shadowRoot && active.shadowRoot.activeElement) {
    active = active.shadowRoot.activeElement as HTMLElement;
  }

  if (isTerminalElement(active)) {
    return focusTerminalEl(active!);
  }

  // Never steal focus from a non-terminal input/editor already focused in this frame
  const isIdleBody =
    !active || active === document.body || active === document.documentElement;
  if (!isIdleBody) {
    return false;
  }

  const selectors = [
    'textarea.xterm-helper-textarea',
    '.xterm textarea',
    'x-screen[contenteditable], x-screen[tabindex], x-screen',
    'textarea[aria-roledescription="terminal" i], [aria-roledescription="terminal" i] textarea',
    'textarea[aria-label*="terminal" i], [role="textbox"][aria-label*="terminal" i]',
    '[data-terminal] textarea, .terminal-wrapper textarea, .terminal-container textarea, .terminal textarea, #terminal textarea, [data-testid*="terminal" i] textarea',
    '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal[tabindex], #terminal[tabindex]'
  ];

  const collectRoots = (root: Document | ShadowRoot, out: Array<Document | ShadowRoot>) => {
    out.push(root);
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = (all[i] as HTMLElement).shadowRoot;
      if (sr) {
        collectRoots(sr, out);
      }
    }
  };

  const roots: Array<Document | ShadowRoot> = [];
  collectRoots(document, roots);

  for (const sel of selectors) {
    let bestEl: HTMLElement | null = null;
    let bestScore = -1;
    for (const r of roots) {
      const matches = Array.from(r.querySelectorAll<HTMLElement>(sel));
      for (const el of matches) {
        const container =
          el.closest<HTMLElement>(
            '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal-wrapper, .terminal-container, .terminal, #terminal'
          ) || el;
        if (!isVisibleElement(container)) continue;
        const rect = container.getBoundingClientRect?.();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          if (rect.width < 80 || rect.height < 40) continue;
        }
        const area = rect ? rect.width * rect.height : 0;
        const hasFocusClass = container.classList?.contains('focus') ? 1_000_000 : 0;
        const score = hasFocusClass + area;
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }
    }
    if (bestEl) {
      return focusTerminalEl(bestEl);
    }
  }

  return false;
}

/**
 * Self-contained function executed across all frames to deliver a bridged terminal keystroke
 * from the Side Panel into the active web terminal when Chrome keeps OS focus in sidepanel.html.
 * IMPORTANT: Must not reference any outer module closures.
 */
export function handleForwardedTerminalKeyInDocument(
  payload: ForwardedTerminalKeyPayload
): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !payload) {
    return false;
  }

  const isVisibleElement = (el: HTMLElement): boolean => {
    if (el.closest('[hidden]')) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  };

  const isTerminalElement = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    if (el.classList?.contains('xterm-helper-textarea')) return true;
    if (el.tagName === 'X-SCREEN') return true;
    const roleDesc = (el.getAttribute?.('aria-roledescription') || '').toLowerCase();
    if (roleDesc === 'terminal') return true;
    const ariaLabel = (el.getAttribute?.('aria-label') || '').toLowerCase();
    const role = (el.getAttribute?.('role') || '').toLowerCase();
    if ((el.tagName === 'TEXTAREA' || role === 'textbox') && ariaLabel.includes('terminal')) {
      return true;
    }
    if (
      el.tagName === 'TEXTAREA' &&
      Boolean(
        el.closest?.(
          '.xterm, .xterm-screen, [aria-roledescription="terminal" i], [data-terminal], .terminal, #terminal, .terminal-container, .terminal-wrapper, [data-testid*="terminal" i]'
        )
      )
    ) {
      return true;
    }
    return Boolean(
      el.closest?.('.xterm, [aria-roledescription="terminal" i], [data-terminal]')
    );
  };

  let active = document.activeElement as HTMLElement | null;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) {
    active = active.shadowRoot.activeElement as HTMLElement;
  }

  let target: HTMLElement | null = isTerminalElement(active) ? active : null;

  if (!target) {
    const selectors = [
      'textarea.xterm-helper-textarea',
      '.xterm textarea',
      'x-screen[contenteditable], x-screen[tabindex], x-screen',
      'textarea[aria-roledescription="terminal" i], [aria-roledescription="terminal" i] textarea',
      'textarea[aria-label*="terminal" i], [role="textbox"][aria-label*="terminal" i]',
      '[data-terminal] textarea, .terminal-wrapper textarea, .terminal-container textarea, .terminal textarea, #terminal textarea, [data-testid*="terminal" i] textarea',
      '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal[tabindex], #terminal[tabindex]'
    ];

    const collectRoots = (root: Document | ShadowRoot, out: Array<Document | ShadowRoot>) => {
      out.push(root);
      const all = root.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        const sr = (all[i] as HTMLElement).shadowRoot;
        if (sr) {
          collectRoots(sr, out);
        }
      }
    };

    const roots: Array<Document | ShadowRoot> = [];
    collectRoots(document, roots);

    for (const sel of selectors) {
      for (const r of roots) {
        const matches = Array.from(r.querySelectorAll<HTMLElement>(sel));
        for (const el of matches) {
          const container =
            el.closest<HTMLElement>(
              '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal-wrapper, .terminal-container, .terminal, #terminal'
            ) || el;
          if (!isVisibleElement(container)) continue;
          const rect = container.getBoundingClientRect?.();
          if (rect && (rect.width > 0 || rect.height > 0)) {
            if (rect.width < 80 || rect.height < 40) continue;
          }
          target = el;
          break;
        }
        if (target) break;
      }
      if (target) break;
    }
  }

  if (!target) return false;

  if (!target.hasAttribute('tabindex') && target.tabIndex < 0) {
    target.tabIndex = -1;
  }
  try {
    target.focus({ preventScroll: true });
  } catch {
    // ignore
  }

  const fallbackKeyCodeMap: Record<string, number> = {
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Escape: 27,
    ' ': 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Insert: 45,
    Delete: 46
  };
  const keyCode =
    payload.keyCode ||
    fallbackKeyCodeMap[payload.key] ||
    (payload.key.length === 1 ? payload.key.toUpperCase().charCodeAt(0) : 0);

  const keyDownEv = new KeyboardEvent('keydown', {
    key: payload.key,
    code: payload.code,
    keyCode,
    which: keyCode,
    ctrlKey: Boolean(payload.ctrlKey),
    altKey: Boolean(payload.altKey),
    shiftKey: Boolean(payload.shiftKey),
    metaKey: Boolean(payload.metaKey),
    bubbles: true,
    cancelable: true
  });
  target.dispatchEvent(keyDownEv);

  if (
    !keyDownEv.defaultPrevented &&
    payload.key.length === 1 &&
    !payload.ctrlKey &&
    !payload.metaKey &&
    !payload.altKey
  ) {
    const charCode = payload.key.charCodeAt(0);
    const keyPressEv = new KeyboardEvent('keypress', {
      key: payload.key,
      code: payload.code,
      keyCode: charCode,
      charCode,
      which: charCode,
      shiftKey: Boolean(payload.shiftKey),
      bubbles: true,
      cancelable: true
    });
    target.dispatchEvent(keyPressEv);

    if (!keyPressEv.defaultPrevented) {
      if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
        const textEl = target as HTMLTextAreaElement | HTMLInputElement;
        textEl.value = `${textEl.value || ''}${payload.key}`;
      }
      try {
        target.dispatchEvent(
          new InputEvent('input', {
            inputType: 'insertText',
            data: payload.key,
            bubbles: true,
            cancelable: false
          })
        );
      } catch {
        target.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }

  const keyUpEv = new KeyboardEvent('keyup', {
    key: payload.key,
    code: payload.code,
    keyCode,
    which: keyCode,
    ctrlKey: Boolean(payload.ctrlKey),
    altKey: Boolean(payload.altKey),
    shiftKey: Boolean(payload.shiftKey),
    metaKey: Boolean(payload.metaKey),
    bubbles: true,
    cancelable: true
  });
  target.dispatchEvent(keyUpEv);

  return true;
}

/**
 * Self-contained function executed across all frames to deliver pasted text into
 * the active web terminal when paste fires inside sidepanel.html.
 * IMPORTANT: Must not reference any outer module closures.
 */
export function handleForwardedTerminalPasteInDocument(text: string): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !text) {
    return false;
  }

  const isVisibleElement = (el: HTMLElement): boolean => {
    if (el.closest('[hidden]')) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  };

  const selectors = [
    'textarea.xterm-helper-textarea',
    '.xterm textarea',
    'x-screen[contenteditable], x-screen[tabindex], x-screen',
    'textarea[aria-roledescription="terminal" i], [aria-roledescription="terminal" i] textarea',
    'textarea[aria-label*="terminal" i], [role="textbox"][aria-label*="terminal" i]',
    '[data-terminal] textarea, .terminal-wrapper textarea, .terminal-container textarea, .terminal textarea, #terminal textarea, [data-testid*="terminal" i] textarea'
  ];

  let target: HTMLElement | null = null;
  for (const sel of selectors) {
    const matches = Array.from(document.querySelectorAll<HTMLElement>(sel));
    for (const el of matches) {
      const container =
        el.closest<HTMLElement>(
          '.xterm, [aria-roledescription="terminal" i], [data-terminal], .terminal-wrapper, .terminal-container, .terminal, #terminal'
        ) || el;
      if (!isVisibleElement(container)) continue;
      target = el;
      break;
    }
    if (target) break;
  }

  if (!target) return false;
  try {
    target.focus({ preventScroll: true });
  } catch {
    // ignore
  }

  try {
    if (typeof ClipboardEvent === 'function' && typeof DataTransfer === 'function') {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEv = new ClipboardEvent('paste', {
        clipboardData: dt,
        bubbles: true,
        cancelable: true
      });
      target.dispatchEvent(pasteEv);
      return true;
    }
  } catch {
    // fall through
  }

  return false;
}

/**
 * Self-contained function executed inside the target tab to handle a bridged keystroke
 * from the Side Panel when sidepanel.html holds pane focus on document.body.
 * IMPORTANT: Must not reference any outer module closures.
 */
export function handleForwardedKeyInDocument(payload: ForwardedKeyPayload): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !payload) {
    return false;
  }

  let active = document.activeElement as HTMLElement | null;
  if (active && active.id === 'arctic-edge-trigger-host' && typeof active.blur === 'function') {
    active.blur();
    active = document.activeElement as HTMLElement | null;
  }

  while (active && active.shadowRoot && active.shadowRoot.activeElement) {
    active = active.shadowRoot.activeElement as HTMLElement;
  }

  if (active) {
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
    if (active.isContentEditable) return false;
    const rawCe = active.getAttribute?.('contenteditable');
    if (rawCe !== null && rawCe !== undefined) {
      const ce = rawCe.toLowerCase();
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') return false;
    }
    const role = (active.getAttribute?.('role') || '').toLowerCase();
    if (
      role === 'textbox' ||
      role === 'searchbox' ||
      role === 'combobox' ||
      role === 'spinbutton'
    ) {
      return false;
    }
  }

  const host = (window.location?.hostname || '').toLowerCase();
  const path = window.location?.pathname || '';
  const isYouTube =
    host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
  const isYouTubeShorts = isYouTube && path.startsWith('/shorts/');
  const isYouTubeWatch =
    isYouTube &&
    (path === '/watch' || path.startsWith('/embed/') || path.startsWith('/live/'));
  const isYouTubePlayerRoute = isYouTubeShorts || isYouTubeWatch;

  const isVisibleElement = (el: HTMLElement): boolean => {
    if (el.closest('[hidden]')) return false;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    return true;
  };

  const viewportH = window.innerHeight || document.documentElement?.clientHeight || 0;
  const viewportW = window.innerWidth || document.documentElement?.clientWidth || 0;
  const allVideos = Array.from(document.querySelectorAll('video'));
  const videoCandidates = allVideos
    .map((v) => {
      if (!isVisibleElement(v)) return null;
      const rect = v.getBoundingClientRect();
      const hasFallbackZeroLayout =
        isYouTubePlayerRoute && allVideos.length === 1 && rect.width === 0 && rect.height === 0;
      if (!hasFallbackZeroLayout && (rect.width < 200 || rect.height < 120)) {
        return null;
      }
      if (!isYouTubePlayerRoute) {
        if (v.muted && v.loop && !v.controls) return null;
        const isActivelyPlaying = !v.paused && !v.ended;
        const isInViewport =
          (viewportH <= 0 || (rect.bottom > 0 && rect.top < viewportH)) &&
          (viewportW <= 0 || (rect.right > 0 && rect.left < viewportW));
        if (!isActivelyPlaying && active !== v && !isInViewport) return null;
        const hasPlayerWrapper = Boolean(
          v.closest('.html5-video-player, .video-js, .plyr, [data-player]')
        );
        const isRealPlayer =
          Boolean(v.controls) ||
          (!v.paused && !v.ended && !v.muted) ||
          active === v ||
          hasPlayerWrapper;
        if (!isRealPlayer) return null;
      }
      return { video: v, area: rect.width * rect.height, playing: !v.paused };
    })
    .filter(
      (item): item is { video: HTMLVideoElement; area: number; playing: boolean } =>
        item !== null
    )
    .sort((a, b) => {
      if (a.playing !== b.playing) return a.playing ? -1 : 1;
      return b.area - a.area;
    });

  const targetVideo = videoCandidates[0]?.video || null;
  const playerEl = isYouTubeShorts
    ? document.getElementById('shorts-player') ||
      targetVideo?.closest<HTMLElement>('.html5-video-player') ||
      null
    : isYouTubeWatch
    ? document.getElementById('movie_player') ||
      targetVideo?.closest<HTMLElement>('.html5-video-player') ||
      null
    : targetVideo?.closest<HTMLElement>('.html5-video-player, .video-js, .plyr') || null;

  const key = payload.key;
  const lowerKey = key.toLowerCase();
  const shiftKey = Boolean(payload.shiftKey);

  const isMediaOnlyKey =
    key === 'ArrowLeft' ||
    key === 'ArrowRight' ||
    lowerKey === 'j' ||
    lowerKey === 'k' ||
    lowerKey === 'l' ||
    lowerKey === 'm';

  const isPlayPauseSpace = key === ' ' && !shiftKey;
  const isPlayerVolumeArrow =
    (key === 'ArrowUp' || key === 'ArrowDown') &&
    !shiftKey &&
    (isYouTubeWatch ||
      (!isYouTubeShorts &&
        Boolean(
          (targetVideo && active === targetVideo) ||
            (playerEl && active && playerEl.contains(active))
        )));

  if (
    (targetVideo || playerEl) &&
    (isMediaOnlyKey || isPlayPauseSpace || isPlayerVolumeArrow)
  ) {
    if (playerEl && isVisibleElement(playerEl)) {
      if (!playerEl.hasAttribute('tabindex') && playerEl.tabIndex < 0) {
        playerEl.tabIndex = -1;
      }
      try {
        playerEl.focus({ preventScroll: true });
      } catch {
        // ignore
      }

      const keyCodeMap: Record<string, number> = {
        ArrowLeft: 37,
        ArrowUp: 38,
        ArrowRight: 39,
        ArrowDown: 40,
        ' ': 32,
        j: 74,
        k: 75,
        l: 76,
        m: 77
      };
      const keyCode = keyCodeMap[key] ?? keyCodeMap[lowerKey] ?? 0;

      const beforeTime = targetVideo ? targetVideo.currentTime : 0;
      const beforePaused = targetVideo ? targetVideo.paused : true;
      const beforeMuted = targetVideo ? targetVideo.muted : false;
      const beforeVolume = targetVideo ? targetVideo.volume : 1;

      const ev = new KeyboardEvent('keydown', {
        key,
        code: payload.code,
        keyCode,
        which: keyCode,
        shiftKey,
        bubbles: true,
        cancelable: true
      });
      playerEl.dispatchEvent(ev);

      const videoStateChanged = Boolean(
        targetVideo &&
          (targetVideo.currentTime !== beforeTime ||
            targetVideo.paused !== beforePaused ||
            targetVideo.muted !== beforeMuted ||
            Math.abs(targetVideo.volume - beforeVolume) > 0.001)
      );

      if (ev.defaultPrevented || videoStateChanged) {
        return true;
      }
    }

    if (targetVideo) {
      const dur = Number.isFinite(targetVideo.duration) ? targetVideo.duration : Infinity;
      if (key === 'ArrowLeft') {
        targetVideo.currentTime = Math.max(0, (targetVideo.currentTime || 0) - 5);
        return true;
      }
      if (key === 'ArrowRight') {
        targetVideo.currentTime = Math.min(dur, (targetVideo.currentTime || 0) + 5);
        return true;
      }
      if (lowerKey === 'j') {
        targetVideo.currentTime = Math.max(0, (targetVideo.currentTime || 0) - 10);
        return true;
      }
      if (lowerKey === 'l') {
        targetVideo.currentTime = Math.min(dur, (targetVideo.currentTime || 0) + 10);
        return true;
      }
      if (isPlayPauseSpace || lowerKey === 'k') {
        if (targetVideo.paused) {
          const playPromise = targetVideo.play?.();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
          }
        } else {
          targetVideo.pause?.();
        }
        return true;
      }
      if (lowerKey === 'm') {
        targetVideo.muted = !targetVideo.muted;
        return true;
      }
      if (key === 'ArrowUp') {
        if (targetVideo.muted) targetVideo.muted = false;
        targetVideo.volume = Math.min(
          1,
          Math.round(((targetVideo.volume ?? 1) + 0.05) * 100) / 100
        );
        return true;
      }
      if (key === 'ArrowDown') {
        targetVideo.volume = Math.max(
          0,
          Math.round(((targetVideo.volume ?? 1) - 0.05) * 100) / 100
        );
        return true;
      }
    }
  }

  // Strictly ignore media-only keys (Arrows Left/Right, J/K/L/M) on non-video pages
  if (isMediaOnlyKey) {
    return false;
  }

  // Safe vertical scrolling for articles, docs, and web apps
  const findScrollContainer = (): HTMLElement | null => {
    const docScroller = (document.scrollingElement ||
      document.documentElement) as HTMLElement | null;
    if (docScroller && docScroller.scrollHeight > docScroller.clientHeight + 2) {
      return docScroller;
    }
    if (typeof document.elementFromPoint === 'function') {
      const centerEl = document.elementFromPoint(
        Math.max(1, Math.floor((window.innerWidth || 800) / 2)),
        Math.max(1, Math.floor((window.innerHeight || 600) / 2))
      ) as HTMLElement | null;
      let curr: HTMLElement | null = centerEl;
      while (curr && curr !== document.body && curr !== document.documentElement) {
        if (curr.scrollHeight > curr.clientHeight + 2 && window.getComputedStyle) {
          const oy = window.getComputedStyle(curr).overflowY;
          if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
            return curr;
          }
        }
        curr = curr.parentElement;
      }
    }
    return null;
  };

  const scroller = findScrollContainer();
  const viewportHeight =
    (scroller && scroller.clientHeight > 0 ? scroller.clientHeight : window.innerHeight) || 600;
  const pageStep = Math.round(viewportHeight * 0.85);

  const scrollByY = (deltaY: number): boolean => {
    const docScroller = document.scrollingElement || document.documentElement;
    if (scroller && scroller !== docScroller && typeof scroller.scrollBy === 'function') {
      scroller.scrollBy({ top: deltaY, behavior: 'auto' });
      return true;
    }
    if (scroller && scroller !== docScroller) {
      scroller.scrollTop += deltaY;
      return true;
    }
    window.scrollBy({ top: deltaY, behavior: 'auto' });
    return true;
  };

  const scrollToEdge = (toTop: boolean): boolean => {
    const docScroller = document.scrollingElement || document.documentElement;
    if (scroller && scroller !== docScroller) {
      const top = toTop ? 0 : scroller.scrollHeight;
      if (typeof scroller.scrollTo === 'function') {
        scroller.scrollTo({ top, behavior: 'auto' });
      } else {
        scroller.scrollTop = top;
      }
      return true;
    }
    const maxScroll = Math.max(
      docScroller?.scrollHeight || 0,
      document.body?.scrollHeight || 0,
      100000
    );
    window.scrollTo({ top: toTop ? 0 : maxScroll, behavior: 'auto' });
    return true;
  };

  if (key === 'ArrowDown') return scrollByY(isYouTubeShorts ? viewportHeight : 60);
  if (key === 'ArrowUp') return scrollByY(isYouTubeShorts ? -viewportHeight : -60);
  if (key === 'PageDown') return scrollByY(pageStep);
  if (key === 'PageUp') return scrollByY(-pageStep);
  if (key === ' ') return scrollByY(shiftKey ? -pageStep : pageStep);
  if (key === 'Home') return scrollToEdge(true);
  if (key === 'End') return scrollToEdge(false);

  return false;
}

/**
 * Safely focuses the active tab's media player (e.g. YouTube #movie_player), web terminal
 * (xterm.js, hterm, iframe terminals), or window when host permissions are granted and the
 * setting is enabled. Never prompts permissions.
 */
export async function focusActiveMediaOrPageInTab(
  tabId: number,
  tabUrl?: string
): Promise<boolean> {
  if (typeof tabId !== 'number' || typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return false;
  }

  let resolvedUrl = tabUrl;
  if (!resolvedUrl && chrome.tabs?.get) {
    try {
      const tab = await chrome.tabs.get(tabId);
      resolvedUrl = tab?.pendingUrl || tab?.url;
    } catch {
      return false;
    }
  }

  if (!isInjectableWebUrl(resolvedUrl)) {
    setKnownTabHasTerminal(tabId, false);
    return false;
  }

  const [enabled, hasPerm] = await Promise.all([
    isTabPageFocusSettingEnabled(),
    hasPageScriptingPermission()
  ]);
  if (!enabled || !hasPerm) return false;

  let mainFocused = false;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: focusPageOrPlayerInDocument
    });
    mainFocused = Boolean(results?.[0]?.result);
  } catch {
    mainFocused = false;
  }

  let hasTerminal = false;
  try {
    const terminalResults = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: focusTerminalInDocument
    });
    hasTerminal = Array.isArray(terminalResults) && terminalResults.some((r) => Boolean(r?.result));
  } catch {
    hasTerminal = false;
  }

  setKnownTabHasTerminal(tabId, hasTerminal);
  return mainFocused || hasTerminal;
}

/**
 * Forwards a media or navigation keystroke from the Side Panel into the active tab.
 */
export async function forwardKeyToTab(
  tabId: number,
  payload: ForwardedKeyPayload,
  tabUrl?: string
): Promise<boolean> {
  if (typeof tabId !== 'number' || typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return false;
  }

  let resolvedUrl = tabUrl;
  if (!resolvedUrl && chrome.tabs?.get) {
    try {
      const tab = await chrome.tabs.get(tabId);
      resolvedUrl = tab?.pendingUrl || tab?.url;
    } catch {
      return false;
    }
  }

  if (!isInjectableWebUrl(resolvedUrl)) return false;

  const [enabled, hasPerm] = await Promise.all([
    isTabPageFocusSettingEnabled(),
    hasPageScriptingPermission()
  ]);
  if (!enabled || !hasPerm) return false;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: handleForwardedKeyInDocument,
      args: [payload]
    });
    return Boolean(results?.[0]?.result);
  } catch {
    return false;
  }
}

/**
 * Forwards a terminal keystroke from the Side Panel into the active tab's web terminal
 * (across main frame and iframes) while Chrome keeps pane focus inside sidepanel.html.
 */
export async function forwardTerminalKeyToTab(
  tabId: number,
  payload: ForwardedTerminalKeyPayload,
  tabUrl?: string
): Promise<boolean> {
  if (typeof tabId !== 'number' || typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return false;
  }

  let resolvedUrl = tabUrl;
  if (!resolvedUrl && chrome.tabs?.get) {
    try {
      const tab = await chrome.tabs.get(tabId);
      resolvedUrl = tab?.pendingUrl || tab?.url;
    } catch {
      return false;
    }
  }

  if (!isInjectableWebUrl(resolvedUrl)) return false;

  const [enabled, hasPerm] = await Promise.all([
    isTabPageFocusSettingEnabled(),
    hasPageScriptingPermission()
  ]);
  if (!enabled || !hasPerm) return false;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: handleForwardedTerminalKeyInDocument,
      args: [payload]
    });
    const handled = Array.isArray(results) && results.some((r) => Boolean(r?.result));
    if (!handled) {
      setKnownTabHasTerminal(tabId, false);
    }
    return handled;
  } catch {
    return false;
  }
}

/**
 * Forwards pasted text from the Side Panel into the active tab's web terminal.
 */
export async function forwardTerminalPasteToTab(
  tabId: number,
  text: string,
  tabUrl?: string
): Promise<boolean> {
  if (
    !text ||
    typeof tabId !== 'number' ||
    typeof chrome === 'undefined' ||
    !chrome.scripting?.executeScript
  ) {
    return false;
  }

  let resolvedUrl = tabUrl;
  if (!resolvedUrl && chrome.tabs?.get) {
    try {
      const tab = await chrome.tabs.get(tabId);
      resolvedUrl = tab?.pendingUrl || tab?.url;
    } catch {
      return false;
    }
  }

  if (!isInjectableWebUrl(resolvedUrl)) return false;

  const [enabled, hasPerm] = await Promise.all([
    isTabPageFocusSettingEnabled(),
    hasPageScriptingPermission()
  ]);
  if (!enabled || !hasPerm) return false;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: handleForwardedTerminalPasteInDocument,
      args: [text]
    });
    return Array.isArray(results) && results.some((r) => Boolean(r?.result));
  } catch {
    return false;
  }
}
