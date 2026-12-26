import type { ColorThemeId } from '../../types';
import { isDirectNavigationUrl, normalizeNavigationInput } from './url';

export type UrlEditorMode = 'addressBar' | 'bookmark' | 'openTab';
export type UrlEditorSubmitAction = 'primary' | 'secondary';

export interface UrlQueryParamEntry {
  id: string;
  key: string;
  value: string;
}

export interface UrlEditorRequest {
  sessionId: string;
  mode: UrlEditorMode;
  badgeLabel: string;
  title: string;
  initialUrl: string;
  placeholder: string;
  allowSearchQuery: boolean;
  primaryActionLabel: string;
  secondaryActionLabel?: string;
  liveTabUrl?: string;
  selectAllOnOpen: boolean;
  themeMode: 'dark' | 'light';
  isSoft: boolean;
  colorTheme: ColorThemeId;
  accentColor: string;
  faviconDataUrl?: string;
}

export interface UrlEditorSyncPayload {
  sessionId: string;
  value: string;
  selectionStart: number;
  selectionEnd: number;
  proxyActive: boolean;
}

export type UrlEditorEventMessage =
  | {
      type: 'ARCTIC_URL_EDITOR_EVENT';
      sessionId: string;
      event: 'submitted';
      action: UrlEditorSubmitAction;
      value: string;
    }
  | {
      type: 'ARCTIC_URL_EDITOR_EVENT';
      sessionId: string;
      event: 'cancelled';
    }
  | {
      type: 'ARCTIC_URL_EDITOR_EVENT';
      sessionId: string;
      event: 'overlayFocused';
      value: string;
      selectionStart: number;
      selectionEnd: number;
    };

export interface InspectedEditorUrl {
  isSecure: boolean;
  isInternal: boolean;
  host: string;
  canEditParams: boolean;
  params: UrlQueryParamEntry[];
}

const DISALLOWED_SCHEME_RE = /^(?:javascript|vbscript):/i;
const SPECIAL_ALLOWED_SCHEME_RE = /^(?:about|view-source|data|blob):/i;
const SAFE_CSS_COLOR_RE =
  /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|color)\([0-9a-z.,%\s/-]+\))$/i;

/**
 * Strips CR/LF characters so multi-line auto-wrapping `<textarea>` controls
 * never inject literal line breaks into edited URLs.
 */
export function sanitizeUrlEditorInput(raw: string): string {
  if (!raw) return '';
  return raw.replace(/[\r\n]+/g, '');
}

/**
 * Strips CR/LF characters while adjusting selection offsets so pasting wrapped
 * multi-line URLs preserves the exact cursor position.
 */
export function sanitizeUrlEditorDraft(
  raw: string,
  selectionStart?: number | null,
  selectionEnd?: number | null
): { value: string; selectionStart: number; selectionEnd: number } {
  const value = sanitizeUrlEditorInput(raw);
  if (raw === value) {
    const start = Math.max(0, Math.min(value.length, selectionStart ?? value.length));
    const end = Math.max(start, Math.min(value.length, selectionEnd ?? start));
    return { value, selectionStart: start, selectionEnd: end };
  }
  const rawStart = Math.max(0, Math.min(raw.length, selectionStart ?? raw.length));
  const rawEnd = Math.max(rawStart, Math.min(raw.length, selectionEnd ?? rawStart));
  const start = sanitizeUrlEditorInput(raw.slice(0, rawStart)).length;
  const end = Math.max(start, sanitizeUrlEditorInput(raw.slice(0, rawEnd)).length);
  return { value, selectionStart: start, selectionEnd: end };
}

/**
 * Checks whether a URL represents an empty page, browser New Tab page, or
 * Arctic's own `newtab.html` / `command.html` extension entry without matching
 * external web or localhost URLs that happen to end in `/newtab.html` or `/command.html`.
 */
export function isBlankOrInternalNewTabUrl(rawUrl?: string): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (
    lower === 'about:blank' ||
    lower === 'about:newtab' ||
    lower.startsWith('chrome://newtab') ||
    lower.startsWith('chrome://new-tab-page') ||
    lower.startsWith('edge://newtab')
  ) {
    return true;
  }
  if (lower.startsWith('chrome-extension://')) {
    const ownExtId =
      typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string'
        ? chrome.runtime.id.trim().toLowerCase()
        : '';
    const prefix = ownExtId ? `chrome-extension://${ownExtId}/` : 'chrome-extension://';
    if (!lower.startsWith(prefix)) return false;
    const withoutScheme = lower.slice('chrome-extension://'.length);
    const slashIdx = withoutScheme.indexOf('/');
    if (slashIdx === -1) return false;
    const cleanPath = withoutScheme
      .slice(slashIdx + 1)
      .split(/[?#]/)[0]
      .replace(/^\/+/, '');
    return cleanPath === 'newtab.html' || cleanPath === 'command.html';
  }
  return false;
}

/**
 * Detects disallowed executable schemes (`javascript:`, `vbscript:`), including
 * inputs obfuscated with ASCII C0 control characters (e.g. `java\tscript:`) or
 * wrapped inside `view-source:`.
 */
export function hasDisallowedUrlScheme(rawInput: string): boolean {
  if (!rawInput) return false;
  // eslint-disable-next-line no-control-regex
  const compact = rawInput.replace(/[\u0000-\u001f]+/g, '').trim();
  if (DISALLOWED_SCHEME_RE.test(compact)) return true;
  if (/^view-source:/i.test(compact)) {
    const inner = compact.slice('view-source:'.length).trim();
    if (DISALLOWED_SCHEME_RE.test(inner)) return true;
  }
  return false;
}

export function sanitizeOverlayAccentColor(rawColor: string, fallback: string): string {
  const clean = (rawColor || '').trim();
  return SAFE_CSS_COLOR_RE.test(clean) ? clean : fallback;
}

export function isSafeFaviconDataUrl(url?: string): url is string {
  return typeof url === 'string' && /^data:image\/[^\r\n]+$/i.test(url.trim());
}

/**
 * Inspects the current editor text to derive security/protocol badges and
 * structured `?key=value` query parameters when editing a navigable URL.
 */
export function inspectUrlForEditor(rawInput: string): InspectedEditorUrl {
  const cleaned = sanitizeUrlEditorInput(rawInput).trim();
  if (!cleaned) {
    return {
      isSecure: false,
      isInternal: true,
      host: '',
      canEditParams: false,
      params: []
    };
  }

  const lower = cleaned.toLowerCase();
  if (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('about:')
  ) {
    return {
      isSecure: false,
      isInternal: true,
      host: cleaned.split('/')[2] || cleaned,
      canEditParams: false,
      params: []
    };
  }

  if (hasDisallowedUrlScheme(cleaned) || !isDirectNavigationUrl(cleaned)) {
    return {
      isSecure: false,
      isInternal: true,
      host: '',
      canEditParams: false,
      params: []
    };
  }

  const normalized = normalizeNavigationInput(cleaned);
  if (!normalized || SPECIAL_ALLOWED_SCHEME_RE.test(normalized)) {
    return {
      isSecure: false,
      isInternal: false,
      host: '',
      canEditParams: false,
      params: []
    };
  }

  try {
    const parsed = new URL(normalized);
    const isSecure = parsed.protocol === 'https:';
    const isHttpOrFile =
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'file:';
    const host =
      parsed.protocol === 'file:'
        ? 'Local File'
        : parsed.hostname.replace(/^www\./i, '');

    const hashIdx = cleaned.indexOf('#');
    const withoutHash = hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned;
    const qIdx = withoutHash.indexOf('?');
    const rawQuery = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '';
    const searchParams = new URLSearchParams(rawQuery);

    const params: UrlQueryParamEntry[] = [];
    let index = 0;
    searchParams.forEach((value, key) => {
      params.push({
        id: `qp-${index++}`,
        key,
        value
      });
    });

    return {
      isSecure,
      isInternal: false,
      host,
      canEditParams: isHttpOrFile,
      params
    };
  } catch {
    return {
      isSecure: false,
      isInternal: false,
      host: '',
      canEditParams: false,
      params: []
    };
  }
}

/**
 * Rebuilds a URL string from updated query parameter entries while preserving
 * the exact base path/scheme typed by the user and any `#hash` or `#:~:text=` fragment.
 */
export function rebuildUrlWithQueryParams(
  rawUrl: string,
  params: ReadonlyArray<{ key: string; value: string }>
): string {
  const cleaned = sanitizeUrlEditorInput(rawUrl).trim();
  if (!cleaned) return '';

  const hashIdx = cleaned.indexOf('#');
  const rawHash = hashIdx >= 0 ? cleaned.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned;

  const qIdx = withoutHash.indexOf('?');
  const basePart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;

  const searchParams = new URLSearchParams();
  for (const item of params) {
    const trimmedKey = sanitizeUrlEditorInput(item.key).trim();
    if (!trimmedKey) continue;
    searchParams.append(trimmedKey, sanitizeUrlEditorInput(item.value));
  }

  const queryString = searchParams.toString();
  return `${basePart}${queryString ? `?${queryString}` : ''}${rawHash}`;
}

export type ResolvedUrlEditorResult =
  | {
      ok: true;
      value: string;
      isSearchQuery: boolean;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Validates and normalizes user input on URL editor submission.
 * - When `allowSearchQuery` is false (e.g. editing a saved Bookmark URL), ensures a valid navigable URL.
 * - When `allowSearchQuery` is true (e.g. Header address bar or Open Tab navigation), permits search terms.
 */
export function resolveUrlEditorSubmission(
  rawInput: string,
  allowSearchQuery: boolean
): ResolvedUrlEditorResult {
  const trimmed = sanitizeUrlEditorInput(rawInput).trim();
  if (!trimmed) {
    return {
      ok: false,
      error: allowSearchQuery ? 'Enter a URL or search query.' : 'Please enter a URL.'
    };
  }

  if (hasDisallowedUrlScheme(trimmed)) {
    return {
      ok: false,
      error: 'Unsupported URL scheme.'
    };
  }

  const normalized = normalizeNavigationInput(trimmed);
  if (normalized) {
    if (hasDisallowedUrlScheme(normalized)) {
      return {
        ok: false,
        error: 'Unsupported URL scheme.'
      };
    }
    if (SPECIAL_ALLOWED_SCHEME_RE.test(normalized)) {
      return { ok: true, value: normalized, isSearchQuery: false };
    }
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol === 'javascript:' || parsed.protocol === 'vbscript:') {
        return {
          ok: false,
          error: 'Unsupported URL scheme.'
        };
      }
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        !parsed.hostname
      ) {
        return {
          ok: false,
          error: 'Enter a valid URL (e.g. https://example.com).'
        };
      }
      return { ok: true, value: normalized, isSearchQuery: false };
    } catch {
      if (!allowSearchQuery) {
        return {
          ok: false,
          error: 'Enter a valid URL (e.g. https://example.com).'
        };
      }
      return { ok: true, value: trimmed, isSearchQuery: true };
    }
  }

  if (allowSearchQuery) {
    return { ok: true, value: trimmed, isSearchQuery: true };
  }

  return {
    ok: false,
    error: 'Enter a valid URL (e.g. https://example.com).'
  };
}

export interface OverlayPalette {
  surfaceBg: string;
  inputBg: string;
  subtleBg: string;
  hoverBg: string;
  border: string;
  inputBorder: string;
  fg: string;
  mutedFg: string;
  accent: string;
  accentFg: string;
  selectionBg: string;
  backdrop: string;
  shadow: string;
  innerHighlight: string;
}

export function getContrastingAccentFg(hexOrColor: string): string {
  const clean = (hexOrColor || '').trim();
  let r = 0;
  let g = 0;
  let b = 0;

  const hexMatch = clean.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('');
    }
    r = parseInt(hex.slice(0, 2), 16) / 255;
    g = parseInt(hex.slice(2, 4), 16) / 255;
    b = parseInt(hex.slice(4, 6), 16) / 255;
  } else {
    const rgbMatch = clean.match(
      /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/i
    );
    if (!rgbMatch) return '#ffffff';
    r = Math.min(255, parseInt(rgbMatch[1], 10)) / 255;
    g = Math.min(255, parseInt(rgbMatch[2], 10)) / 255;
    b = Math.min(255, parseInt(rgbMatch[3], 10)) / 255;
  }

  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.42 ? '#18181b' : '#ffffff';
}

export function getUrlEditorOverlayPalette(
  colorTheme: ColorThemeId,
  themeMode: 'dark' | 'light',
  isSoft: boolean,
  accentColor: string
): OverlayPalette {
  const accent = sanitizeOverlayAccentColor(
    accentColor,
    themeMode === 'dark' ? '#38bdf8' : '#0284c7'
  );
  const accentFg = getContrastingAccentFg(accent);

  if (themeMode === 'dark') {
    if (colorTheme === 'nordic-dusk') {
      return {
        surfaceBg: isSoft ? 'rgba(46, 52, 64, 0.97)' : 'rgba(36, 41, 51, 0.97)',
        inputBg: isSoft ? 'rgba(35, 40, 50, 0.85)' : 'rgba(26, 30, 38, 0.9)',
        subtleBg: 'rgba(255, 255, 255, 0.05)',
        hoverBg: 'rgba(255, 255, 255, 0.09)',
        border: 'rgba(216, 222, 233, 0.14)',
        inputBorder: 'rgba(216, 222, 233, 0.16)',
        fg: '#eceff4',
        mutedFg: '#9aa5b8',
        accent,
        accentFg,
        selectionBg: 'rgba(136, 192, 208, 0.28)',
        backdrop: 'rgba(12, 15, 22, 0.36)',
        shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.58), 0 6px 20px -4px rgba(0, 0, 0, 0.35)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.07)'
      };
    }
    if (colorTheme === 'everforest-mist') {
      return {
        surfaceBg: isSoft ? 'rgba(45, 53, 59, 0.97)' : 'rgba(35, 42, 46, 0.97)',
        inputBg: isSoft ? 'rgba(35, 42, 47, 0.85)' : 'rgba(26, 32, 35, 0.9)',
        subtleBg: 'rgba(255, 250, 235, 0.05)',
        hoverBg: 'rgba(255, 250, 235, 0.09)',
        border: 'rgba(211, 198, 170, 0.15)',
        inputBorder: 'rgba(211, 198, 170, 0.17)',
        fg: '#e6e2cc',
        mutedFg: '#9da9a0',
        accent,
        accentFg,
        selectionBg: 'rgba(131, 192, 146, 0.28)',
        backdrop: 'rgba(12, 16, 18, 0.36)',
        shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.58), 0 6px 20px -4px rgba(0, 0, 0, 0.35)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 250, 235, 0.07)'
      };
    }
    if (colorTheme === 'velvet-frappe') {
      return {
        surfaceBg: isSoft ? 'rgba(48, 52, 70, 0.97)' : 'rgba(36, 39, 58, 0.97)',
        inputBg: isSoft ? 'rgba(37, 40, 56, 0.85)' : 'rgba(27, 30, 46, 0.9)',
        subtleBg: 'rgba(255, 255, 255, 0.05)',
        hoverBg: 'rgba(255, 255, 255, 0.09)',
        border: 'rgba(186, 187, 241, 0.16)',
        inputBorder: 'rgba(186, 187, 241, 0.18)',
        fg: '#c6d0f5',
        mutedFg: '#949cbb',
        accent,
        accentFg,
        selectionBg: 'rgba(153, 180, 247, 0.28)',
        backdrop: 'rgba(13, 14, 24, 0.38)',
        shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.6), 0 6px 20px -4px rgba(0, 0, 0, 0.36)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.07)'
      };
    }
    if (colorTheme === 'warm-oatmeal') {
      return {
        surfaceBg: 'rgba(46, 40, 36, 0.97)',
        inputBg: 'rgba(34, 30, 27, 0.88)',
        subtleBg: 'rgba(255, 248, 238, 0.05)',
        hoverBg: 'rgba(255, 248, 238, 0.09)',
        border: 'rgba(235, 218, 198, 0.15)',
        inputBorder: 'rgba(235, 218, 198, 0.17)',
        fg: '#ede6da',
        mutedFg: '#a89f91',
        accent,
        accentFg,
        selectionBg: 'rgba(229, 152, 102, 0.28)',
        backdrop: 'rgba(18, 15, 13, 0.38)',
        shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.6), 0 6px 20px -4px rgba(0, 0, 0, 0.36)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 248, 238, 0.07)'
      };
    }
    return {
      surfaceBg: isSoft ? 'rgba(42, 43, 49, 0.97)' : 'rgba(24, 24, 28, 0.96)',
      inputBg: isSoft ? 'rgba(32, 33, 38, 0.88)' : 'rgba(16, 16, 20, 0.9)',
      subtleBg: 'rgba(255, 255, 255, 0.045)',
      hoverBg: 'rgba(255, 255, 255, 0.085)',
      border: 'rgba(255, 255, 255, 0.11)',
      inputBorder: 'rgba(255, 255, 255, 0.13)',
      fg: '#f4f4f5',
      mutedFg: '#a1a1aa',
      accent,
      accentFg,
      selectionBg: 'rgba(56, 189, 248, 0.26)',
      backdrop: 'rgba(9, 9, 11, 0.36)',
      shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.62), 0 6px 20px -4px rgba(0, 0, 0, 0.38)',
      innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.07)'
    };
  }

  if (colorTheme === 'warm-oatmeal') {
    return {
      surfaceBg: 'rgba(244, 238, 227, 0.98)',
      inputBg: 'rgba(252, 249, 243, 0.92)',
      subtleBg: 'rgba(68, 52, 38, 0.05)',
      hoverBg: 'rgba(68, 52, 38, 0.09)',
      border: 'rgba(120, 86, 56, 0.17)',
      inputBorder: 'rgba(120, 86, 56, 0.19)',
      fg: '#292524',
      mutedFg: '#78716c',
      accent,
      accentFg,
      selectionBg: 'rgba(184, 86, 34, 0.18)',
      backdrop: 'rgba(28, 25, 23, 0.18)',
      shadow: '0 20px 52px -12px rgba(41, 37, 36, 0.24), 0 4px 16px -2px rgba(41, 37, 36, 0.08)',
      innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.65)'
    };
  }

  if (colorTheme === 'everforest-mist') {
    return {
      surfaceBg: 'rgba(243, 239, 226, 0.98)',
      inputBg: 'rgba(251, 249, 242, 0.92)',
      subtleBg: 'rgba(45, 53, 59, 0.05)',
      hoverBg: 'rgba(45, 53, 59, 0.09)',
      border: 'rgba(58, 125, 88, 0.16)',
      inputBorder: 'rgba(58, 125, 88, 0.19)',
      fg: '#2d353b',
      mutedFg: '#6b7670',
      accent,
      accentFg,
      selectionBg: 'rgba(58, 125, 88, 0.18)',
      backdrop: 'rgba(28, 32, 30, 0.18)',
      shadow: '0 20px 52px -12px rgba(30, 41, 35, 0.22), 0 4px 16px -2px rgba(30, 41, 35, 0.08)',
      innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.65)'
    };
  }

  if (colorTheme === 'nordic-dusk') {
    return {
      surfaceBg: 'rgba(235, 241, 247, 0.98)',
      inputBg: 'rgba(247, 250, 253, 0.92)',
      subtleBg: 'rgba(30, 41, 59, 0.05)',
      hoverBg: 'rgba(30, 41, 59, 0.09)',
      border: 'rgba(51, 65, 85, 0.15)',
      inputBorder: 'rgba(51, 65, 85, 0.18)',
      fg: '#1e293b',
      mutedFg: '#64748b',
      accent,
      accentFg,
      selectionBg: 'rgba(44, 110, 163, 0.18)',
      backdrop: 'rgba(15, 23, 42, 0.18)',
      shadow: '0 20px 52px -12px rgba(15, 23, 42, 0.22), 0 4px 16px -2px rgba(15, 23, 42, 0.08)',
      innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.7)'
    };
  }

  if (colorTheme === 'velvet-frappe') {
    return {
      surfaceBg: 'rgba(240, 236, 247, 0.98)',
      inputBg: 'rgba(249, 247, 253, 0.92)',
      subtleBg: 'rgba(76, 59, 130, 0.05)',
      hoverBg: 'rgba(76, 59, 130, 0.09)',
      border: 'rgba(109, 79, 194, 0.16)',
      inputBorder: 'rgba(109, 79, 194, 0.19)',
      fg: '#29253b',
      mutedFg: '#6e6787',
      accent,
      accentFg,
      selectionBg: 'rgba(109, 79, 194, 0.18)',
      backdrop: 'rgba(25, 20, 40, 0.18)',
      shadow: '0 20px 52px -12px rgba(30, 20, 60, 0.22), 0 4px 16px -2px rgba(30, 20, 60, 0.08)',
      innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.7)'
    };
  }

  return {
    surfaceBg: 'rgba(255, 255, 255, 0.97)',
    inputBg: '#f8fafc',
    subtleBg: 'rgba(15, 23, 42, 0.045)',
    hoverBg: 'rgba(15, 23, 42, 0.08)',
    border: 'rgba(15, 23, 42, 0.11)',
    inputBorder: 'rgba(15, 23, 42, 0.13)',
    fg: '#18181b',
    mutedFg: '#71717a',
    accent,
    accentFg,
    selectionBg: 'rgba(2, 132, 199, 0.18)',
    backdrop: 'rgba(15, 23, 42, 0.18)',
    shadow: '0 20px 52px -12px rgba(15, 23, 42, 0.22), 0 4px 16px -2px rgba(15, 23, 42, 0.08)',
    innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.85)'
  };
}
