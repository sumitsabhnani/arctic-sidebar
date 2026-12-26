import type {
  UrlEditorEventMessage,
  UrlEditorRequest,
  UrlEditorSubmitAction,
  UrlEditorSyncPayload,
  UrlQueryParamEntry
} from '../sidepanel/utils/urlEditor';

(() => {
  if (typeof window === 'undefined' || window.top !== window.self) {
    return;
  }

  const EXPLICIT_URL_SCHEME_RE = /^(?:https?|file|chrome|chrome-extension|edge|ftp):\/\//i;
  const SPECIAL_URL_SCHEME_RE = /^(?:about|view-source|data|blob):/i;
  const DISALLOWED_SCHEME_RE = /^(?:javascript|vbscript):/i;
  const UNIX_LOCAL_FILE_PATH_RE =
    /^\/(?:Users|home|var|tmp|opt|mnt|Volumes|Library|Applications|private|etc)\/.+/;
  const WINDOWS_LOCAL_FILE_PATH_RE = /^[a-zA-Z]:[\\/].+/;
  const LOCALHOST_NAVIGATION_RE = /^localhost(:\d+)?([/?#].*)?$/i;
  const IPV4_NAVIGATION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?([/?#].*)?$/;
  const IPV6_LOCAL_NAVIGATION_RE = /^\[::1\](:\d+)?([/?#].*)?$/;
  const DOMAIN_NAVIGATION_RE = /^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d+)?([/?#].*)?$/i;
  const SAFE_CSS_COLOR_RE =
    /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|color)\([0-9a-z.,%\s/-]+\))$/i;

  function sanitizeUrlEditorInput(raw: string): string {
    if (!raw) return '';
    return raw.replace(/[\r\n]+/g, '');
  }

  function sanitizeUrlEditorDraft(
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

  function hasDisallowedUrlScheme(rawInput: string): boolean {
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

  function sanitizeOverlayAccentColor(rawColor: string, fallback: string): string {
    const clean = (rawColor || '').trim();
    return SAFE_CSS_COLOR_RE.test(clean) ? clean : fallback;
  }

  function isSafeFaviconDataUrl(url?: string): url is string {
    return typeof url === 'string' && /^data:image\/[^\r\n]+$/i.test(url.trim());
  }

  function isDirectNavigationUrl(input: string): boolean {
    const trimmed = input.trim();
    if (!trimmed) return false;
    if (EXPLICIT_URL_SCHEME_RE.test(trimmed) || SPECIAL_URL_SCHEME_RE.test(trimmed)) return true;
    if (UNIX_LOCAL_FILE_PATH_RE.test(trimmed) || WINDOWS_LOCAL_FILE_PATH_RE.test(trimmed)) {
      return true;
    }
    if (
      LOCALHOST_NAVIGATION_RE.test(trimmed) ||
      IPV4_NAVIGATION_RE.test(trimmed) ||
      IPV6_LOCAL_NAVIGATION_RE.test(trimmed)
    ) {
      return true;
    }
    if (!/\s/.test(trimmed) && DOMAIN_NAVIGATION_RE.test(trimmed)) {
      return true;
    }
    return false;
  }

  function normalizeNavigationInput(input: string): string | null {
    const trimmed = input.trim();
    if (!isDirectNavigationUrl(trimmed)) return null;
    if (/^file:\/\//i.test(trimmed)) {
      try {
        return new URL(trimmed).href;
      } catch {
        return trimmed;
      }
    }
    if (EXPLICIT_URL_SCHEME_RE.test(trimmed) || SPECIAL_URL_SCHEME_RE.test(trimmed)) {
      return trimmed;
    }
    if (UNIX_LOCAL_FILE_PATH_RE.test(trimmed)) {
      try {
        return new URL(`file://${trimmed}`).href;
      } catch {
        return `file://${trimmed}`;
      }
    }
    if (WINDOWS_LOCAL_FILE_PATH_RE.test(trimmed)) {
      const normalizedPath = trimmed.replace(/\\/g, '/');
      try {
        return new URL(`file:///${normalizedPath}`).href;
      } catch {
        return `file:///${normalizedPath}`;
      }
    }
    return `https://${trimmed}`;
  }

  function inspectUrlForEditor(rawInput: string) {
    const cleaned = sanitizeUrlEditorInput(rawInput).trim();
    if (!cleaned) {
      return {
        isSecure: false,
        isInternal: true,
        host: '',
        canEditParams: false,
        params: [] as UrlQueryParamEntry[]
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
        params: [] as UrlQueryParamEntry[]
      };
    }
    if (hasDisallowedUrlScheme(cleaned) || !isDirectNavigationUrl(cleaned)) {
      return {
        isSecure: false,
        isInternal: true,
        host: '',
        canEditParams: false,
        params: [] as UrlQueryParamEntry[]
      };
    }
    const normalized = normalizeNavigationInput(cleaned);
    if (!normalized || SPECIAL_URL_SCHEME_RE.test(normalized)) {
      return {
        isSecure: false,
        isInternal: false,
        host: '',
        canEditParams: false,
        params: [] as UrlQueryParamEntry[]
      };
    }
    try {
      const parsed = new URL(normalized);
      const isSecure = parsed.protocol === 'https:';
      const isHttpOrFile =
        parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'file:';
      const host =
        parsed.protocol === 'file:' ? 'Local File' : parsed.hostname.replace(/^www\./i, '');
      const hashIdx = cleaned.indexOf('#');
      const withoutHash = hashIdx >= 0 ? cleaned.slice(0, hashIdx) : cleaned;
      const qIdx = withoutHash.indexOf('?');
      const rawQuery = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '';
      const searchParams = new URLSearchParams(rawQuery);
      const params: UrlQueryParamEntry[] = [];
      let index = 0;
      searchParams.forEach((value, key) => {
        params.push({ id: `qp-${index++}`, key, value });
      });
      return { isSecure, isInternal: false, host, canEditParams: isHttpOrFile, params };
    } catch {
      return {
        isSecure: false,
        isInternal: false,
        host: '',
        canEditParams: false,
        params: [] as UrlQueryParamEntry[]
      };
    }
  }

  function rebuildUrlWithQueryParams(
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
    const sp = new URLSearchParams();
    for (const item of params) {
      const k = sanitizeUrlEditorInput(item.key).trim();
      if (!k) continue;
      sp.append(k, sanitizeUrlEditorInput(item.value));
    }
    const qs = sp.toString();
    return `${basePart}${qs ? `?${qs}` : ''}${rawHash}`;
  }

  function resolveUrlEditorSubmission(rawInput: string, allowSearchQuery: boolean) {
    const trimmed = sanitizeUrlEditorInput(rawInput).trim();
    if (!trimmed) {
      return {
        ok: false as const,
        error: allowSearchQuery ? 'Enter a URL or search query.' : 'Please enter a URL.'
      };
    }
    if (hasDisallowedUrlScheme(trimmed)) {
      return { ok: false as const, error: 'Unsupported URL scheme.' };
    }
    const normalized = normalizeNavigationInput(trimmed);
    if (normalized) {
      if (hasDisallowedUrlScheme(normalized)) {
        return { ok: false as const, error: 'Unsupported URL scheme.' };
      }
      if (SPECIAL_URL_SCHEME_RE.test(normalized)) {
        return { ok: true as const, value: normalized };
      }
      try {
        const parsed = new URL(normalized);
        if (parsed.protocol === 'javascript:' || parsed.protocol === 'vbscript:') {
          return { ok: false as const, error: 'Unsupported URL scheme.' };
        }
        if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.hostname) {
          return { ok: false as const, error: 'Enter a valid URL (e.g. https://example.com).' };
        }
        return { ok: true as const, value: normalized };
      } catch {
        if (!allowSearchQuery) {
          return { ok: false as const, error: 'Enter a valid URL (e.g. https://example.com).' };
        }
        return { ok: true as const, value: trimmed };
      }
    }
    if (allowSearchQuery) {
      return { ok: true as const, value: trimmed };
    }
    return { ok: false as const, error: 'Enter a valid URL (e.g. https://example.com).' };
  }

  function getContrastingAccentFg(hexOrColor: string): string {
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

  function getUrlEditorOverlayPalette(
    colorTheme: string,
    themeMode: 'dark' | 'light',
    isSoft: boolean,
    accentColor: string
  ) {
    const accent = sanitizeOverlayAccentColor(
      accentColor,
      themeMode === 'dark' ? '#38bdf8' : '#0284c7'
    );
    const accentFg = getContrastingAccentFg(accent);

    if (themeMode === 'dark') {
      if (colorTheme === 'nordic-dusk') {
        return {
          surfaceBg: isSoft ? 'rgba(46, 52, 64, 0.97)' : 'rgba(36, 41, 51, 0.97)',
          inputBg: isSoft ? 'rgba(35, 40, 50, 0.86)' : 'rgba(26, 30, 38, 0.92)',
          subtleBg: 'rgba(255, 255, 255, 0.05)',
          hoverBg: 'rgba(255, 255, 255, 0.09)',
          border: 'rgba(216, 222, 233, 0.14)',
          inputBorder: 'rgba(216, 222, 233, 0.16)',
          fg: '#eceff4',
          mutedFg: '#9aa5b8',
          accent,
          accentFg,
          selectionBg: 'rgba(136, 192, 208, 0.28)',
          backdrop: 'rgba(12, 15, 22, 0.34)',
          shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.58), 0 6px 20px -4px rgba(0, 0, 0, 0.35)',
          innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.07)'
        };
      }
      if (colorTheme === 'everforest-mist') {
        return {
          surfaceBg: isSoft ? 'rgba(45, 53, 59, 0.97)' : 'rgba(35, 42, 46, 0.97)',
          inputBg: isSoft ? 'rgba(35, 42, 47, 0.86)' : 'rgba(26, 32, 35, 0.92)',
          subtleBg: 'rgba(255, 250, 235, 0.05)',
          hoverBg: 'rgba(255, 250, 235, 0.09)',
          border: 'rgba(211, 198, 170, 0.15)',
          inputBorder: 'rgba(211, 198, 170, 0.17)',
          fg: '#e6e2cc',
          mutedFg: '#9da9a0',
          accent,
          accentFg,
          selectionBg: 'rgba(131, 192, 146, 0.28)',
          backdrop: 'rgba(12, 16, 18, 0.34)',
          shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.58), 0 6px 20px -4px rgba(0, 0, 0, 0.35)',
          innerHighlight: 'inset 0 1px 0 rgba(255, 250, 235, 0.07)'
        };
      }
      if (colorTheme === 'velvet-frappe') {
        return {
          surfaceBg: isSoft ? 'rgba(48, 52, 70, 0.97)' : 'rgba(36, 39, 58, 0.97)',
          inputBg: isSoft ? 'rgba(37, 40, 56, 0.86)' : 'rgba(27, 30, 46, 0.92)',
          subtleBg: 'rgba(255, 255, 255, 0.05)',
          hoverBg: 'rgba(255, 255, 255, 0.09)',
          border: 'rgba(186, 187, 241, 0.16)',
          inputBorder: 'rgba(186, 187, 241, 0.18)',
          fg: '#c6d0f5',
          mutedFg: '#949cbb',
          accent,
          accentFg,
          selectionBg: 'rgba(153, 180, 247, 0.28)',
          backdrop: 'rgba(13, 14, 24, 0.36)',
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
          backdrop: 'rgba(18, 15, 13, 0.36)',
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
        backdrop: 'rgba(9, 9, 11, 0.34)',
        shadow: '0 24px 60px -12px rgba(0, 0, 0, 0.62), 0 6px 20px -4px rgba(0, 0, 0, 0.38)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.07)'
      };
    }

    if (colorTheme === 'warm-oatmeal') {
      return {
        surfaceBg: 'rgba(244, 238, 227, 0.98)',
        inputBg: 'rgba(252, 249, 243, 0.94)',
        subtleBg: 'rgba(68, 52, 38, 0.05)',
        hoverBg: 'rgba(68, 52, 38, 0.09)',
        border: 'rgba(120, 86, 56, 0.17)',
        inputBorder: 'rgba(120, 86, 56, 0.19)',
        fg: '#292524',
        mutedFg: '#78716c',
        accent,
        accentFg,
        selectionBg: 'rgba(184, 86, 34, 0.18)',
        backdrop: 'rgba(28, 25, 23, 0.16)',
        shadow: '0 20px 52px -12px rgba(41, 37, 36, 0.22), 0 4px 16px -2px rgba(41, 37, 36, 0.08)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.65)'
      };
    }

    if (colorTheme === 'everforest-mist') {
      return {
        surfaceBg: 'rgba(243, 239, 226, 0.98)',
        inputBg: 'rgba(251, 249, 242, 0.94)',
        subtleBg: 'rgba(45, 53, 59, 0.05)',
        hoverBg: 'rgba(45, 53, 59, 0.09)',
        border: 'rgba(58, 125, 88, 0.16)',
        inputBorder: 'rgba(58, 125, 88, 0.19)',
        fg: '#2d353b',
        mutedFg: '#6b7670',
        accent,
        accentFg,
        selectionBg: 'rgba(58, 125, 88, 0.18)',
        backdrop: 'rgba(28, 32, 30, 0.16)',
        shadow: '0 20px 52px -12px rgba(30, 41, 35, 0.22), 0 4px 16px -2px rgba(30, 41, 35, 0.08)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.65)'
      };
    }

    if (colorTheme === 'nordic-dusk') {
      return {
        surfaceBg: 'rgba(235, 241, 247, 0.98)',
        inputBg: 'rgba(247, 250, 253, 0.94)',
        subtleBg: 'rgba(30, 41, 59, 0.05)',
        hoverBg: 'rgba(30, 41, 59, 0.09)',
        border: 'rgba(51, 65, 85, 0.15)',
        inputBorder: 'rgba(51, 65, 85, 0.18)',
        fg: '#1e293b',
        mutedFg: '#64748b',
        accent,
        accentFg,
        selectionBg: 'rgba(44, 110, 163, 0.18)',
        backdrop: 'rgba(15, 23, 42, 0.16)',
        shadow: '0 20px 52px -12px rgba(15, 23, 42, 0.22), 0 4px 16px -2px rgba(15, 23, 42, 0.08)',
        innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.7)'
      };
    }

    if (colorTheme === 'velvet-frappe') {
      return {
        surfaceBg: 'rgba(240, 236, 247, 0.98)',
        inputBg: 'rgba(249, 247, 253, 0.94)',
        subtleBg: 'rgba(76, 59, 130, 0.05)',
        hoverBg: 'rgba(76, 59, 130, 0.09)',
        border: 'rgba(109, 79, 194, 0.16)',
        inputBorder: 'rgba(109, 79, 194, 0.19)',
        fg: '#29253b',
        mutedFg: '#6e6787',
        accent,
        accentFg,
        selectionBg: 'rgba(109, 79, 194, 0.18)',
        backdrop: 'rgba(25, 20, 40, 0.16)',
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
      backdrop: 'rgba(15, 23, 42, 0.16)',
      shadow: '0 20px 52px -12px rgba(15, 23, 42, 0.22), 0 4px 16px -2px rgba(15, 23, 42, 0.08)',
      innerHighlight: 'inset 0 1px 0 rgba(255, 255, 255, 0.85)'
    };
  }

  const HOST_ID = 'arctic-url-editor-host';
  const SUPERSEDE_EVENT = 'arctic-url-editor-supersede';

  interface WindowWithUrlEditor extends Window {
    __arcticUrlEditorCleanup?: () => void;
  }

  const win = window as WindowWithUrlEditor;
  if (typeof win.__arcticUrlEditorCleanup === 'function') {
    try {
      win.__arcticUrlEditorCleanup();
    } catch {
      // ignore stale cleanup errors
    }
  }

  try {
    document.dispatchEvent(new CustomEvent(SUPERSEDE_EVENT));
    document.querySelectorAll(`#${HOST_ID}`).forEach((el) => el.remove());
  } catch {
    // ignore
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function createSvgIcon(
    paths: ReadonlyArray<Record<string, string | undefined>>,
    size = 14
  ): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    for (const attrs of paths) {
      const tag = attrs._tag || 'path';
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        if (k !== '_tag' && typeof v === 'string') node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  const ICON_LOCK = [
    { _tag: 'rect', width: '18', height: '11', x: '3', y: '11', rx: '2', ry: '2' },
    { _tag: 'path', d: 'M7 11V7a5 5 0 0 1 10 0v4' }
  ];
  const ICON_GLOBE = [
    { _tag: 'circle', cx: '12', cy: '12', r: '10' },
    { _tag: 'path', d: 'M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20' },
    { _tag: 'path', d: 'M2 12h20' }
  ];
  const ICON_SPARKLES = [
    {
      _tag: 'path',
      d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z'
    }
  ];
  const ICON_COPY = [
    { _tag: 'rect', width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' },
    { _tag: 'path', d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }
  ];
  const ICON_CHECK = [{ _tag: 'path', d: 'M20 6 9 17l-5-5' }];
  const ICON_CLOSE = [
    { _tag: 'path', d: 'M18 6 6 18' },
    { _tag: 'path', d: 'm6 6 12 12' }
  ];
  const ICON_SLIDERS = [
    { _tag: 'line', x1: '21', x2: '14', y1: '4', y2: '4' },
    { _tag: 'line', x1: '10', x2: '3', y1: '4', y2: '4' },
    { _tag: 'line', x1: '21', x2: '12', y1: '12', y2: '12' },
    { _tag: 'line', x1: '8', x2: '3', y1: '12', y2: '12' },
    { _tag: 'line', x1: '21', x2: '16', y1: '20', y2: '20' },
    { _tag: 'line', x1: '12', x2: '3', y1: '20', y2: '20' },
    { _tag: 'line', x1: '14', x2: '14', y1: '2', y2: '6' },
    { _tag: 'line', x1: '8', x2: '8', y1: '10', y2: '14' },
    { _tag: 'line', x1: '16', x2: '16', y1: '18', y2: '22' }
  ];

  let hostEl: HTMLDivElement | null = null;
  let dialogEl: HTMLDialogElement | null = null;
  let textareaEl: HTMLTextAreaElement | null = null;
  let mirrorEl: HTMLDivElement | null = null;
  let inputShellEl: HTMLDivElement | null = null;
  let errorEl: HTMLParagraphElement | null = null;
  let paramsSectionEl: HTMLDivElement | null = null;
  let paramsListEl: HTMLDivElement | null = null;
  let paramsToggleBtn: HTMLButtonElement | null = null;
  let liveUrlBannerEl: HTMLDivElement | null = null;
  let protocolIconHolder: HTMLSpanElement | null = null;
  let initialHostForFavicon = '';
  let faviconFailed = false;

  let activeRequest: UrlEditorRequest | null = null;
  let proxyState = {
    active: false,
    selectionStart: 0,
    selectionEnd: 0
  };
  let isParamsExpanded = false;
  let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  let focusHandoffTimer: ReturnType<typeof setTimeout> | null = null;
  let pointerResetTimer: ReturnType<typeof setTimeout> | null = null;
  let pointerDownInOverlay = false;
  let closingInternally = false;
  let editableParams: UrlQueryParamEntry[] = [];
  let nextParamSeq = 1;

  function sendOverlayEvent(msg: UrlEditorEventMessage): void {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => {});
      }
    } catch {
      // ignore if extension context invalidated
    }
  }

  function destroyHost(): void {
    if (copyFeedbackTimer) {
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }
    if (focusHandoffTimer) {
      clearTimeout(focusHandoffTimer);
      focusHandoffTimer = null;
    }
    if (pointerResetTimer) {
      clearTimeout(pointerResetTimer);
      pointerResetTimer = null;
    }
    pointerDownInOverlay = false;
    closingInternally = true;
    try {
      if (dialogEl && dialogEl.open) {
        dialogEl.close();
      }
    } catch {
      // ignore
    }
    closingInternally = false;
    if (hostEl) {
      hostEl.remove();
    }
    hostEl = null;
    dialogEl = null;
    textareaEl = null;
    mirrorEl = null;
    inputShellEl = null;
    errorEl = null;
    paramsSectionEl = null;
    paramsListEl = null;
    paramsToggleBtn = null;
    liveUrlBannerEl = null;
    protocolIconHolder = null;
    activeRequest = null;
    initialHostForFavicon = '';
    faviconFailed = false;
    proxyState = { active: false, selectionStart: 0, selectionEnd: 0 };
    isParamsExpanded = false;
    editableParams = [];
  }

  function renderMirror(): void {
    if (!mirrorEl || !textareaEl || !inputShellEl) return;
    const showMirror = proxyState.active && !document.hasFocus();
    inputShellEl.classList.toggle('is-proxy-focused', showMirror);
    textareaEl.classList.toggle('is-mirrored', showMirror);
    mirrorEl.style.display = showMirror ? 'block' : 'none';
    if (!showMirror) return;

    mirrorEl.textContent = '';
    const val = textareaEl.value;
    if (!val) {
      const caret = document.createElement('span');
      caret.className = 'proxy-caret';
      mirrorEl.appendChild(caret);
      const ph = document.createElement('span');
      ph.className = 'proxy-placeholder';
      ph.textContent = textareaEl.placeholder || '';
      mirrorEl.appendChild(ph);
      return;
    }

    const start = Math.max(0, Math.min(val.length, proxyState.selectionStart));
    const end = Math.max(start, Math.min(val.length, proxyState.selectionEnd));

    if (start > 0) {
      mirrorEl.appendChild(document.createTextNode(val.slice(0, start)));
    }
    if (end > start) {
      const mark = document.createElement('mark');
      mark.className = 'proxy-selection';
      mark.textContent = val.slice(start, end);
      mirrorEl.appendChild(mark);
    } else {
      const caret = document.createElement('span');
      caret.className = 'proxy-caret';
      mirrorEl.appendChild(caret);
    }
    if (end < val.length) {
      mirrorEl.appendChild(document.createTextNode(val.slice(end)));
    }
  }

  function setErrorMessage(msg: string): void {
    if (!errorEl || !textareaEl) return;
    if (msg) {
      errorEl.textContent = msg;
      errorEl.style.display = 'block';
      textareaEl.setAttribute('aria-invalid', 'true');
    } else {
      errorEl.textContent = '';
      errorEl.style.display = 'none';
      textareaEl.removeAttribute('aria-invalid');
    }
  }

  function updateProtocolAndParamsUI(syncFromUrl = true): void {
    if (!textareaEl) return;
    const info = inspectUrlForEditor(textareaEl.value);

    if (protocolIconHolder) {
      protocolIconHolder.textContent = '';
      const safeFaviconUrl = isSafeFaviconDataUrl(activeRequest?.faviconDataUrl)
        ? activeRequest!.faviconDataUrl.trim()
        : '';
      const canShowCachedFavicon =
        Boolean(safeFaviconUrl) &&
        !faviconFailed &&
        Boolean(info.host) &&
        info.host === initialHostForFavicon;

      if (canShowCachedFavicon) {
        protocolIconHolder.className = 'proto-icon';
        const img = document.createElement('img');
        img.src = safeFaviconUrl;
        img.alt = '';
        img.className = 'site-favicon';
        img.addEventListener('error', () => {
          faviconFailed = true;
          updateProtocolAndParamsUI(false);
        });
        protocolIconHolder.appendChild(img);
      } else if (info.isInternal) {
        protocolIconHolder.className = 'proto-icon is-internal';
        protocolIconHolder.appendChild(createSvgIcon(ICON_SPARKLES, 14));
      } else if (info.isSecure) {
        protocolIconHolder.className = 'proto-icon is-secure';
        protocolIconHolder.appendChild(createSvgIcon(ICON_LOCK, 13));
      } else {
        protocolIconHolder.className = 'proto-icon';
        protocolIconHolder.appendChild(createSvgIcon(ICON_GLOBE, 14));
      }
    }

    if (liveUrlBannerEl) {
      const liveClean = sanitizeUrlEditorInput(activeRequest?.liveTabUrl || '').trim();
      const currentClean = sanitizeUrlEditorInput(textareaEl.value).trim();
      liveUrlBannerEl.style.display =
        liveClean && liveClean !== currentClean ? 'flex' : 'none';
    }

    if (syncFromUrl) {
      editableParams = info.params.map((p) => ({ ...p }));
    }

    if (paramsToggleBtn) {
      paramsToggleBtn.setAttribute('aria-expanded', String(isParamsExpanded));
      if (info.canEditParams && (editableParams.length > 0 || isParamsExpanded)) {
        paramsToggleBtn.style.display = 'inline-flex';
        const labelSpan = paramsToggleBtn.querySelector('.params-btn-text');
        if (labelSpan) {
          labelSpan.textContent =
            editableParams.length > 0
              ? `Params (${editableParams.length})`
              : 'Params';
        }
        paramsToggleBtn.classList.toggle('is-active', isParamsExpanded);
      } else {
        paramsToggleBtn.style.display = 'none';
      }
    }

    if (paramsSectionEl) {
      const showSection = info.canEditParams && isParamsExpanded;
      paramsSectionEl.style.display = showSection ? 'flex' : 'none';
      if (showSection && syncFromUrl) {
        renderParamsRows();
      }
    }
  }

  function applyParamsToTextarea(): void {
    if (!textareaEl) return;
    const rebuilt = rebuildUrlWithQueryParams(textareaEl.value, editableParams);
    textareaEl.value = rebuilt;
    proxyState.selectionStart = rebuilt.length;
    proxyState.selectionEnd = rebuilt.length;
    setErrorMessage('');
    updateProtocolAndParamsUI(false);
    renderMirror();
  }

  function renderParamsRows(): void {
    if (!paramsListEl) return;
    paramsListEl.textContent = '';

    if (editableParams.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'params-empty';
      empty.textContent = 'No query parameters.';
      paramsListEl.appendChild(empty);
      return;
    }

    const handleParamInputKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && activeRequest?.secondaryActionLabel) {
        e.preventDefault();
        attemptSubmit('secondary');
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) {
          return;
        }
        attemptSubmit('primary');
      }
    };

    editableParams.forEach((param, idx) => {
      const row = document.createElement('div');
      row.className = 'param-row';

      const keyInput = document.createElement('input');
      keyInput.type = 'text';
      keyInput.className = 'param-input param-key';
      keyInput.placeholder = 'key';
      keyInput.ariaLabel = `Parameter ${idx + 1} name`;
      keyInput.value = param.key;
      keyInput.addEventListener('input', () => {
        editableParams[idx] = { ...editableParams[idx], key: keyInput.value };
        applyParamsToTextarea();
      });
      keyInput.addEventListener('keydown', handleParamInputKeyDown);

      const eq = document.createElement('span');
      eq.className = 'param-eq';
      eq.textContent = '=';

      const valInput = document.createElement('input');
      valInput.type = 'text';
      valInput.className = 'param-input param-val';
      valInput.placeholder = 'value';
      valInput.ariaLabel = `Parameter ${idx + 1} value`;
      valInput.value = param.value;
      valInput.addEventListener('input', () => {
        editableParams[idx] = { ...editableParams[idx], value: valInput.value };
        applyParamsToTextarea();
      });
      valInput.addEventListener('keydown', handleParamInputKeyDown);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'param-remove-btn';
      removeBtn.ariaLabel = `Remove parameter ${param.key || idx + 1}`;
      removeBtn.title = 'Remove parameter';
      removeBtn.appendChild(createSvgIcon(ICON_CLOSE, 13));
      removeBtn.addEventListener('click', () => {
        editableParams.splice(idx, 1);
        applyParamsToTextarea();
        renderParamsRows();
      });

      row.appendChild(keyInput);
      row.appendChild(eq);
      row.appendChild(valInput);
      row.appendChild(removeBtn);
      paramsListEl!.appendChild(row);
    });
  }

  function attemptSubmit(action: UrlEditorSubmitAction): {
    submitted: boolean;
    value?: string;
    error?: string;
  } {
    if (!activeRequest || !textareaEl) {
      return { submitted: false, error: 'Editor is not open.' };
    }
    const result = resolveUrlEditorSubmission(
      textareaEl.value,
      activeRequest.allowSearchQuery
    );
    if (!result.ok) {
      setErrorMessage(result.error);
      return { submitted: false, error: result.error };
    }

    const sessionId = activeRequest.sessionId;
    destroyHost();
    sendOverlayEvent({
      type: 'ARCTIC_URL_EDITOR_EVENT',
      sessionId,
      event: 'submitted',
      action,
      value: result.value
    });
    return { submitted: true, value: result.value };
  }

  function notifyOverlayTookFocus(): void {
    if (!activeRequest || !textareaEl || !proxyState.active) return;
    if (!document.hasFocus()) return;
    proxyState.active = false;
    renderMirror();
    sendOverlayEvent({
      type: 'ARCTIC_URL_EDITOR_EVENT',
      sessionId: activeRequest.sessionId,
      event: 'overlayFocused',
      value: textareaEl.value,
      selectionStart: textareaEl.selectionStart ?? textareaEl.value.length,
      selectionEnd: textareaEl.selectionEnd ?? textareaEl.value.length
    });
  }

  function openEditorDialog(req: UrlEditorRequest): boolean {
    destroyHost();
    activeRequest = req;

    const initialClean = sanitizeUrlEditorInput(req.initialUrl);
    initialHostForFavicon = inspectUrlForEditor(initialClean).host;
    faviconFailed = false;

    const initialStart = req.selectAllOnOpen ? 0 : initialClean.length;
    const initialEnd = initialClean.length;
    proxyState = {
      active: true,
      selectionStart: initialStart,
      selectionEnd: initialEnd
    };
    isParamsExpanded = false;

    const palette = getUrlEditorOverlayPalette(
      req.colorTheme,
      req.themeMode,
      req.isSoft,
      req.accentColor
    );

    const host = document.createElement('div');
    host.id = HOST_ID;
    // Avoid `all: initial` on the host element because inline `font-family: initial` beats `:host` in Shadow DOM
    host.style.cssText =
      'position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; margin: 0; padding: 0; border: 0; background: transparent;';

    const shadow = host.attachShadow({ mode: 'open' });

    const stopHostPropagation: EventListener = (e: Event) => {
      e.stopPropagation();
    };
    for (const evtName of [
      'keydown',
      'keyup',
      'keypress',
      'beforeinput',
      'input',
      'copy',
      'cut',
      'paste'
    ]) {
      shadow.addEventListener(evtName, stopHostPropagation);
    }

    const style = document.createElement('style');
    style.textContent = `
      :host {
        --surface-bg: ${palette.surfaceBg};
        --input-bg: ${palette.inputBg};
        --subtle-bg: ${palette.subtleBg};
        --hover-bg: ${palette.hoverBg};
        --border: ${palette.border};
        --input-border: ${palette.inputBorder};
        --fg: ${palette.fg};
        --muted-fg: ${palette.mutedFg};
        --accent: ${palette.accent};
        --accent-fg: ${palette.accentFg};
        --selection-bg: ${palette.selectionBg};
        --backdrop: ${palette.backdrop};
        --shadow: ${palette.shadow};
        --inner-highlight: ${palette.innerHighlight};
        --ui-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif;
        --mono-font: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      }
      * {
        box-sizing: border-box;
      }
      dialog,
      .card,
      button,
      input {
        font-family: var(--ui-font);
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
        letter-spacing: -0.006em;
      }
      dialog {
        border: none;
        padding: 0;
        background: transparent;
        color: var(--fg);
        width: min(640px, calc(100vw - 40px));
        max-width: min(640px, calc(100vw - 40px));
        margin: min(15vh, 120px) auto auto auto;
        overflow: visible;
        pointer-events: auto;
        outline: none;
      }
      dialog:not([open]) {
        display: none;
      }
      dialog:modal {
        overscroll-behavior: contain;
      }
      dialog::backdrop {
        background: var(--backdrop);
        backdrop-filter: blur(2.5px);
        -webkit-backdrop-filter: blur(2.5px);
        overflow: hidden;
        overscroll-behavior: contain;
      }
      .card {
        display: flex;
        flex-direction: column;
        background: var(--surface-bg);
        backdrop-filter: blur(24px) saturate(150%);
        -webkit-backdrop-filter: blur(24px) saturate(150%);
        border: 1px solid var(--border);
        border-radius: 16px;
        box-shadow: var(--inner-highlight), var(--shadow);
        overflow: hidden;
        animation: arcticPopIn 130ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      @keyframes arcticPopIn {
        from { opacity: 0; transform: translateY(-5px) scale(0.988); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes arcticBlink {
        0%, 49% { opacity: 1; }
        50%, 100% { opacity: 0; }
      }
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 9px 10px 8px 14px;
      }
      .title-group {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
      }
      .proto-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 16px;
        color: var(--muted-fg);
        flex-shrink: 0;
      }
      .proto-icon.is-secure {
        color: #10b981;
      }
      .proto-icon.is-internal {
        color: var(--accent);
      }
      .site-favicon {
        width: 15px;
        height: 15px;
        object-fit: contain;
        border-radius: 3px;
        display: block;
      }
      .mode-chip {
        display: inline-flex;
        align-items: center;
        padding: 1.5px 6.5px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 550;
        background: var(--subtle-bg);
        color: var(--accent);
        flex-shrink: 0;
      }
      h1.dialog-title {
        margin: 0;
        font-size: 12.5px;
        font-weight: 550;
        color: var(--fg);
        opacity: 0.88;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .header-actions {
        display: flex;
        align-items: center;
        gap: 3px;
        flex-shrink: 0;
      }
      .ghost-pill-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        padding: 0 8px;
        border-radius: 7px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--muted-fg);
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background 110ms ease, color 110ms ease, border-color 110ms ease;
      }
      .ghost-pill-btn:hover {
        background: var(--hover-bg);
        color: var(--fg);
      }
      .ghost-pill-btn.is-active {
        background: var(--subtle-bg);
        border-color: color-mix(in srgb, var(--accent) 36%, var(--border));
        color: var(--accent);
      }
      .ghost-pill-btn.is-copied {
        background: rgba(16, 185, 129, 0.12);
        color: #10b981;
      }
      .header-sep {
        width: 1px;
        height: 13px;
        background: var(--border);
        margin: 0 2px;
      }
      .close-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        padding: 0;
        border-radius: 7px;
        border: none;
        background: transparent;
        color: var(--muted-fg);
        cursor: pointer;
        transition: background 110ms ease, color 110ms ease;
      }
      .close-btn:hover {
        background: var(--hover-bg);
        color: var(--fg);
      }
      .body {
        display: flex;
        flex-direction: column;
        padding: 0 12px 11px 12px;
        gap: 8px;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
      .input-shell {
        position: relative;
        border-radius: 11px;
        background: var(--input-bg);
        border: 1px solid var(--input-border);
        transition: border-color 130ms ease, box-shadow 130ms ease;
      }
      .input-shell:focus-within,
      .input-shell.is-proxy-focused {
        border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 13%, transparent);
      }
      textarea.url-input,
      .proxy-mirror {
        font-family: var(--mono-font);
        font-size: 13.5px;
        line-height: 1.55;
        letter-spacing: -0.01em;
        padding: 10px 13px;
        width: 100%;
        word-break: break-all;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }
      textarea.url-input {
        display: block;
        field-sizing: content;
        height: auto;
        min-block-size: 1.55lh;
        max-block-size: 7.5lh;
        border: none;
        outline: none;
        background: transparent;
        color: var(--fg);
        resize: none;
        overflow-y: auto;
      }
      textarea.url-input::placeholder {
        color: var(--muted-fg);
      }
      textarea.url-input::selection {
        background: var(--selection-bg);
        color: var(--fg);
      }
      textarea.url-input.is-mirrored {
        color: transparent;
        caret-color: transparent;
      }
      textarea.url-input.is-mirrored::selection {
        background: transparent;
        color: transparent;
      }
      .proxy-mirror {
        display: none;
        position: absolute;
        inset: 0;
        pointer-events: none;
        color: var(--fg);
        overflow: hidden;
      }
      .proxy-selection {
        background: var(--selection-bg);
        color: var(--fg);
        border-radius: 3px;
        padding: 1px 0;
      }
      .proxy-caret {
        display: inline-block;
        width: 1.75px;
        height: 1.15em;
        vertical-align: text-bottom;
        background: var(--accent);
        margin-right: -1.75px;
        animation: arcticBlink 1s steps(1) infinite;
      }
      .proxy-placeholder {
        color: var(--muted-fg);
      }
      .live-url-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 10px;
        border-radius: 9px;
        background: var(--subtle-bg);
        border: 1px solid var(--border);
        font-size: 11.5px;
        color: var(--muted-fg);
      }
      .live-url-text {
        min-width: 0;
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .live-url-btn {
        flex-shrink: 0;
        padding: 2.5px 8px;
        border-radius: 6px;
        border: 1px solid var(--border);
        background: var(--input-bg);
        color: var(--accent);
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
      }
      .live-url-btn:hover {
        border-color: var(--accent);
      }
      .params-section {
        display: none;
        flex-direction: column;
        gap: 6px;
        padding: 9px 10px;
        border-radius: 10px;
        background: var(--subtle-bg);
        border: 1px solid var(--border);
      }
      .params-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-height: 165px;
        overflow-y: auto;
      }
      .params-empty {
        font-size: 11.5px;
        color: var(--muted-fg);
        padding: 2px 4px;
      }
      .param-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .param-input {
        height: 27px;
        padding: 0 8px;
        border-radius: 7px;
        border: 1px solid var(--input-border);
        background: var(--input-bg);
        color: var(--fg);
        font-family: var(--mono-font);
        font-size: 12px;
        outline: none;
      }
      .param-input:focus {
        border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
      }
      .param-key {
        width: 34%;
        min-width: 90px;
      }
      .param-val {
        flex: 1;
        min-width: 0;
      }
      .param-eq {
        color: var(--muted-fg);
        font-family: var(--mono-font);
        font-size: 12px;
      }
      .param-remove-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 25px;
        height: 25px;
        border-radius: 6px;
        border: none;
        background: transparent;
        color: var(--muted-fg);
        cursor: pointer;
        flex-shrink: 0;
      }
      .param-remove-btn:hover {
        background: rgba(239, 68, 68, 0.12);
        color: #ef4444;
      }
      .param-add-btn {
        align-self: flex-start;
        padding: 2.5px 8px;
        border-radius: 6px;
        border: 1px dashed var(--border);
        background: transparent;
        color: var(--muted-fg);
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
      }
      .param-add-btn:hover {
        color: var(--fg);
        border-color: var(--accent);
      }
      .error-msg {
        display: none;
        margin: 0;
        padding: 0 2px;
        font-size: 11.5px;
        font-weight: 500;
        color: #ef4444;
      }
      .footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 8px 12px;
        border-top: 1px solid var(--border);
        background: var(--subtle-bg);
      }
      .footer-hint {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 11.5px;
        color: var(--muted-fg);
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      kbd {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 18px;
        padding: 0 5px;
        border-radius: 4.5px;
        font-family: var(--ui-font);
        font-size: 10.5px;
        font-weight: 550;
        line-height: 1;
      }
      .hint-kbd {
        border: 1px solid var(--border);
        background: var(--input-bg);
        color: var(--muted-fg);
      }
      .footer-btns {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        margin-left: auto;
      }
      .btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 29px;
        padding: 0 10px 0 11px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 560;
        cursor: pointer;
        transition: filter 110ms ease, transform 80ms ease, background 110ms ease, border-color 110ms ease;
      }
      .btn:active {
        transform: scale(0.985);
      }
      .btn-secondary {
        border: 1px solid var(--border);
        background: var(--input-bg);
        color: var(--fg);
      }
      .btn-secondary:hover {
        background: var(--hover-bg);
        border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
      }
      .btn-secondary kbd {
        background: var(--subtle-bg);
        border: 1px solid var(--border);
        color: var(--muted-fg);
      }
      .btn-primary {
        border: 1px solid transparent;
        background: var(--accent);
        color: var(--accent-fg);
      }
      .btn-primary:hover {
        filter: brightness(1.06);
      }
      .btn-primary kbd {
        background: color-mix(in srgb, var(--accent-fg) 16%, transparent);
        color: var(--accent-fg);
      }
    `;

    const dialog = document.createElement('dialog');
    dialog.setAttribute('closedby', 'any');
    dialog.setAttribute('aria-labelledby', 'arctic-url-editor-title');

    const form = document.createElement('form');
    form.className = 'card';
    form.noValidate = true;

    // Header
    const header = document.createElement('div');
    header.className = 'header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'title-group';

    const protoHolder = document.createElement('span');
    protoHolder.className = 'proto-icon';
    protocolIconHolder = protoHolder;

    titleGroup.appendChild(protoHolder);

    // Subtle contextual chip only when editing a saved bookmark or non-address-bar tab
    if (req.mode !== 'addressBar') {
      const chip = document.createElement('span');
      chip.className = 'mode-chip';
      chip.textContent = req.badgeLabel;
      titleGroup.appendChild(chip);
    }

    const titleEl = document.createElement('h1');
    titleEl.id = 'arctic-url-editor-title';
    titleEl.className = 'dialog-title';
    titleEl.textContent = req.title;
    titleGroup.appendChild(titleEl);

    const headerActions = document.createElement('div');
    headerActions.className = 'header-actions';

    // Query Params button
    const paramsBtn = document.createElement('button');
    paramsBtn.type = 'button';
    paramsBtn.className = 'ghost-pill-btn';
    paramsBtn.title = 'Inspect or edit URL query parameters';
    paramsBtn.appendChild(createSvgIcon(ICON_SLIDERS, 12));
    const paramsBtnText = document.createElement('span');
    paramsBtnText.className = 'params-btn-text';
    paramsBtnText.textContent = 'Params';
    paramsBtn.appendChild(paramsBtnText);
    paramsBtn.addEventListener('click', () => {
      isParamsExpanded = !isParamsExpanded;
      const shouldSyncFromUrl = isParamsExpanded && editableParams.length === 0;
      updateProtocolAndParamsUI(shouldSyncFromUrl);
      if (isParamsExpanded && !shouldSyncFromUrl) {
        renderParamsRows();
      }
    });
    paramsToggleBtn = paramsBtn;

    // Copy button
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ghost-pill-btn';
    copyBtn.title = 'Copy URL';
    const setCopyVisual = (copied: boolean) => {
      copyBtn.textContent = '';
      copyBtn.classList.toggle('is-copied', copied);
      copyBtn.appendChild(createSvgIcon(copied ? ICON_CHECK : ICON_COPY, 12));
      const txt = document.createElement('span');
      txt.textContent = copied ? 'Copied' : 'Copy';
      copyBtn.appendChild(txt);
    };
    setCopyVisual(false);
    copyBtn.addEventListener('click', () => {
      const textToCopy = sanitizeUrlEditorInput(textareaEl?.value || '').trim();
      if (!textToCopy) return;
      Promise.resolve(navigator.clipboard?.writeText?.(textToCopy)).catch(() => {});
      if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
      setCopyVisual(true);
      copyFeedbackTimer = setTimeout(() => {
        copyFeedbackTimer = null;
        setCopyVisual(false);
      }, 1500);
    });

    const sep = document.createElement('span');
    sep.className = 'header-sep';
    sep.setAttribute('aria-hidden', 'true');

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-btn';
    closeBtn.ariaLabel = 'Close URL editor';
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(createSvgIcon(ICON_CLOSE, 14));
    closeBtn.addEventListener('click', () => {
      dialog.close();
    });

    headerActions.appendChild(paramsBtn);
    headerActions.appendChild(copyBtn);
    headerActions.appendChild(sep);
    headerActions.appendChild(closeBtn);

    header.appendChild(titleGroup);
    header.appendChild(headerActions);

    // Body
    const body = document.createElement('div');
    body.className = 'body';

    const label = document.createElement('label');
    label.htmlFor = 'arctic-url-editor-textarea';
    label.className = 'sr-only';
    label.textContent = 'URL';

    const shell = document.createElement('div');
    shell.className = 'input-shell';
    inputShellEl = shell;

    const textarea = document.createElement('textarea');
    textarea.id = 'arctic-url-editor-textarea';
    textarea.className = 'url-input';
    textarea.rows = 1;
    textarea.spellcheck = false;
    textarea.autocomplete = 'off';
    textarea.autocapitalize = 'off';
    textarea.placeholder = req.placeholder;
    textarea.value = initialClean;
    textarea.autofocus = true;
    textareaEl = textarea;

    const mirror = document.createElement('div');
    mirror.className = 'proxy-mirror';
    mirror.setAttribute('aria-hidden', 'true');
    mirrorEl = mirror;

    form.addEventListener('focusin', () => {
      notifyOverlayTookFocus();
    });
    form.addEventListener('pointerdown', () => {
      pointerDownInOverlay = true;
      if (pointerResetTimer) clearTimeout(pointerResetTimer);
      pointerResetTimer = setTimeout(() => {
        pointerResetTimer = null;
        pointerDownInOverlay = false;
      }, 0);
      try {
        window.focus();
      } catch {
        // ignore
      }
      if (focusHandoffTimer) clearTimeout(focusHandoffTimer);
      focusHandoffTimer = setTimeout(() => {
        focusHandoffTimer = null;
        notifyOverlayTookFocus();
      }, 0);
    });

    textarea.addEventListener('input', () => {
      const draft = sanitizeUrlEditorDraft(
        textarea.value,
        textarea.selectionStart,
        textarea.selectionEnd
      );
      if (draft.value !== textarea.value) {
        textarea.value = draft.value;
        try {
          textarea.setSelectionRange(draft.selectionStart, draft.selectionEnd);
        } catch {
          // ignore
        }
      }
      proxyState.selectionStart = textarea.selectionStart ?? textarea.value.length;
      proxyState.selectionEnd = textarea.selectionEnd ?? textarea.value.length;
      setErrorMessage('');
      updateProtocolAndParamsUI(true);
      renderMirror();
    });

    textarea.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && req.secondaryActionLabel) {
        e.preventDefault();
        attemptSubmit('secondary');
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (e.isComposing || e.keyCode === 229) {
          return;
        }
        attemptSubmit('primary');
      }
    });

    shell.appendChild(textarea);
    shell.appendChild(mirror);

    body.appendChild(label);
    body.appendChild(shell);

    // Optional live tab URL banner when bound tab has a different URL
    if (req.liveTabUrl) {
      const banner = document.createElement('div');
      banner.className = 'live-url-banner';
      const initialLiveClean = sanitizeUrlEditorInput(req.liveTabUrl).trim();
      banner.style.display =
        initialLiveClean && initialLiveClean !== initialClean.trim() ? 'flex' : 'none';

      const liveTxt = document.createElement('span');
      liveTxt.className = 'live-url-text';
      liveTxt.title = req.liveTabUrl;
      liveTxt.textContent = `Current tab: ${req.liveTabUrl}`;

      const useLiveBtn = document.createElement('button');
      useLiveBtn.type = 'button';
      useLiveBtn.className = 'live-url-btn';
      useLiveBtn.textContent = 'Use Current URL';
      useLiveBtn.addEventListener('click', () => {
        const cleanLive = sanitizeUrlEditorInput(req.liveTabUrl || '');
        textarea.value = cleanLive;
        proxyState.selectionStart = cleanLive.length;
        proxyState.selectionEnd = cleanLive.length;
        setErrorMessage('');
        updateProtocolAndParamsUI(true);
        renderMirror();
        textarea.focus();
      });

      banner.appendChild(liveTxt);
      banner.appendChild(useLiveBtn);
      liveUrlBannerEl = banner;
      body.appendChild(banner);
    }

    // Collapsible Query Params inspector/editor
    const paramsSection = document.createElement('div');
    paramsSection.className = 'params-section';
    const pList = document.createElement('div');
    pList.className = 'params-list';
    paramsListEl = pList;

    const addParamBtn = document.createElement('button');
    addParamBtn.type = 'button';
    addParamBtn.className = 'param-add-btn';
    addParamBtn.textContent = '+ Add parameter';
    addParamBtn.addEventListener('click', () => {
      editableParams.push({ id: `qp-new-${nextParamSeq++}`, key: '', value: '' });
      renderParamsRows();
      const inputs = pList.querySelectorAll<HTMLInputElement>('.param-key');
      inputs[inputs.length - 1]?.focus();
    });

    paramsSection.appendChild(pList);
    paramsSection.appendChild(addParamBtn);
    paramsSectionEl = paramsSection;
    body.appendChild(paramsSection);

    const errP = document.createElement('p');
    errP.className = 'error-msg';
    errP.setAttribute('aria-live', 'polite');
    errorEl = errP;
    body.appendChild(errP);

    // Footer
    const footer = document.createElement('div');
    footer.className = 'footer';

    const footerHint = document.createElement('div');
    footerHint.className = 'footer-hint';
    if (req.mode === 'bookmark') {
      footerHint.textContent = 'Updates saved URL without reloading';
    } else {
      const escKbd = document.createElement('kbd');
      escKbd.className = 'hint-kbd';
      escKbd.textContent = 'Esc';
      footerHint.appendChild(escKbd);
      footerHint.appendChild(document.createTextNode(' to close'));
    }

    const footerBtns = document.createElement('div');
    footerBtns.className = 'footer-btns';

    const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

    if (req.secondaryActionLabel) {
      const secondaryBtn = document.createElement('button');
      secondaryBtn.type = 'button';
      secondaryBtn.className = 'btn btn-secondary';
      const secText = document.createElement('span');
      secText.textContent = req.secondaryActionLabel;
      const secKbd = document.createElement('kbd');
      secKbd.setAttribute('aria-hidden', 'true');
      secKbd.textContent = isMac ? '⌘↵' : 'Ctrl+↵';
      secondaryBtn.appendChild(secText);
      secondaryBtn.appendChild(secKbd);
      secondaryBtn.addEventListener('click', () => {
        attemptSubmit('secondary');
      });
      footerBtns.appendChild(secondaryBtn);
    }

    const primaryBtn = document.createElement('button');
    primaryBtn.type = 'submit';
    primaryBtn.className = 'btn btn-primary';
    const priText = document.createElement('span');
    priText.textContent = req.primaryActionLabel;
    const priKbd = document.createElement('kbd');
    priKbd.setAttribute('aria-hidden', 'true');
    priKbd.textContent = '↵';
    primaryBtn.appendChild(priText);
    primaryBtn.appendChild(priKbd);
    footerBtns.appendChild(primaryBtn);

    footer.appendChild(footerHint);
    footer.appendChild(footerBtns);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      attemptSubmit('primary');
    });

    form.appendChild(header);
    form.appendChild(body);
    form.appendChild(footer);
    dialog.appendChild(form);

    dialog.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopPropagation();
        if (dialog.open) {
          dialog.close();
        }
      }
    });

    // Fallback for browsers without native dialog `closedby="any"` support
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutsideCard = (ev: MouseEvent) => {
        const r = form.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return ev.target === dialog;
        return (
          ev.clientX < r.left ||
          ev.clientX > r.right ||
          ev.clientY < r.top ||
          ev.clientY > r.bottom
        );
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (ev) => {
        pressedOutside = isOutsideCard(ev);
      });
      dialog.addEventListener('pointerup', (ev) => {
        if (pressedOutside && isOutsideCard(ev)) {
          dialog.close();
        }
        pressedOutside = false;
      });
    }

    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      if (closingInternally) return;
      const closedSessionId = activeRequest?.sessionId;
      destroyHost();
      if (closedSessionId) {
        sendOverlayEvent({
          type: 'ARCTIC_URL_EDITOR_EVENT',
          sessionId: closedSessionId,
          event: 'cancelled'
        });
      }
    });

    shadow.appendChild(style);
    shadow.appendChild(dialog);
    (document.documentElement || document.body).appendChild(host);

    hostEl = host;
    dialogEl = dialog;

    try {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    } catch {
      destroyHost();
      return false;
    }

    try {
      window.focus();
    } catch {
      // ignore
    }

    textarea.focus({ preventScroll: true });
    try {
      textarea.setSelectionRange(initialStart, initialEnd);
    } catch {
      // ignore
    }

    const hasNativeFocus = document.hasFocus();
    proxyState.active = !hasNativeFocus;

    updateProtocolAndParamsUI(true);
    renderMirror();
    return true;
  }

  const handleFocusWindow = () => {
    if (!activeRequest || !proxyState.active || !document.hasFocus()) return;
    const activeInShadow = hostEl?.shadowRoot?.activeElement;
    if (!activeInShadow && !pointerDownInOverlay) {
      textareaEl?.focus({ preventScroll: true });
      try {
        textareaEl?.setSelectionRange(proxyState.selectionStart, proxyState.selectionEnd);
      } catch {
        // ignore
      }
    }
    notifyOverlayTookFocus();
  };

  window.addEventListener('focus', handleFocusWindow);

  const handleRuntimeMessage = (
    message: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ): boolean | void => {
    if (!message || typeof message.type !== 'string') return;
    if (sender?.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) return;

    if (message.type === 'ARCTIC_OPEN_URL_EDITOR') {
      const req = message.request as UrlEditorRequest | undefined;
      if (!req || !req.sessionId) {
        sendResponse({ ok: false });
        return;
      }
      const opened = openEditorDialog(req);
      sendResponse({
        ok: opened,
        tabHasFocus: opened ? document.hasFocus() : false
      });
      return;
    }

    if (message.type === 'ARCTIC_SYNC_URL_EDITOR') {
      const payload = message.payload as UrlEditorSyncPayload | undefined;
      if (
        !payload ||
        !activeRequest ||
        payload.sessionId !== activeRequest.sessionId ||
        !textareaEl
      ) {
        sendResponse({ ok: false });
        return;
      }
      if (!document.hasFocus()) {
        const clean = sanitizeUrlEditorInput(payload.value);
        const clampedStart = Math.max(0, Math.min(clean.length, payload.selectionStart));
        const clampedEnd = Math.max(clampedStart, Math.min(clean.length, payload.selectionEnd));
        textareaEl.value = clean;
        proxyState = {
          active: payload.proxyActive,
          selectionStart: clampedStart,
          selectionEnd: clampedEnd
        };
        try {
          textareaEl.setSelectionRange(clampedStart, clampedEnd);
        } catch {
          // ignore
        }
        setErrorMessage('');
        updateProtocolAndParamsUI(true);
        renderMirror();
      }
      sendResponse({ ok: true, tabHasFocus: document.hasFocus() });
      return;
    }

    if (message.type === 'ARCTIC_SUBMIT_URL_EDITOR_FROM_PROXY') {
      const sessionId = message.sessionId as string | undefined;
      const action = (message.action as UrlEditorSubmitAction) || 'primary';
      const value = typeof message.value === 'string' ? message.value : undefined;
      if (!activeRequest || sessionId !== activeRequest.sessionId || !textareaEl) {
        sendResponse({ ok: false });
        return;
      }
      if (value !== undefined) {
        textareaEl.value = sanitizeUrlEditorInput(value);
      }
      const res = attemptSubmit(action);
      sendResponse({ ok: true, ...res });
      return;
    }

    if (message.type === 'ARCTIC_CLOSE_URL_EDITOR') {
      const sessionId = message.sessionId as string | undefined;
      if (activeRequest && (!sessionId || sessionId === activeRequest.sessionId)) {
        destroyHost();
      }
      sendResponse({ ok: true });
    }
  };

  const handleSupersede = () => {
    cleanup();
  };

  document.addEventListener(SUPERSEDE_EVENT, handleSupersede);
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  }

  function cleanup(): void {
    destroyHost();
    window.removeEventListener('focus', handleFocusWindow);
    document.removeEventListener(SUPERSEDE_EVENT, handleSupersede);
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
    }
  }

  win.__arcticUrlEditorCleanup = cleanup;
})();
