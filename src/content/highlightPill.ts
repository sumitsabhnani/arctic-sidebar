import type { HighlightPillActions } from '../types';
import type {
  TranslateDictionaryEntry,
  TranslateSelectionResult
} from '../sidepanel/utils/translate';

(() => {
  if (typeof window === 'undefined' || window.top !== window.self) {
    return;
  }

  const HOST_ID = 'arctic-highlight-pill-host';
  const SUPERSEDE_EVENT = 'arctic-highlight-pill-supersede';

  interface GlobalWithHighlightCleanup extends Window {
    __arcticHighlightPillCleanup?: () => void;
  }

  const win = window as GlobalWithHighlightCleanup;
  if (typeof win.__arcticHighlightPillCleanup === 'function') {
    try {
      win.__arcticHighlightPillCleanup();
    } catch {
      // ignore previous cleanup errors
    }
  }

  try {
    document.dispatchEvent(new CustomEvent(SUPERSEDE_EVENT));
    document.querySelectorAll(`#${HOST_ID}`).forEach((el) => el.remove());
  } catch {
    // ignore
  }

  function encodeToken(text: string): string {
    return encodeURIComponent(text)
      .replace(/-/g, '%2D')
      .replace(/,/g, '%2C')
      .replace(/&/g, '%26');
  }

  function buildDirective(rawSelection: string): string {
    if (!rawSelection) return '';
    const segments = rawSelection
      .split(/\r?\n+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (segments.length === 0) return '';

    if (segments.length === 1) {
      const single = segments[0];
      const words = single.split(' ').filter(Boolean);
      if (single.length <= 120 && words.length <= 20) {
        return `text=${encodeToken(single)}`;
      }
      const startSnippet = words.slice(0, 6).join(' ');
      const endSnippet = words.slice(-6).join(' ');
      if (startSnippet && endSnippet && startSnippet !== endSnippet) {
        return `text=${encodeToken(startSnippet)},${encodeToken(endSnippet)}`;
      }
      return `text=${encodeToken(single.slice(0, 120).trim())}`;
    }

    const firstWords = segments[0].split(' ').filter(Boolean);
    const lastWords = segments[segments.length - 1].split(' ').filter(Boolean);
    const startSnippet = firstWords.slice(0, 6).join(' ');
    const endSnippet = lastWords.slice(-6).join(' ');

    if (startSnippet && endSnippet && startSnippet !== endSnippet) {
      return `text=${encodeToken(startSnippet)},${encodeToken(endSnippet)}`;
    }
    const fallback = startSnippet || segments[0].slice(0, 100).trim();
    return fallback ? `text=${encodeToken(fallback)}` : '';
  }

  function stripExistingFragmentDirective(url: string): string {
    if (!url || !url.includes(':~:')) return url;
    const hashIdx = url.indexOf('#');
    if (hashIdx === -1) return url;
    const beforeHash = url.slice(0, hashIdx);
    const hashPart = url.slice(hashIdx + 1);
    const directiveIdx = hashPart.indexOf(':~:');
    if (directiveIdx === -1) return url;
    const cleanAnchor = hashPart.slice(0, directiveIdx);
    return cleanAnchor ? `${beforeHash}#${cleanAnchor}` : beforeHash;
  }

  function buildPageHighlightUrl(pageUrl: string, selectedText: string): string {
    if (!pageUrl || !selectedText) return '';
    const trimmedUrl = pageUrl.trim();
    if (!/^https?:\/\//i.test(trimmedUrl)) return '';
    const directive = buildDirective(selectedText);
    if (!directive) return '';
    const baseUrl = stripExistingFragmentDirective(trimmedUrl);
    return baseUrl.includes('#')
      ? `${baseUrl}:~:${directive}`
      : `${baseUrl}#:~:${directive}`;
  }

  function extractHighlightFromUrl(
    url?: string
  ): { textStart: string; textEnd?: string } | null {
    if (!url || !/#.*?:~:text=/i.test(url)) return null;
    const match = url.match(/#.*?:~:text=([^&#]+)/i);
    if (!match || !match[1]) return null;

    const tokens = match[1].split(',');
    if (tokens.length > 1 && tokens[0].endsWith('-')) {
      tokens.shift();
    }
    if (tokens.length > 1 && tokens[tokens.length - 1].startsWith('-')) {
      tokens.pop();
    }
    if (tokens.length === 0) return null;

    const safeDecode = (val: string): string => {
      try {
        return decodeURIComponent(val).replace(/\s+/g, ' ').trim();
      } catch {
        return val.replace(/%20/g, ' ').replace(/\s+/g, ' ').trim();
      }
    };

    const textStart = safeDecode(tokens[0] || '');
    if (!textStart) return null;
    const textEnd = tokens.length > 1 ? safeDecode(tokens[1] || '') : undefined;
    return { textStart, ...(textEnd ? { textEnd } : {}) };
  }

  const STYLE_ID = 'arctic-text-highlight-style';

  function ensureHighlightStylesheet(): void {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    try {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        ::highlight(arctic-text-highlight) {
          background-color: rgba(250, 204, 21, 0.45);
          color: inherit;
        }
        mark[data-arctic-highlight="true"] {
          background-color: rgba(250, 204, 21, 0.42) !important;
          color: inherit !important;
          border-radius: 3px;
          padding: 1px 0;
          box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.22);
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    } catch {
      // ignore
    }
  }

  function applyNonMutatingRangeHighlight(range: Range | null): boolean {
    if (!range) return false;
    ensureHighlightStylesheet();
    try {
      const winAny = window as unknown as {
        CSS?: { highlights?: { set: (name: string, hl: unknown) => void } };
        Highlight?: new (...ranges: Range[]) => unknown;
      };
      if (winAny.CSS?.highlights && typeof winAny.Highlight === 'function') {
        winAny.CSS.highlights.set(
          'arctic-text-highlight',
          new winAny.Highlight(range)
        );
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  function isWhitespaceCode(code: number): boolean {
    if (code <= 0x20) {
      return (
        code === 0x20 ||
        code === 0x09 ||
        code === 0x0a ||
        code === 0x0d ||
        code === 0x0c ||
        code === 0x0b
      );
    }
    if (code === 0x00a0) return true;
    return code >= 0x1680 && /\s/.test(String.fromCharCode(code));
  }

  function scrollToHighlightInDocument(payload: {
    textStart: string;
    textEnd?: string;
  }): boolean {
    if (
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      !document.body ||
      !payload?.textStart
    ) {
      return false;
    }

    const needleStart = payload.textStart.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!needleStart) return false;
    const needleEnd = payload.textEnd
      ? payload.textEnd.replace(/\s+/g, ' ').trim().toLowerCase()
      : '';

    ensureHighlightStylesheet();

    const runFindAndHighlight = (): boolean => {
      try {
        if (document.querySelector('mark[data-arctic-highlight="true"]')) {
          const oldMarks = document.querySelectorAll('mark[data-arctic-highlight="true"]');
          oldMarks.forEach((mark) => {
            const parent = mark.parentNode;
            if (parent) {
              while (mark.firstChild) {
                parent.insertBefore(mark.firstChild, mark);
              }
              parent.removeChild(mark);
              parent.normalize();
            }
          });
        }
      } catch {
        // ignore
      }

      const MAX_CHARS = 400000;
      const textNodes: Text[] = [];
      let capacity = 4096;
      let nodeIndices = new Int32Array(capacity);
      let charOffsets = new Int32Array(capacity);
      let normLen = 0;
      let lastWasSpace = true;
      const normParts: string[] = [];

      const pushChar = (ch: string, nodeIdx: number, offset: number) => {
        if (normLen >= MAX_CHARS) return;
        if (normLen >= capacity) {
          const nextCap = Math.min(MAX_CHARS, capacity * 2);
          const nextNodes = new Int32Array(nextCap);
          const nextOffsets = new Int32Array(nextCap);
          nextNodes.set(nodeIndices);
          nextOffsets.set(charOffsets);
          nodeIndices = nextNodes;
          charOffsets = nextOffsets;
          capacity = nextCap;
        }
        nodeIndices[normLen] = nodeIdx;
        charOffsets[normLen] = offset;
        normLen += 1;
        lastWasSpace = ch === ' ';
        normParts.push(ch);
      };

      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode(node: Node): number {
            if (node.nodeType === 1) {
              const el = node as Element;
              const id = el.id;
              if (
                id === 'arctic-edge-trigger-host' ||
                id === 'arctic-highlight-pill-host' ||
                el.hasAttribute('hidden')
              ) {
                return NodeFilter.FILTER_REJECT;
              }
              const tag = el.tagName;
              if (
                tag === 'SCRIPT' ||
                tag === 'STYLE' ||
                tag === 'NOSCRIPT' ||
                tag === 'TEMPLATE'
              ) {
                return NodeFilter.FILTER_REJECT;
              }
              return NodeFilter.FILTER_SKIP;
            }
            const val = node.nodeValue;
            return val && val.length > 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
          }
        }
      );

      let currentNode: Node | null = walker.nextNode();
      let lastParent: Element | null = null;
      let lastBlockParent: Element | null = null;
      let cachedBlockForLastParent: Element | null = null;

      while (currentNode && normLen < MAX_CHARS) {
        const textNode = currentNode as Text;
        const parent = textNode.parentElement;
        if (parent) {
          const raw = textNode.nodeValue || '';
          if (raw.length > 0) {
            const nodeIdx = textNodes.length;
            textNodes.push(textNode);

            let blockParent: Element;
            if (parent === lastParent && cachedBlockForLastParent) {
              blockParent = cachedBlockForLastParent;
            } else {
              blockParent =
                parent.closest(
                  'p, li, blockquote, h1, h2, h3, h4, h5, h6, div, section, article, td, th, pre'
                ) || parent;
              lastParent = parent;
              cachedBlockForLastParent = blockParent;
            }

            if (lastBlockParent && blockParent !== lastBlockParent && normLen > 0 && !lastWasSpace) {
              pushChar(' ', nodeIdx, 0);
            }
            lastBlockParent = blockParent;

            let nodeChunk = '';
            for (let i = 0; i < raw.length && normLen < MAX_CHARS; i++) {
              const code = raw.charCodeAt(i);
              if (isWhitespaceCode(code)) {
                if (!lastWasSpace) {
                  if (normLen >= capacity) {
                    const nextCap = Math.min(MAX_CHARS, capacity * 2);
                    const nextNodes = new Int32Array(nextCap);
                    const nextOffsets = new Int32Array(nextCap);
                    nextNodes.set(nodeIndices);
                    nextOffsets.set(charOffsets);
                    nodeIndices = nextNodes;
                    charOffsets = nextOffsets;
                    capacity = nextCap;
                  }
                  nodeIndices[normLen] = nodeIdx;
                  charOffsets[normLen] = i;
                  normLen += 1;
                  lastWasSpace = true;
                  nodeChunk += ' ';
                }
              } else {
                const lower =
                  code >= 0x41 && code <= 0x5a
                    ? String.fromCharCode(code + 32)
                    : code < 0x80
                      ? raw[i]
                      : raw[i].toLowerCase();
                for (let j = 0; j < lower.length && normLen < MAX_CHARS; j++) {
                  if (normLen >= capacity) {
                    const nextCap = Math.min(MAX_CHARS, capacity * 2);
                    const nextNodes = new Int32Array(nextCap);
                    const nextOffsets = new Int32Array(nextCap);
                    nextNodes.set(nodeIndices);
                    nextOffsets.set(charOffsets);
                    nodeIndices = nextNodes;
                    charOffsets = nextOffsets;
                    capacity = nextCap;
                  }
                  nodeIndices[normLen] = nodeIdx;
                  charOffsets[normLen] = i;
                  normLen += 1;
                  lastWasSpace = false;
                  nodeChunk += lower[j];
                }
              }
            }
            if (nodeChunk) {
              normParts.push(nodeChunk);
            }
          }
        }
        currentNode = walker.nextNode();
      }

      const fullNormText = normParts.join('');
      const startIdx = fullNormText.indexOf(needleStart);

      let matchedRange: Range | null = null;
      let matchedElement: HTMLElement | null = null;

      if (startIdx !== -1 && normLen > 0) {
        let endIdx = startIdx + needleStart.length - 1;
        if (needleEnd) {
          const searchFrom = startIdx + needleStart.length;
          const foundEnd = fullNormText.indexOf(needleEnd, searchFrom);
          if (foundEnd !== -1 && foundEnd - startIdx <= 6000) {
            endIdx = foundEnd + needleEnd.length - 1;
          }
        }
        endIdx = Math.min(endIdx, normLen - 1);

        const startNode = textNodes[nodeIndices[startIdx]];
        const endNode = textNodes[nodeIndices[endIdx]];
        if (startNode && endNode) {
          matchedElement = startNode.parentElement;
          try {
            const range = document.createRange();
            range.setStart(startNode, charOffsets[startIdx]);
            range.setEnd(endNode, charOffsets[endIdx] + 1);
            matchedRange = range;
          } catch {
            // fallback
          }
        }
      }

      if (!matchedElement) return false;

      let scrollTarget: HTMLElement = matchedElement;

      if (matchedRange) {
        const usedCustomHighlight = applyNonMutatingRangeHighlight(matchedRange);

        // Only fall back to <mark> DOM mutation when CSS Custom Highlight API is unavailable (e.g. JSDOM)
        if (!usedCustomHighlight && matchedRange.startContainer === matchedRange.endContainer) {
          try {
            const mark = document.createElement('mark');
            mark.setAttribute('data-arctic-highlight', 'true');
            matchedRange.surroundContents(mark);
            scrollTarget = mark;
          } catch {
            // ignore
          }
        }
      }

      try {
        scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {
        try {
          scrollTarget.scrollIntoView();
        } catch {
          // ignore
        }
      }

      try {
        const prevBg = matchedElement.style.backgroundColor;
        const prevTransition = matchedElement.style.transition;
        const prevRadius = matchedElement.style.borderRadius;

        matchedElement.style.transition = 'background-color 0.35s ease';
        matchedElement.style.backgroundColor = 'rgba(251, 191, 36, 0.32)';
        if (!prevRadius) {
          matchedElement.style.borderRadius = '4px';
        }

        setTimeout(() => {
          try {
            if (prevBg) matchedElement!.style.backgroundColor = prevBg;
            else matchedElement!.style.removeProperty('background-color');
            setTimeout(() => {
              try {
                if (prevTransition) matchedElement!.style.transition = prevTransition;
                else matchedElement!.style.removeProperty('transition');
                if (!prevRadius) matchedElement!.style.removeProperty('border-radius');
              } catch {
                // ignore
              }
            }, 400);
          } catch {
            // ignore
          }
        }, 2200);
      } catch {
        // ignore
      }

      return true;
    };

    if (runFindAndHighlight()) {
      return true;
    }

    setTimeout(() => {
      if (!runFindAndHighlight()) {
        setTimeout(() => {
          runFindAndHighlight();
        }, 500);
      }
    }, 250);

    return false;
  }

  const OPEN_LINK_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`;
  const SEARCH_WEB_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`;
  const TRANSLATE_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>`;
  const COPY_TEXT_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`;
  const LINK_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" x2="16" y1="12" y2="12"/></svg>`;
  const BOOKMARK_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>`;
  const CHECK_SVG = `<svg class="arctic-hl-icon arctic-hl-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
  const CLOSE_SVG = `<svg class="arctic-hl-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;
  const ARROW_RIGHT_SVG = `<svg class="arctic-hl-arrow-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>`;

  const POPULAR_TRANSLATE_LANGUAGES: readonly string[] = [
    'en', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'pl', 'ru', 'uk',
    'ja', 'ko', 'zh-CN', 'zh-TW', 'ar', 'hi', 'bn', 'tr', 'vi', 'th',
    'id', 'ms', 'fil', 'sv', 'no', 'da', 'fi', 'cs', 'sk', 'hu',
    'ro', 'bg', 'el', 'he', 'fa', 'ur', 'ta', 'te', 'mr', 'gu',
    'kn', 'ml', 'pa', 'sw', 'af', 'ca', 'hr', 'sr', 'sl', 'lt', 'lv', 'et'
  ];

  const LEGACY_DISPLAY_LANG_MAP: Record<string, string> = {
    iw: 'he',
    in: 'id',
    jw: 'jv',
    ji: 'yi',
    nb: 'no',
    nn: 'no',
    tl: 'fil'
  };

  function normalizeDisplayLangTag(rawCode?: string | null): string {
    if (!rawCode || typeof rawCode !== 'string') return '';
    const cleaned = rawCode.trim().replace(/_/g, '-');
    if (!cleaned) return '';
    const parts = cleaned.toLowerCase().split('-').filter(Boolean);
    if (parts.length === 0) return '';
    const primary = parts[0];
    if (primary === 'auto' || primary === 'und') return '';
    if (primary === 'zh') {
      return parts.includes('hant') || parts.includes('tw') || parts.includes('hk') || parts.includes('mo')
        ? 'zh-TW'
        : 'zh-CN';
    }
    const mapped = LEGACY_DISPLAY_LANG_MAP[primary] || primary;
    return /^[a-z]{2,3}$/.test(mapped) ? mapped : '';
  }

  let cachedDisplayNames: Intl.DisplayNames | null | undefined;
  function formatLanguageDisplayName(langCode?: string | null): string {
    const norm = normalizeDisplayLangTag(langCode);
    if (!norm) return 'Auto-detected';
    if (norm === 'zh-CN') return 'Chinese (Simplified)';
    if (norm === 'zh-TW') return 'Chinese (Traditional)';
    try {
      if (cachedDisplayNames === undefined) {
        const uiLocale =
          (typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function'
            ? chrome.i18n.getUILanguage()
            : '') ||
          (typeof navigator !== 'undefined' && navigator.language) ||
          'en';
        cachedDisplayNames =
          typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
            ? new Intl.DisplayNames([uiLocale, 'en'], { type: 'language' })
            : null;
      }
      const label = cachedDisplayNames?.of(norm);
      if (label && label.toLowerCase() !== norm.toLowerCase()) {
        return label.charAt(0).toUpperCase() + label.slice(1);
      }
    } catch {
      // ignore unsupported tag
    }
    return norm.toUpperCase();
  }

  const COMMON_BARE_LINK_TLDS = new Set([
    'com', 'org', 'net', 'edu', 'gov', 'mil', 'int',
    'io', 'co', 'ai', 'app', 'dev', 'me', 'us', 'uk', 'ca', 'au', 'de', 'fr',
    'jp', 'in', 'nl', 'se', 'no', 'fi', 'dk', 'ch', 'at', 'be', 'es', 'it',
    'pt', 'pl', 'cz', 'br', 'mx', 'ar', 'kr', 'tw', 'hk', 'sg', 'nz', 'za',
    'il', 'xyz', 'info', 'biz', 'tech', 'cloud', 'gg', 'tv', 'fm', 'ly', 'to',
    'sh', 'rs', 'so', 'new', 'page', 'site', 'online', 'store', 'blog',
    'design', 'news', 'world', 'live', 'pro', 'tools', 'build', 'run'
  ]);

  const NON_DOMAIN_FILE_EXTS = new Set([
    'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rb', 'java', 'cpp', 'c',
    'h', 'hpp', 'cs', 'php', 'swift', 'kt', 'scala', 'lua', 'r', 'sql',
    'css', 'scss', 'less', 'sass', 'json', 'xml', 'yml', 'yaml', 'toml',
    'ini', 'env', 'lock', 'log', 'txt', 'csv', 'tsv', 'pdf', 'png', 'jpg',
    'jpeg', 'gif', 'webp', 'svg', 'ico', 'mp3', 'mp4', 'wav', 'mov', 'zip',
    'tar', 'gz', 'dmg', 'exe', 'pkg', 'deb', 'rpm'
  ]);

  function resolveSelectedLinkUrl(rawText: string, range: Range | null): string | null {
    if (!rawText) return null;

    let candidate = rawText.trim().replace(/^[\s'"“”‘’(\[<]+/, '');
    candidate = candidate.replace(/[.,;:!?\s'"“”‘’\]>]+$/, '');
    while (candidate.endsWith(')')) {
      const openCount = (candidate.match(/\(/g) || []).length;
      const closeCount = (candidate.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        candidate = candidate.slice(0, -1).replace(/[.,;:!?]+$/, '');
      } else {
        break;
      }
    }

    if (candidate.length >= 4 && !/\s/.test(candidate)) {
      if (/^https?:\/\//i.test(candidate)) {
        try {
          const parsed = new URL(candidate);
          if (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
            (parsed.hostname.includes('.') ||
              parsed.hostname === 'localhost' ||
              /^(?:\d{1,3}\.){3}\d{1,3}$/.test(parsed.hostname))
          ) {
            return parsed.href;
          }
        } catch {
          // fall through
        }
      } else if (
        /^localhost(?::\d{1,5})?(?:[/?#].*)?$/i.test(candidate) ||
        /^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:[/?#].*)?$/.test(candidate)
      ) {
        try {
          return new URL(`http://${candidate}`).href;
        } catch {
          // fall through
        }
      } else {
        const domainMatch = candidate.match(
          /^((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+([a-zA-Z]{2,24}))(?::\d{1,5})?([/?#].*)?$/
        );
        if (domainMatch) {
          const hostPart = domainMatch[1];
          const tld = domainMatch[2].toLowerCase();
          const rest = domainMatch[3] || '';
          const hasCamelCaseHost = /[a-z][A-Z]/.test(hostPart);
          const isValidUnschemedDomain =
            !hasCamelCaseHost &&
            (/^www\./i.test(hostPart) ||
              (rest.length > 0 && !NON_DOMAIN_FILE_EXTS.has(tld)) ||
              COMMON_BARE_LINK_TLDS.has(tld));

          if (isValidUnschemedDomain) {
            try {
              return new URL(`https://${candidate}`).href;
            } catch {
              // fall through
            }
          }
        }
      }
    }

    if (range) {
      try {
        const startNode = range.startContainer;
        const endNode = range.endContainer;
        const startEl =
          startNode instanceof Element ? startNode : startNode?.parentElement;
        const endEl =
          endNode instanceof Element ? endNode : endNode?.parentElement;
        const anchor = startEl?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (anchor && endEl?.closest?.('a[href]') === anchor) {
          const rawHref = (anchor.getAttribute('href') || '').trim();
          if (rawHref && !rawHref.startsWith('#') && !/^javascript:/i.test(rawHref)) {
            const normAnchorText = (anchor.textContent || '').replace(/\s+/g, ' ').trim();
            const normSelectedText = rawText.replace(/\s+/g, ' ').trim();
            if (normAnchorText && normAnchorText === normSelectedText) {
              const resolved = new URL(anchor.href || rawHref, window.location.href);
              if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
                return resolved.href;
              }
            }
          }
        }
      } catch {
        // ignore invalid href or detached selection node
      }
    }

    return null;
  }

  let isEnabled = true;
  let enabledActions: HighlightPillActions = {
    searchOrOpenLink: true,
    translate: true,
    copyText: true,
    copyLink: true,
    saveHighlight: true
  };
  let themeMode: 'light' | 'dark' | 'system' = 'system';
  let currentSelectedText = '';
  let currentDetectedLinkUrl: string | null = null;
  let currentSelectionLangHint = '';
  let currentAnchorRect = { top: 0, bottom: 0, left: 0, width: 0, height: 0 };
  let lastPointerX = 160;
  let lastPointerY = 120;
  let selectionTimer: ReturnType<typeof setTimeout> | null = null;
  let autoHideTimer: ReturnType<typeof setTimeout> | null = null;
  let popupCopyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  let translateReqSeq = 0;
  let currentTranslatedText = '';
  let currentGoogleTranslateUrl = '';
  let knownPreferredLangs: string[] = [];
  const sessionTranslationCache = new Map<string, TranslateSelectionResult>();

  let hostEl: HTMLDivElement | null = null;
  let shadowRootRef: ShadowRoot | null = null;
  let pillEl: HTMLDivElement | null = null;
  let actionBtnEl: HTMLButtonElement | null = null;
  let translateBtnEl: HTMLButtonElement | null = null;
  let copyTextBtnEl: HTMLButtonElement | null = null;
  let copyBtnEl: HTMLButtonElement | null = null;
  let saveBtnEl: HTMLButtonElement | null = null;
  let sep0El: HTMLDivElement | null = null;
  let sepTranslateEl: HTMLDivElement | null = null;
  let sep1El: HTMLDivElement | null = null;
  let sep2El: HTMLDivElement | null = null;

  function normalizePillActions(raw: unknown): HighlightPillActions {
    if (!raw || typeof raw !== 'object') {
      return {
        searchOrOpenLink: true,
        translate: true,
        copyText: true,
        copyLink: true,
        saveHighlight: true
      };
    }
    const obj = raw as Record<string, unknown>;
    return {
      searchOrOpenLink: typeof obj.searchOrOpenLink === 'boolean' ? obj.searchOrOpenLink : true,
      translate: typeof obj.translate === 'boolean' ? obj.translate : true,
      copyText: typeof obj.copyText === 'boolean' ? obj.copyText : true,
      copyLink: typeof obj.copyLink === 'boolean' ? obj.copyLink : true,
      saveHighlight: typeof obj.saveHighlight === 'boolean' ? obj.saveHighlight : true
    };
  }

  function hasAnyEnabledPillAction(actions: HighlightPillActions = enabledActions): boolean {
    return Boolean(
      actions.searchOrOpenLink ||
        actions.translate ||
        actions.copyText ||
        actions.copyLink ||
        actions.saveHighlight
    );
  }

  let popupEl: HTMLDivElement | null = null;
  let popupSourceLangEl: HTMLSpanElement | null = null;
  let popupTargetSelectEl: HTMLSelectElement | null = null;
  let popupBodyEl: HTMLDivElement | null = null;
  let popupCopyBtnEl: HTMLButtonElement | null = null;
  let popupOpenGtBtnEl: HTMLButtonElement | null = null;

  function isExtensionContextValid(): boolean {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function resolveEffectiveTheme(): 'dark' | 'light' {
    if (themeMode === 'dark') return 'dark';
    if (themeMode === 'light') return 'light';
    try {
      if (typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
    } catch {
      // ignore
    }
    return 'dark';
  }

  function isEditableTarget(node: Node | null): boolean {
    if (!node) return false;
    const el =
      node instanceof HTMLElement ? node : node.parentElement;
    if (!el) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    const ce = el.getAttribute?.('contenteditable');
    if (ce === '' || ce === 'true') return true;
    if (el.closest?.('input, textarea, [contenteditable=""], [contenteditable="true"], [role="textbox"]')) {
      return true;
    }
    return false;
  }

  function closeTranslatePopup(): void {
    translateReqSeq += 1;
    currentTranslatedText = '';
    currentGoogleTranslateUrl = '';
    if (popupCopyFeedbackTimer) {
      clearTimeout(popupCopyFeedbackTimer);
      popupCopyFeedbackTimer = null;
    }
    if (popupEl) {
      popupEl.remove();
      popupEl = null;
      popupSourceLangEl = null;
      popupTargetSelectEl = null;
      popupBodyEl = null;
      popupCopyBtnEl = null;
      popupOpenGtBtnEl = null;
    }
    if (translateBtnEl) {
      translateBtnEl.removeAttribute('data-active');
      translateBtnEl.setAttribute('aria-expanded', 'false');
    }
  }

  function unmountPill(): void {
    if (selectionTimer) {
      clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
    closeTranslatePopup();
    currentSelectedText = '';
    currentDetectedLinkUrl = null;
    currentSelectionLangHint = '';
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
      shadowRootRef = null;
      pillEl = null;
      actionBtnEl = null;
      translateBtnEl = null;
      copyTextBtnEl = null;
      copyBtnEl = null;
      saveBtnEl = null;
      sep0El = null;
      sepTranslateEl = null;
      sep1El = null;
      sep2El = null;
    }
  }

  function syncPillActionVisibility(): number {
    if (!actionBtnEl || !translateBtnEl || !copyTextBtnEl || !copyBtnEl || !saveBtnEl) {
      return 0;
    }
    const entries: Array<{
      visible: boolean;
      btn: HTMLButtonElement;
      sepBefore: HTMLDivElement | null;
    }> = [
      { visible: enabledActions.copyText, btn: copyTextBtnEl, sepBefore: null },
      { visible: enabledActions.copyLink, btn: copyBtnEl, sepBefore: sep0El },
      { visible: enabledActions.searchOrOpenLink, btn: actionBtnEl, sepBefore: sep1El },
      { visible: enabledActions.saveHighlight, btn: saveBtnEl, sepBefore: sep2El },
      { visible: enabledActions.translate, btn: translateBtnEl, sepBefore: sepTranslateEl }
    ];

    let seenVisible = false;
    let visibleCount = 0;
    for (const entry of entries) {
      entry.btn.hidden = !entry.visible;
      entry.btn.style.display = entry.visible ? '' : 'none';
      if (entry.sepBefore) {
        const showSep = entry.visible && seenVisible;
        entry.sepBefore.hidden = !showSep;
        entry.sepBefore.style.display = showSep ? '' : 'none';
      }
      if (entry.visible) {
        seenVisible = true;
        visibleCount += 1;
      }
    }
    return visibleCount;
  }

  function positionMountedPill(visibleCount: number): void {
    if (!pillEl) return;
    const measuredRect = pillEl.getBoundingClientRect();
    const fallbackWidth = Math.max(76, visibleCount * 80);
    const estimatedWidth = measuredRect.width > 0 ? Math.ceil(measuredRect.width) : fallbackWidth;
    const estimatedHeight = measuredRect.height > 0 ? Math.ceil(measuredRect.height) : 32;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    const hasBox = currentAnchorRect.width > 0 || currentAnchorRect.height > 0;
    const centerX = hasBox
      ? currentAnchorRect.left + currentAnchorRect.width / 2
      : lastPointerX;
    const rawTop = hasBox
      ? currentAnchorRect.top > 48
        ? currentAnchorRect.top - estimatedHeight - 8
        : currentAnchorRect.bottom + 8
      : Math.max(8, lastPointerY - estimatedHeight - 10);

    const clampedLeft = Math.max(
      8,
      Math.min(Math.round(centerX - estimatedWidth / 2), vw - estimatedWidth - 8)
    );
    const clampedTop = Math.max(8, Math.min(Math.round(rawTop), vh - estimatedHeight - 8));

    pillEl.style.left = `${clampedLeft}px`;
    pillEl.style.top = `${clampedTop}px`;
  }

  function setButtonContent(btn: HTMLButtonElement, iconSvg: string, label: string): void {
    btn.innerHTML = iconSvg;
    const span = document.createElement('span');
    span.textContent = label;
    btn.appendChild(span);
  }

  function fallbackCopyText(text: string): boolean {
    if (typeof document === 'undefined' || !document.body) return false;
    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    const savedRanges: Range[] = [];
    if (sel) {
      for (let i = 0; i < sel.rangeCount; i++) {
        try {
          savedRanges.push(sel.getRangeAt(i).cloneRange());
        } catch {
          // ignore
        }
      }
    }

    let copied = false;
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      ta.select();
      copied = Boolean(document.execCommand('copy'));
      ta.remove();
    } catch {
      copied = false;
    }

    if (sel && savedRanges.length > 0) {
      try {
        sel.removeAllRanges();
        for (const r of savedRanges) {
          sel.addRange(r);
        }
      } catch {
        // ignore
      }
    }
    return copied;
  }

  function copyWithButtonFeedback(
    text: string,
    getBtn: () => HTMLButtonElement | null,
    defaultIconSvg: string,
    defaultLabel: string,
    successLabel: string
  ): boolean {
    const revertSuccess = () => {
      const btn = getBtn();
      if (btn) {
        btn.removeAttribute('data-success');
        setButtonContent(btn, defaultIconSvg, defaultLabel);
      }
      if (autoHideTimer) {
        clearTimeout(autoHideTimer);
        autoHideTimer = null;
      }
    };

    const scheduleAutoHide = () => {
      if (autoHideTimer) clearTimeout(autoHideTimer);
      autoHideTimer = setTimeout(() => {
        autoHideTimer = null;
        if (popupEl) {
          revertSuccess();
        } else {
          unmountPill();
        }
      }, 1100);
    };

    const markSuccess = () => {
      const btn = getBtn();
      if (btn) {
        btn.setAttribute('data-success', 'true');
        setButtonContent(btn, CHECK_SVG, successLabel);
      }
      scheduleAutoHide();
    };

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      markSuccess();
      void navigator.clipboard.writeText(text).catch(() => {
        if (!fallbackCopyText(text)) {
          revertSuccess();
        }
      });
      return true;
    }

    if (fallbackCopyText(text)) {
      markSuccess();
      return true;
    }
    return false;
  }

  function populateTargetLanguageSelect(
    selectEl: HTMLSelectElement,
    selectedLang: string,
    preferredLangs?: readonly string[]
  ): void {
    const normalizedSelected = normalizeDisplayLangTag(selectedLang) || 'en';
    const prefCandidates: string[] = [];
    if (Array.isArray(preferredLangs) && preferredLangs.length > 0) {
      for (const l of preferredLangs) {
        const n = normalizeDisplayLangTag(l);
        if (n && !prefCandidates.includes(n)) prefCandidates.push(n);
      }
    } else if (knownPreferredLangs.length > 0) {
      for (const l of knownPreferredLangs) {
        if (!prefCandidates.includes(l)) prefCandidates.push(l);
      }
    } else if (typeof navigator !== 'undefined' && Array.isArray(navigator.languages)) {
      for (const l of navigator.languages) {
        const n = normalizeDisplayLangTag(l);
        if (n && !prefCandidates.includes(n)) prefCandidates.push(n);
      }
    }

    if (prefCandidates.length > 0) {
      knownPreferredLangs = prefCandidates;
    }

    const orderedCodes: string[] = [];
    const seen = new Set<string>();
    const addCode = (code: string) => {
      if (!code || seen.has(code)) return;
      seen.add(code);
      orderedCodes.push(code);
    };

    for (const p of prefCandidates) addCode(p);
    addCode(normalizedSelected);
    for (const lang of POPULAR_TRANSLATE_LANGUAGES) addCode(lang);

    selectEl.textContent = '';
    for (const code of orderedCodes) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = formatLanguageDisplayName(code);
      if (code === normalizedSelected) {
        opt.selected = true;
      }
      selectEl.appendChild(opt);
    }
    selectEl.value = normalizedSelected;
  }

  function positionTranslatePopup(): void {
    if (!popupEl || !pillEl) return;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;

    const pillRect = pillEl.getBoundingClientRect();
    const pillLeft = pillRect.width > 0 ? pillRect.left : parseFloat(pillEl.style.left) || 16;
    const pillTop = pillRect.height > 0 ? pillRect.top : parseFloat(pillEl.style.top) || 16;
    const pillWidth = pillRect.width > 0 ? pillRect.width : 388;
    const pillHeight = pillRect.height > 0 ? pillRect.height : 32;
    const pillBottom = pillTop + pillHeight;

    const popupRect = popupEl.getBoundingClientRect();
    const popupWidth = popupRect.width > 0 ? Math.ceil(popupRect.width) : Math.min(356, vw - 16);
    const popupHeight = popupRect.height > 0 ? Math.ceil(popupRect.height) : 148;

    const hasAnchorBox = currentAnchorRect.width > 0 || currentAnchorRect.height > 0;
    const centerX = hasAnchorBox
      ? currentAnchorRect.left + currentAnchorRect.width / 2
      : pillLeft + pillWidth / 2;

    let preferredTop: number;
    if (
      hasAnchorBox &&
      currentAnchorRect.height <= 120 &&
      pillBottom <= currentAnchorRect.top + 4 &&
      currentAnchorRect.bottom + 8 + popupHeight <= vh - 8
    ) {
      // Keep pill above the selection, selection visible in the middle, and popup right below selection
      preferredTop = currentAnchorRect.bottom + 8;
    } else if (pillBottom + 6 + popupHeight <= vh - 8) {
      preferredTop = pillBottom + 6;
    } else if (pillTop - popupHeight - 6 >= 8) {
      preferredTop = pillTop - popupHeight - 6;
    } else {
      preferredTop = Math.max(8, vh - popupHeight - 8);
    }

    const clampedLeft = Math.max(
      8,
      Math.min(Math.round(centerX - popupWidth / 2), vw - popupWidth - 8)
    );
    const clampedTop = Math.max(8, Math.min(Math.round(preferredTop), vh - popupHeight - 8));

    popupEl.style.left = `${clampedLeft}px`;
    popupEl.style.top = `${clampedTop}px`;
  }

  function renderTranslatePopupLoading(targetLangHint?: string): void {
    if (!popupBodyEl || !popupSourceLangEl) return;
    currentTranslatedText = '';
    popupSourceLangEl.textContent = 'Detecting…';
    if (popupTargetSelectEl && targetLangHint && targetLangHint !== 'auto') {
      populateTargetLanguageSelect(popupTargetSelectEl, targetLangHint);
    }
    if (popupCopyBtnEl) {
      popupCopyBtnEl.disabled = true;
      popupCopyBtnEl.removeAttribute('data-success');
      setButtonContent(popupCopyBtnEl, COPY_TEXT_SVG, 'Copy');
    }

    popupBodyEl.textContent = '';
    const loadingWrap = document.createElement('div');
    loadingWrap.className = 'arctic-hl-popup-loading';
    const dot = document.createElement('span');
    dot.className = 'arctic-hl-spinner';
    const label = document.createElement('span');
    label.textContent = 'Translating with Google Translate…';
    loadingWrap.appendChild(dot);
    loadingWrap.appendChild(label);
    popupBodyEl.appendChild(loadingWrap);
    positionTranslatePopup();
  }

  function renderTranslatePopupResult(
    result: TranslateSelectionResult,
    requestedTargetLang?: string
  ): void {
    if (!popupBodyEl || !popupSourceLangEl || !popupTargetSelectEl) return;

    const explicitRequested =
      requestedTargetLang && requestedTargetLang !== 'auto' ? requestedTargetLang : '';
    const resolvedTarget = result.ok
      ? result.targetLang || explicitRequested || knownPreferredLangs[0] || 'en'
      : explicitRequested || result.targetLang || knownPreferredLangs[0] || 'en';
    populateTargetLanguageSelect(popupTargetSelectEl, resolvedTarget, result.preferredLanguages);

    currentGoogleTranslateUrl =
      result.googleTranslateUrl ||
      `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(resolvedTarget)}&text=${encodeURIComponent(currentSelectedText)}&op=translate`;

    popupBodyEl.textContent = '';

    if (!result.ok || !result.translatedText) {
      currentTranslatedText = '';
      popupSourceLangEl.textContent = 'Auto-detect';
      if (popupCopyBtnEl) {
        popupCopyBtnEl.disabled = true;
      }

      const errBox = document.createElement('div');
      errBox.className = 'arctic-hl-popup-error';
      const errMsg = document.createElement('span');
      errMsg.textContent =
        result.error || 'Could not translate selected text. Try opening Google Translate.';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'arctic-hl-btn arctic-hl-retry-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        requestSelectionTranslation(popupTargetSelectEl?.value || 'auto', true);
      });
      errBox.appendChild(errMsg);
      errBox.appendChild(retryBtn);
      popupBodyEl.appendChild(errBox);
      positionTranslatePopup();
      return;
    }

    currentTranslatedText = result.translatedText;
    popupSourceLangEl.textContent = formatLanguageDisplayName(result.detectedSourceLang);

    if (popupCopyBtnEl) {
      popupCopyBtnEl.disabled = false;
      popupCopyBtnEl.removeAttribute('data-success');
      setButtonContent(popupCopyBtnEl, COPY_TEXT_SVG, 'Copy');
    }

    const transTextEl = document.createElement('div');
    transTextEl.className = 'arctic-hl-translated-text';
    transTextEl.setAttribute('dir', 'auto');
    transTextEl.textContent = result.translatedText;
    popupBodyEl.appendChild(transTextEl);

    if (result.transliteration) {
      const translitEl = document.createElement('div');
      translitEl.className = 'arctic-hl-translit';
      translitEl.textContent = result.transliteration;
      popupBodyEl.appendChild(translitEl);
    }

    if (Array.isArray(result.dictionary) && result.dictionary.length > 0) {
      const dictWrap = document.createElement('div');
      dictWrap.className = 'arctic-hl-dict';
      result.dictionary.forEach((entry: TranslateDictionaryEntry) => {
        const row = document.createElement('div');
        row.className = 'arctic-hl-dict-row';
        const posBadge = document.createElement('span');
        posBadge.className = 'arctic-hl-dict-pos';
        posBadge.textContent = entry.pos;
        const termsSpan = document.createElement('span');
        termsSpan.className = 'arctic-hl-dict-terms';
        termsSpan.textContent = entry.terms.join(', ');
        row.appendChild(posBadge);
        row.appendChild(termsSpan);
        dictWrap.appendChild(row);
      });
      popupBodyEl.appendChild(dictWrap);
    }

    positionTranslatePopup();
  }

  function ensureTranslatePopupMounted(): void {
    if (!shadowRootRef || !pillEl) return;
    if (popupEl) {
      popupEl.setAttribute('data-theme', resolveEffectiveTheme());
      return;
    }

    popupEl = document.createElement('div');
    popupEl.className = 'arctic-hl-translate-popup';
    popupEl.setAttribute('role', 'region');
    popupEl.setAttribute('aria-label', 'Google Translate Result');
    popupEl.setAttribute('data-theme', resolveEffectiveTheme());

    // Stop pointer/mouse/keyboard events from bubbling to host page handlers
    // while keeping native <select> dropdowns and text selection inside popup working.
    popupEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    popupEl.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });
    popupEl.addEventListener('mouseup', (e) => {
      e.stopPropagation();
    });

    const headerEl = document.createElement('div');
    headerEl.className = 'arctic-hl-popup-header';

    const langPairEl = document.createElement('div');
    langPairEl.className = 'arctic-hl-lang-pair';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'arctic-hl-gt-badge';
    iconWrap.innerHTML = TRANSLATE_SVG;

    popupSourceLangEl = document.createElement('span');
    popupSourceLangEl.className = 'arctic-hl-source-lang';
    popupSourceLangEl.textContent = 'Detecting…';

    const arrowWrap = document.createElement('span');
    arrowWrap.className = 'arctic-hl-lang-arrow';
    arrowWrap.innerHTML = ARROW_RIGHT_SVG;

    popupTargetSelectEl = document.createElement('select');
    popupTargetSelectEl.className = 'arctic-hl-target-select';
    popupTargetSelectEl.setAttribute('aria-label', 'Target translation language');
    const initialGuess =
      knownPreferredLangs[0] ||
      normalizeDisplayLangTag(
        (typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function'
          ? chrome.i18n.getUILanguage()
          : '') ||
          (typeof navigator !== 'undefined' ? navigator.language : '')
      ) ||
      'en';
    populateTargetLanguageSelect(popupTargetSelectEl, initialGuess);
    popupTargetSelectEl.addEventListener('change', (e) => {
      e.stopPropagation();
      const nextLang = popupTargetSelectEl?.value || 'en';
      requestSelectionTranslation(nextLang, false);
    });

    langPairEl.appendChild(iconWrap);
    langPairEl.appendChild(popupSourceLangEl);
    langPairEl.appendChild(arrowWrap);
    langPairEl.appendChild(popupTargetSelectEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'arctic-hl-popup-close';
    closeBtn.setAttribute('aria-label', 'Close translation');
    closeBtn.innerHTML = CLOSE_SVG;
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeTranslatePopup();
    });

    headerEl.appendChild(langPairEl);
    headerEl.appendChild(closeBtn);

    popupBodyEl = document.createElement('div');
    popupBodyEl.className = 'arctic-hl-popup-body';
    popupBodyEl.setAttribute('aria-live', 'polite');

    const footerEl = document.createElement('div');
    footerEl.className = 'arctic-hl-popup-footer';

    popupOpenGtBtnEl = document.createElement('button');
    popupOpenGtBtnEl.type = 'button';
    popupOpenGtBtnEl.className = 'arctic-hl-open-gt-btn';
    popupOpenGtBtnEl.setAttribute('aria-label', 'Open in Google Translate');
    setButtonContent(popupOpenGtBtnEl, OPEN_LINK_SVG, 'Google Translate');
    popupOpenGtBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isExtensionContextValid()) return;
      const targetUrl =
        currentGoogleTranslateUrl ||
        `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(popupTargetSelectEl?.value || 'en')}&text=${encodeURIComponent(currentSelectedText)}&op=translate`;
      unmountPill();
      chrome.runtime.sendMessage(
        {
          type: 'OPEN_SELECTED_LINK',
          url: targetUrl
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    });

    popupCopyBtnEl = document.createElement('button');
    popupCopyBtnEl.type = 'button';
    popupCopyBtnEl.className = 'arctic-hl-btn arctic-hl-copy-trans-btn';
    popupCopyBtnEl.setAttribute('aria-label', 'Copy translated text');
    popupCopyBtnEl.disabled = true;
    setButtonContent(popupCopyBtnEl, COPY_TEXT_SVG, 'Copy');
    popupCopyBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentTranslatedText) return;

      const showCopied = () => {
        if (!popupCopyBtnEl) return;
        popupCopyBtnEl.setAttribute('data-success', 'true');
        setButtonContent(popupCopyBtnEl, CHECK_SVG, 'Copied!');
        if (popupCopyFeedbackTimer) clearTimeout(popupCopyFeedbackTimer);
        popupCopyFeedbackTimer = setTimeout(() => {
          popupCopyFeedbackTimer = null;
          if (popupCopyBtnEl) {
            popupCopyBtnEl.removeAttribute('data-success');
            setButtonContent(popupCopyBtnEl, COPY_TEXT_SVG, 'Copy');
          }
        }, 1400);
      };

      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        showCopied();
        void (async () => {
          try {
            await navigator.clipboard.writeText(currentTranslatedText);
          } catch {
            fallbackCopyText(currentTranslatedText);
          }
        })();
        return;
      }
      if (fallbackCopyText(currentTranslatedText)) {
        showCopied();
      }
    });

    footerEl.appendChild(popupOpenGtBtnEl);
    footerEl.appendChild(popupCopyBtnEl);

    popupEl.appendChild(headerEl);
    popupEl.appendChild(popupBodyEl);
    popupEl.appendChild(footerEl);
    shadowRootRef.appendChild(popupEl);

    if (translateBtnEl) {
      translateBtnEl.setAttribute('data-active', 'true');
      translateBtnEl.setAttribute('aria-expanded', 'true');
    }
  }

  function requestSelectionTranslation(targetLang = 'auto', bypassCache = false): void {
    if (!currentSelectedText || !isExtensionContextValid()) return;
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }

    ensureTranslatePopupMounted();

    const cacheKey = `${targetLang}::${currentSelectionLangHint}::${currentSelectedText}`;
    if (!bypassCache && sessionTranslationCache.has(cacheKey)) {
      renderTranslatePopupResult(sessionTranslationCache.get(cacheKey)!, targetLang);
      return;
    }

    const reqId = ++translateReqSeq;
    renderTranslatePopupLoading(targetLang);

    const navigatorLanguages =
      typeof navigator !== 'undefined' && Array.isArray(navigator.languages)
        ? Array.from(navigator.languages)
        : typeof navigator !== 'undefined' && navigator.language
          ? [navigator.language]
          : [];

    chrome.runtime.sendMessage(
      {
        type: 'TRANSLATE_SELECTED_TEXT',
        text: currentSelectedText,
        targetLang,
        pageLanguage: currentSelectionLangHint,
        navigatorLanguages
      },
      (resp: TranslateSelectionResult | undefined) => {
        void chrome.runtime.lastError;
        if (reqId !== translateReqSeq || !popupEl) return;

        const safeResp: TranslateSelectionResult =
          resp && typeof resp === 'object'
            ? resp
            : {
                ok: false,
                error: 'Translation unavailable right now.'
              };

        if (safeResp.ok && safeResp.translatedText) {
          if (sessionTranslationCache.size >= 25) {
            const oldestKey = sessionTranslationCache.keys().next().value;
            if (oldestKey !== undefined) sessionTranslationCache.delete(oldestKey);
          }
          sessionTranslationCache.set(cacheKey, safeResp);
          if (safeResp.targetLang) {
            sessionTranslationCache.set(
              `${safeResp.targetLang}::${currentSelectionLangHint}::${currentSelectedText}`,
              safeResp
            );
          }
        }

        renderTranslatePopupResult(safeResp, targetLang);
      }
    );
  }

  function mountOrUpdatePill(
    selectedText: string,
    anchorRect: { top: number; bottom: number; left: number; width: number; height: number },
    detectedLinkUrl: string | null = null,
    selectionLangHint = ''
  ): void {
    if (!document.body || !hasAnyEnabledPillAction()) {
      unmountPill();
      return;
    }
    closeTranslatePopup();
    currentSelectedText = selectedText;
    currentDetectedLinkUrl = detectedLinkUrl;
    currentSelectionLangHint = selectionLangHint;
    currentAnchorRect = anchorRect;

    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }

    if (!hostEl) {
      hostEl = document.createElement('div');
      hostEl.id = HOST_ID;
      shadowRootRef = hostEl.attachShadow({ mode: 'open' });

      const style = document.createElement('style');
      style.textContent = `
        :host {
          all: initial;
          position: fixed;
          top: 0;
          left: 0;
          width: 0;
          height: 0;
          z-index: 2147483646;
          pointer-events: none;
        }
        .arctic-hl-pill {
          position: fixed;
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 3px;
          border-radius: 11px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 11.5px;
          font-weight: 500;
          line-height: 1;
          pointer-events: auto;
          user-select: none;
          -webkit-user-select: none;
          backdrop-filter: blur(14px);
          -webkit-backdrop-filter: blur(14px);
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24), 0 2px 6px rgba(0, 0, 0, 0.12);
          animation: arcticHlFadeIn 0.12s cubic-bezier(0.16, 1, 0.3, 1);
          white-space: nowrap;
        }
        .arctic-hl-pill[data-theme="dark"] {
          background: rgba(24, 24, 27, 0.96);
          border: 1px solid rgba(255, 255, 255, 0.14);
          color: #f4f4f5;
        }
        .arctic-hl-pill[data-theme="light"] {
          background: rgba(255, 255, 255, 0.97);
          border: 1px solid rgba(0, 0, 0, 0.11);
          color: #18181b;
        }
        @keyframes arcticHlFadeIn {
          from {
            opacity: 0;
            transform: translateY(3px) scale(0.96);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        .arctic-hl-btn {
          all: unset;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 5px 8px;
          border-radius: 8px;
          cursor: pointer;
          font-size: 11.5px;
          font-weight: 500;
          color: inherit;
          transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease;
        }
        .arctic-hl-pill[data-theme="dark"] .arctic-hl-btn:hover {
          background: rgba(255, 255, 255, 0.11);
          color: #ffffff;
        }
        .arctic-hl-pill[data-theme="light"] .arctic-hl-btn:hover {
          background: rgba(0, 0, 0, 0.06);
          color: #09090b;
        }
        .arctic-hl-btn:active {
          transform: scale(0.96);
        }
        .arctic-hl-btn[data-success="true"] {
          color: #10b981 !important;
          background: rgba(16, 185, 129, 0.14) !important;
        }
        .arctic-hl-pill[data-theme="dark"] .arctic-hl-btn[data-active="true"] {
          color: #60a5fa;
          background: rgba(59, 130, 246, 0.18);
        }
        .arctic-hl-pill[data-theme="light"] .arctic-hl-btn[data-active="true"] {
          color: #2563eb;
          background: rgba(37, 99, 235, 0.11);
        }
        .arctic-hl-sep {
          width: 1px;
          height: 14px;
          background: rgba(128, 128, 128, 0.24);
        }
        .arctic-hl-btn[hidden],
        .arctic-hl-sep[hidden] {
          display: none !important;
        }
        .arctic-hl-icon {
          width: 13px;
          height: 13px;
          flex-shrink: 0;
        }
        .arctic-hl-translate-popup {
          position: fixed;
          width: min(356px, calc(100vw - 16px));
          border-radius: 13px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 12.5px;
          line-height: 1.45;
          pointer-events: auto;
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
          box-shadow: 0 16px 38px rgba(0, 0, 0, 0.28), 0 3px 10px rgba(0, 0, 0, 0.14);
          animation: arcticHlFadeIn 0.14s cubic-bezier(0.16, 1, 0.3, 1);
          overflow: hidden;
          display: flex;
          flex-direction: column;
        }
        .arctic-hl-translate-popup[data-theme="dark"] {
          background: rgba(24, 24, 27, 0.97);
          border: 1px solid rgba(255, 255, 255, 0.14);
          color: #f4f4f5;
        }
        .arctic-hl-translate-popup[data-theme="light"] {
          background: rgba(255, 255, 255, 0.98);
          border: 1px solid rgba(0, 0, 0, 0.11);
          color: #18181b;
        }
        .arctic-hl-popup-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          padding: 7px 9px 7px 10px;
          border-bottom: 1px solid rgba(128, 128, 128, 0.16);
          user-select: none;
          -webkit-user-select: none;
        }
        .arctic-hl-lang-pair {
          display: flex;
          align-items: center;
          gap: 6px;
          min-width: 0;
          flex: 1;
        }
        .arctic-hl-gt-badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 20px;
          height: 20px;
          border-radius: 6px;
          background: rgba(59, 130, 246, 0.16);
          color: #3b82f6;
          flex-shrink: 0;
        }
        .arctic-hl-translate-popup[data-theme="dark"] .arctic-hl-gt-badge {
          color: #60a5fa;
          background: rgba(59, 130, 246, 0.2);
        }
        .arctic-hl-source-lang {
          font-size: 11px;
          font-weight: 600;
          opacity: 0.78;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 112px;
        }
        .arctic-hl-lang-arrow {
          display: inline-flex;
          align-items: center;
          opacity: 0.45;
          flex-shrink: 0;
        }
        .arctic-hl-arrow-icon {
          width: 11px;
          height: 11px;
        }
        .arctic-hl-target-select {
          font-family: inherit;
          font-size: 11.5px;
          font-weight: 600;
          padding: 3px 6px;
          border-radius: 6px;
          cursor: pointer;
          max-width: 145px;
          outline: none;
        }
        .arctic-hl-translate-popup[data-theme="dark"] .arctic-hl-target-select {
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.14);
          color: #f4f4f5;
        }
        .arctic-hl-translate-popup[data-theme="dark"] .arctic-hl-target-select option {
          background: #18181b;
          color: #f4f4f5;
        }
        .arctic-hl-translate-popup[data-theme="light"] .arctic-hl-target-select {
          background: rgba(0, 0, 0, 0.045);
          border: 1px solid rgba(0, 0, 0, 0.12);
          color: #18181b;
        }
        .arctic-hl-translate-popup[data-theme="light"] .arctic-hl-target-select option {
          background: #ffffff;
          color: #18181b;
        }
        .arctic-hl-popup-close {
          all: unset;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border-radius: 6px;
          cursor: pointer;
          opacity: 0.62;
          flex-shrink: 0;
          transition: opacity 0.12s ease, background-color 0.12s ease;
        }
        .arctic-hl-popup-close:hover {
          opacity: 1;
          background: rgba(128, 128, 128, 0.16);
        }
        .arctic-hl-popup-body {
          padding: 10px 12px;
          max-height: 210px;
          overflow-y: auto;
          user-select: text;
          -webkit-user-select: text;
          word-break: break-word;
        }
        .arctic-hl-translated-text {
          font-size: 13px;
          line-height: 1.5;
          font-weight: 450;
          white-space: pre-wrap;
        }
        .arctic-hl-translit {
          margin-top: 5px;
          font-size: 11px;
          opacity: 0.65;
          font-style: italic;
        }
        .arctic-hl-dict {
          margin-top: 8px;
          padding-top: 7px;
          border-top: 1px dashed rgba(128, 128, 128, 0.22);
          display: flex;
          flex-direction: column;
          gap: 3px;
          font-size: 11px;
        }
        .arctic-hl-dict-row {
          display: flex;
          align-items: baseline;
          gap: 6px;
        }
        .arctic-hl-dict-pos {
          font-weight: 600;
          text-transform: lowercase;
          color: #3b82f6;
          flex-shrink: 0;
        }
        .arctic-hl-translate-popup[data-theme="dark"] .arctic-hl-dict-pos {
          color: #60a5fa;
        }
        .arctic-hl-dict-terms {
          opacity: 0.82;
        }
        .arctic-hl-popup-loading {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 12px;
          opacity: 0.75;
          padding: 4px 0;
          user-select: none;
        }
        .arctic-hl-spinner {
          width: 13px;
          height: 13px;
          border-radius: 999px;
          border: 2px solid rgba(59, 130, 246, 0.28);
          border-top-color: #3b82f6;
          animation: arcticHlSpin 0.7s linear infinite;
          flex-shrink: 0;
        }
        @keyframes arcticHlSpin {
          to {
            transform: rotate(360deg);
          }
        }
        .arctic-hl-popup-error {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 11.5px;
          color: #ef4444;
        }
        .arctic-hl-translate-popup[data-theme="dark"] .arctic-hl-popup-error {
          color: #f87171;
        }
        .arctic-hl-retry-btn {
          border: 1px solid rgba(128, 128, 128, 0.28);
          padding: 3px 8px;
          font-size: 11px;
          flex-shrink: 0;
        }
        .arctic-hl-popup-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 5px 9px 6px 10px;
          border-top: 1px solid rgba(128, 128, 128, 0.14);
          user-select: none;
          -webkit-user-select: none;
        }
        .arctic-hl-open-gt-btn {
          all: unset;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 11px;
          font-weight: 500;
          opacity: 0.65;
          cursor: pointer;
          padding: 3px 5px;
          border-radius: 6px;
          transition: opacity 0.12s ease, background-color 0.12s ease;
        }
        .arctic-hl-open-gt-btn:hover {
          opacity: 1;
          background: rgba(128, 128, 128, 0.12);
        }
        .arctic-hl-copy-trans-btn:disabled {
          opacity: 0.4;
          cursor: default;
        }
        .arctic-hl-translate-popup[data-theme="dark"] .arctic-hl-copy-trans-btn:not(:disabled):hover {
          background: rgba(255, 255, 255, 0.11);
        }
        .arctic-hl-translate-popup[data-theme="light"] .arctic-hl-copy-trans-btn:not(:disabled):hover {
          background: rgba(0, 0, 0, 0.06);
        }
      `;

      pillEl = document.createElement('div');
      pillEl.className = 'arctic-hl-pill';
      pillEl.setAttribute('role', 'toolbar');
      pillEl.setAttribute('aria-label', 'Arctic Highlight Actions');

      // Prevent mousedown inside pill from collapsing the page's text selection
      pillEl.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      pillEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });

      actionBtnEl = document.createElement('button');
      actionBtnEl.type = 'button';
      actionBtnEl.className = 'arctic-hl-btn arctic-hl-action-btn';
      actionBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!currentSelectedText || !isExtensionContextValid()) return;
        const linkTarget = currentDetectedLinkUrl;
        const queryText = currentSelectedText;
        unmountPill();

        if (linkTarget) {
          chrome.runtime.sendMessage(
            {
              type: 'OPEN_SELECTED_LINK',
              url: linkTarget
            },
            () => {
              void chrome.runtime.lastError;
            }
          );
        } else {
          chrome.runtime.sendMessage(
            {
              type: 'SEARCH_SELECTED_TEXT',
              query: queryText
            },
            () => {
              void chrome.runtime.lastError;
            }
          );
        }
      });

      sep0El = document.createElement('div');
      sep0El.className = 'arctic-hl-sep';

      translateBtnEl = document.createElement('button');
      translateBtnEl.type = 'button';
      translateBtnEl.className = 'arctic-hl-btn arctic-hl-translate-btn';
      translateBtnEl.setAttribute('aria-label', 'Translate with Google Translate');
      translateBtnEl.setAttribute('aria-expanded', 'false');
      translateBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!currentSelectedText || !isExtensionContextValid()) return;
        if (popupEl) {
          closeTranslatePopup();
          return;
        }
        requestSelectionTranslation('auto', false);
      });

      sepTranslateEl = document.createElement('div');
      sepTranslateEl.className = 'arctic-hl-sep';

      copyTextBtnEl = document.createElement('button');
      copyTextBtnEl.type = 'button';
      copyTextBtnEl.className = 'arctic-hl-btn arctic-hl-copy-text-btn';
      copyTextBtnEl.setAttribute('aria-label', 'Copy Selected Text');
      copyTextBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!currentSelectedText) return;

        copyWithButtonFeedback(
          currentSelectedText,
          () => copyTextBtnEl,
          COPY_TEXT_SVG,
          'Copy Text',
          'Copied Text!'
        );
      });

      sep1El = document.createElement('div');
      sep1El.className = 'arctic-hl-sep';

      copyBtnEl = document.createElement('button');
      copyBtnEl.type = 'button';
      copyBtnEl.className = 'arctic-hl-btn arctic-hl-copy-btn';
      copyBtnEl.setAttribute('aria-label', 'Copy Link to Highlight');
      copyBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!currentSelectedText) return;
        const highlightUrl = buildPageHighlightUrl(
          window.location.href,
          currentSelectedText
        );
        if (!highlightUrl) return;

        // Capture the user's exact live selection range before any clipboard operations
        const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
        const selectedRange =
          sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;

        const copied = copyWithButtonFeedback(
          highlightUrl,
          () => copyBtnEl,
          LINK_SVG,
          'Copy Link',
          'Copied Link!'
        );
        if (copied) {
          // Highlight the user's selected range in-place via CSS Custom Highlight API
          // without scrolling the page or mutating/normalizing host DOM nodes.
          applyNonMutatingRangeHighlight(selectedRange);
        }
      });

      sep2El = document.createElement('div');
      sep2El.className = 'arctic-hl-sep';

      saveBtnEl = document.createElement('button');
      saveBtnEl.type = 'button';
      saveBtnEl.className = 'arctic-hl-btn arctic-hl-save-btn';
      saveBtnEl.setAttribute('aria-label', 'Save Highlight to Space');
      saveBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!currentSelectedText || !isExtensionContextValid()) return;
        const highlightUrl = buildPageHighlightUrl(
          window.location.href,
          currentSelectedText
        );
        if (!highlightUrl) return;

        chrome.runtime.sendMessage(
          {
            type: 'SAVE_HIGHLIGHT_BOOKMARK',
            url: highlightUrl,
            pageUrl: window.location.href,
            pageTitle: document.title || '',
            quote: currentSelectedText
          },
          (resp: { ok?: boolean; spaceName?: string } | undefined) => {
            void chrome.runtime.lastError;
            if (resp && resp.ok === false) return;
            if (saveBtnEl) {
              const targetLabel = resp?.spaceName ? `Saved to ${resp.spaceName}!` : 'Saved Highlight!';
              saveBtnEl.setAttribute('data-success', 'true');
              setButtonContent(saveBtnEl, CHECK_SVG, targetLabel);
            }
            if (autoHideTimer) clearTimeout(autoHideTimer);
            autoHideTimer = setTimeout(() => {
              autoHideTimer = null;
              if (popupEl) {
                if (saveBtnEl) {
                  saveBtnEl.removeAttribute('data-success');
                  setButtonContent(saveBtnEl, BOOKMARK_SVG, 'Save Highlight');
                }
              } else {
                unmountPill();
              }
            }, 1100);
          }
        );
      });

      pillEl.appendChild(copyTextBtnEl);
      pillEl.appendChild(sep0El);
      pillEl.appendChild(copyBtnEl);
      pillEl.appendChild(sep1El);
      pillEl.appendChild(actionBtnEl);
      pillEl.appendChild(sep2El);
      pillEl.appendChild(saveBtnEl);
      pillEl.appendChild(sepTranslateEl);
      pillEl.appendChild(translateBtnEl);
      shadowRootRef.appendChild(style);
      shadowRootRef.appendChild(pillEl);
      document.body.appendChild(hostEl);
    }

    if (!pillEl || !actionBtnEl || !translateBtnEl || !copyTextBtnEl || !copyBtnEl || !saveBtnEl) return;

    pillEl.setAttribute('data-theme', resolveEffectiveTheme());
    actionBtnEl.removeAttribute('data-success');
    if (detectedLinkUrl) {
      actionBtnEl.setAttribute('data-action', 'open-link');
      actionBtnEl.setAttribute('aria-label', 'Open Link');
      setButtonContent(actionBtnEl, OPEN_LINK_SVG, 'Open Link');
    } else {
      actionBtnEl.setAttribute('data-action', 'search-web');
      actionBtnEl.setAttribute('aria-label', 'Search Web');
      setButtonContent(actionBtnEl, SEARCH_WEB_SVG, 'Search Web');
    }
    translateBtnEl.removeAttribute('data-active');
    translateBtnEl.setAttribute('aria-expanded', 'false');
    setButtonContent(translateBtnEl, TRANSLATE_SVG, 'Translate');
    copyTextBtnEl.removeAttribute('data-success');
    setButtonContent(copyTextBtnEl, COPY_TEXT_SVG, 'Copy Text');
    copyBtnEl.removeAttribute('data-success');
    setButtonContent(copyBtnEl, LINK_SVG, 'Copy Link');
    saveBtnEl.removeAttribute('data-success');
    setButtonContent(saveBtnEl, BOOKMARK_SVG, 'Save Highlight');

    const visibleCount = syncPillActionVisibility();
    if (visibleCount === 0) {
      unmountPill();
      return;
    }
    positionMountedPill(visibleCount);
  }

  function evaluateSelection(): void {
    if (!isExtensionContextValid()) {
      cleanupAll();
      return;
    }
    if (!isEnabled || !hasAnyEnabledPillAction()) {
      unmountPill();
      return;
    }
    if (isEditableTarget(document.activeElement)) {
      unmountPill();
      return;
    }

    const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      unmountPill();
      return;
    }

    if (isEditableTarget(sel.anchorNode) || isEditableTarget(sel.focusNode)) {
      unmountPill();
      return;
    }

    const rawText = sel.toString().trim();
    if (rawText.length < 2 || rawText.length > 2500) {
      unmountPill();
      return;
    }

    let range: Range | null = null;
    let rect = { top: 0, bottom: 0, left: 0, width: 0, height: 0 };
    try {
      range = sel.getRangeAt(0);
    } catch {
      range = null;
    }

    if (range && typeof range.getBoundingClientRect === 'function') {
      try {
        const r = range.getBoundingClientRect();
        rect = {
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          width: r.width,
          height: r.height
        };
      } catch {
        // use pointer fallback
      }
    }

    let langHint = '';
    try {
      const refNode = range?.startContainer || sel.anchorNode;
      const startEl = refNode instanceof Element ? refNode : refNode?.parentElement;
      const langAncestor = startEl?.closest?.('[lang]');
      langHint =
        (langAncestor?.getAttribute('lang') || document.documentElement?.lang || '').trim();
    } catch {
      langHint = (document.documentElement?.lang || '').trim();
    }

    const detectedLinkUrl = resolveSelectedLinkUrl(rawText, range);
    mountOrUpdatePill(rawText, rect, detectedLinkUrl, langHint);
  }

  const handleMouseUp = (e: MouseEvent) => {
    if (!isExtensionContextValid()) {
      cleanupAll();
      return;
    }
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (hostEl && (e.target === hostEl || path.includes(hostEl))) {
      return;
    }

    lastPointerX = e.clientX || 160;
    lastPointerY = e.clientY || 120;

    if (selectionTimer) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      selectionTimer = null;
      evaluateSelection();
    }, 15);
  };

  const handlePointerDown = (e: MouseEvent | PointerEvent) => {
    if (!hostEl) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (e.target === hostEl || path.includes(hostEl)) {
      return;
    }
    unmountPill();
  };

  const handleKeyUp = (e: KeyboardEvent) => {
    if (!isExtensionContextValid()) {
      cleanupAll();
      return;
    }
    if (e.key === 'Escape') {
      unmountPill();
      return;
    }
    if (
      e.shiftKey &&
      (e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown')
    ) {
      if (selectionTimer) clearTimeout(selectionTimer);
      selectionTimer = setTimeout(() => {
        selectionTimer = null;
        evaluateSelection();
      }, 15);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && hostEl) {
      unmountPill();
    }
  };

  const handleScroll = (e: Event) => {
    if (!hostEl) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (e.target === hostEl || path.includes(hostEl)) {
      return;
    }
    if (popupEl) {
      return;
    }
    unmountPill();
  };

  const handleResize = () => {
    if (!hostEl) return;
    if (popupEl) {
      positionTranslatePopup();
      return;
    }
    unmountPill();
  };

  let pageListenersAttached = false;

  const handleStorageChanged = (
    changes: { [key: string]: chrome.storage.StorageChange },
    areaName: string
  ) => {
    if (!isExtensionContextValid()) {
      cleanupAll();
      return;
    }
    if (areaName === 'local') {
      if (changes.highlightPillEnabled !== undefined) {
        isEnabled = changes.highlightPillEnabled.newValue !== false;
        if (isEnabled) {
          attachPageListeners();
        } else {
          unmountPill();
          detachPageListeners();
        }
      }
      if (changes.highlightPillActions !== undefined) {
        enabledActions = normalizePillActions(changes.highlightPillActions.newValue);
        if (!hasAnyEnabledPillAction()) {
          unmountPill();
        } else {
          if (!enabledActions.translate && popupEl) {
            closeTranslatePopup();
          }
          if (pillEl) {
            const visibleCount = syncPillActionVisibility();
            if (visibleCount === 0) {
              unmountPill();
            } else {
              positionMountedPill(visibleCount);
              if (popupEl) {
                positionTranslatePopup();
              }
            }
          }
        }
      }
      if (
        changes.theme?.newValue === 'light' ||
        changes.theme?.newValue === 'dark' ||
        changes.theme?.newValue === 'system'
      ) {
        themeMode = changes.theme.newValue;
        const effectiveTheme = resolveEffectiveTheme();
        if (pillEl) {
          pillEl.setAttribute('data-theme', effectiveTheme);
        }
        if (popupEl) {
          popupEl.setAttribute('data-theme', effectiveTheme);
        }
      }
    }
  };

  const handleRuntimeMessage = (message: { type?: string }) => {
    if (message && message.type === 'ARCTIC_REMOVE_HIGHLIGHT_PILL') {
      isEnabled = false;
      unmountPill();
      detachPageListeners();
    }
  };

  const handleSupersede = () => {
    cleanupAll();
  };

  function checkAndScrollToUrlHighlight(allowNavigationFallback = false): void {
    try {
      let candidateUrl = window.location?.href || '';
      if (
        allowNavigationFallback &&
        !candidateUrl.includes(':~:text=') &&
        typeof performance !== 'undefined'
      ) {
        const navEntries = performance.getEntriesByType?.('navigation');
        const navName = (navEntries?.[0] as { name?: string } | undefined)?.name;
        if (navName && navName.includes(':~:text=')) {
          candidateUrl = navName;
        }
      }
      const extracted = extractHighlightFromUrl(candidateUrl);
      if (extracted) {
        scrollToHighlightInDocument(extracted);
      }
    } catch {
      // ignore
    }
  }

  const handleHashChange = () => {
    checkAndScrollToUrlHighlight(false);
  };

  function attachPageListeners(): void {
    if (pageListenersAttached) return;
    pageListenersAttached = true;
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keyup', handleKeyUp);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('hashchange', handleHashChange);
  }

  function detachPageListeners(): void {
    if (!pageListenersAttached) return;
    pageListenersAttached = false;
    document.removeEventListener('mouseup', handleMouseUp);
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('keyup', handleKeyUp);
    document.removeEventListener('keydown', handleKeyDown, true);
    window.removeEventListener('scroll', handleScroll, true);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('hashchange', handleHashChange);
  }

  function cleanupAll(): void {
    unmountPill();
    sessionTranslationCache.clear();
    detachPageListeners();
    document.removeEventListener(SUPERSEDE_EVENT, handleSupersede);
    try {
      chrome.storage?.onChanged?.removeListener(handleStorageChanged);
      chrome.runtime?.onMessage?.removeListener(handleRuntimeMessage);
    } catch {
      // ignore invalidated context
    }
  }

  win.__arcticHighlightPillCleanup = cleanupAll;

  attachPageListeners();
  document.addEventListener(SUPERSEDE_EVENT, handleSupersede);

  // If the page was opened with a #:~:text=... highlight URL, scroll to and highlight the passage
  checkAndScrollToUrlHighlight(true);

  if (isExtensionContextValid()) {
    try {
      chrome.storage.onChanged.addListener(handleStorageChanged);
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
      chrome.storage.local.get(['highlightPillEnabled', 'highlightPillActions', 'theme'], (res) => {
        void chrome.runtime.lastError;
        if (!isExtensionContextValid()) return;
        if (typeof res?.highlightPillEnabled === 'boolean') {
          isEnabled = res.highlightPillEnabled;
          if (!isEnabled) {
            unmountPill();
            detachPageListeners();
          }
        }
        if (res?.highlightPillActions !== undefined) {
          enabledActions = normalizePillActions(res.highlightPillActions);
          if (!hasAnyEnabledPillAction()) {
            unmountPill();
          } else if (pillEl) {
            if (!enabledActions.translate && popupEl) {
              closeTranslatePopup();
            }
            const visibleCount = syncPillActionVisibility();
            if (visibleCount === 0) {
              unmountPill();
            } else {
              positionMountedPill(visibleCount);
            }
          }
        }
        if (
          res?.theme === 'light' ||
          res?.theme === 'dark' ||
          res?.theme === 'system'
        ) {
          themeMode = res.theme;
        }
      });
    } catch {
      cleanupAll();
    }
  }
})();

export type {};
