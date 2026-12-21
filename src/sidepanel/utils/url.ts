function extractRouteHash(rawHash: string): string {
  if (!rawHash) return '';
  const directiveIdx = rawHash.toLowerCase().indexOf(':~:');
  const hashContent = directiveIdx !== -1 ? rawHash.slice(0, directiveIdx) : rawHash;
  if (hashContent.length <= 1) return '';

  const isHashRoute =
    hashContent.startsWith('#/') ||
    hashContent.startsWith('#!/') ||
    hashContent.includes('/');
  if (!isHashRoute) return '';

  return hashContent.length > 2 && hashContent.endsWith('/')
    ? hashContent.slice(0, -1)
    : hashContent;
}

/**
 * Strict URL normalization helper for comparing currentUrl vs originalUrl.
 *
 * Rules:
 * 1. Strip trailing slashes (including root slash).
 * 2. Strip tracking query parameters (utm_*, fbclid, gclid, etc.).
 * 3. Strip URL fragments (including `#:~:text=` directives) unless hash routing (e.g. #/dashboard).
 * 4. Gracefully handle http vs https and www. prefixes.
 */
export function normalizeUrl(url: string): string {
  if (!url) return '';
  const trimmed = url.trim();

  try {
    const parsed = new URL(trimmed);

    // Only process standard web schemes
    const isWeb = parsed.protocol === 'http:' || parsed.protocol === 'https:';

    // Lowercase hostname and strip 'www.' prefix
    let hostname = parsed.hostname.toLowerCase();
    if (hostname.startsWith('www.')) {
      hostname = hostname.slice(4);
    }

    // Protocol normalization for web: equate http and https for non-local hosts
    let protocol = parsed.protocol.toLowerCase();
    if (protocol === 'file:' && hostname === 'localhost') {
      hostname = '';
    }
    const isLocal =
      hostname === 'localhost' ||
      hostname.startsWith('127.') ||
      hostname.startsWith('192.168.') ||
      hostname.endsWith('.local');

    if (isWeb && !isLocal && protocol === 'http:') {
      protocol = 'https:';
    }

    // Path normalization: remove trailing slash (even if root '/')
    let pathname = parsed.pathname;
    if (pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }

    // Filter tracking query params
    const searchParams = new URLSearchParams(parsed.search);
    const keysToRemove: string[] = [];
    for (const key of searchParams.keys()) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith('utm_') ||
        lower === 'fbclid' ||
        lower === 'gclid' ||
        lower === 'gbraid' ||
        lower === 'wbraid' ||
        lower === 'mc_eid' ||
        lower === 'igshid' ||
        lower === '_ga' ||
        lower === '_gl' ||
        lower === 'ref' ||
        lower === 'source'
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      searchParams.delete(key);
    }
    searchParams.sort();
    const search = searchParams.toString() ? `?${searchParams.toString()}` : '';

    // Fragment handling: preserve hash routing (e.g., #/route or #!/route) while stripping anchors & :~:text= directives
    const hash = extractRouteHash(parsed.hash);

    const port = parsed.port ? `:${parsed.port}` : '';

    return `${protocol}//${hostname}${port}${pathname}${search}${hash}`;
  } catch {
    // Fallback for non-standard or malformed URLs
    let fallback = trimmed.toLowerCase();
    if (fallback.endsWith('/')) {
      fallback = fallback.slice(0, -1);
    }
    return fallback;
  }
}

/**
 * Checks if the user's active/current URL has drifted from the bookmarked anchor URL.
 */
export function isUrlNavigatedAway(currentUrl: string, originalUrl: string): boolean {
  if (!currentUrl || !originalUrl) return false;
  return normalizeUrl(currentUrl) !== normalizeUrl(originalUrl);
}

/**
 * Extracts the effective URL of a browser tab, gracefully handling sleeping/discarded
 * or session-restoring tabs where `tab.url` may be empty or `about:blank` while
 * `tab.pendingUrl` (or a tab-suspender extension wrapper) holds the real destination.
 */
export function getEffectiveTabUrl(
  tab?: { url?: string; pendingUrl?: string } | null
): string {
  if (!tab) return '';
  const actualUrl = (tab.url || '').trim();
  const pendingUrl = (tab.pendingUrl || '').trim();

  const unwrapSuspendedUrl = (raw: string): string => {
    if (!raw.startsWith('chrome-extension://')) return raw;
    const ownId = typeof chrome !== 'undefined' ? chrome.runtime?.id : undefined;
    if (
      (ownId && raw.startsWith(`chrome-extension://${ownId}/`)) ||
      raw.includes('/newtab.html') ||
      raw.includes('/command.html') ||
      raw.includes('/sidepanel.html')
    ) {
      return raw;
    }
    try {
      const parsed = new URL(raw);
      for (const source of [parsed.search.slice(1), parsed.hash.slice(1)]) {
        if (!source) continue;
        const params = new URLSearchParams(source);
        const candidate = params.get('uri') || params.get('url') || params.get('target');
        if (candidate && /^https?:\/\//i.test(candidate.trim())) {
          return candidate.trim();
        }
      }
    } catch {
      // keep raw
    }
    return raw;
  };

  if (actualUrl && actualUrl !== 'about:blank') {
    return unwrapSuspendedUrl(actualUrl);
  }
  if (pendingUrl && pendingUrl !== 'about:blank') {
    return unwrapSuspendedUrl(pendingUrl);
  }
  return actualUrl || pendingUrl || '';
}

/**
 * Computes a canonical identity key for deterministic web-app entry redirects and
 * automatic URL mutations (such as Gmail, Google Calendar, Drive, Google Docs `?tab=t.0`,
 * Notion page slugs, Outlook, Discord) without falsely equating distinct content pages.
 */
export function getCanonicalUrlKey(url: string): string {
  if (!url) return '';
  const trimmed = url.trim();

  try {
    const parsed = new URL(trimmed);
    const isWeb = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (!isWeb) {
      return normalizeUrl(trimmed);
    }

    let hostname = parsed.hostname.toLowerCase();
    if (hostname.startsWith('www.')) {
      hostname = hostname.slice(4);
    }
    if (hostname === 'gmail.com') {
      hostname = 'mail.google.com';
    }

    let protocol = parsed.protocol.toLowerCase();
    const isLocal =
      hostname === 'localhost' ||
      hostname.startsWith('127.') ||
      hostname.startsWith('192.168.') ||
      hostname.endsWith('.local');
    if (!isLocal && protocol === 'http:') {
      protocol = 'https:';
    }

    let pathname = parsed.pathname;
    while (pathname.length > 0 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }

    const searchParams = new URLSearchParams(parsed.search);
    const keysToRemove: string[] = [];
    const isGoogleHost = hostname === 'google.com' || hostname.endsWith('.google.com');

    for (const key of searchParams.keys()) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith('utm_') ||
        lower === 'fbclid' ||
        lower === 'gclid' ||
        lower === 'gbraid' ||
        lower === 'wbraid' ||
        lower === 'mc_eid' ||
        lower === 'igshid' ||
        lower === '_ga' ||
        lower === '_gl' ||
        lower === 'ref' ||
        lower === 'source' ||
        lower === 'pli' ||
        (isGoogleHost && lower === 'authuser' && searchParams.get(key) === '0')
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      searchParams.delete(key);
    }

    let hash = extractRouteHash(parsed.hash);

    // Deterministic web-app canonicalizations
    if (hostname === 'mail.google.com') {
      const rawHash = parsed.hash || '';
      const directiveIdx = rawHash.toLowerCase().indexOf(':~:');
      const rawHashLower = (directiveIdx !== -1 ? rawHash.slice(0, directiveIdx) : rawHash).toLowerCase();
      const isDefaultInboxHash =
        rawHashLower === '' || rawHashLower === '#' || rawHashLower === '#inbox';
      if (
        isDefaultInboxHash &&
        (pathname === '' || pathname === '/mail' || pathname === '/mail/u/0')
      ) {
        pathname = '/mail/u/0';
        hash = '';
      }
    } else if (hostname === 'calendar.google.com') {
      if (
        pathname === '' ||
        pathname === '/calendar' ||
        pathname === '/calendar/u/0' ||
        /^\/calendar(?:\/u\/0)?\/r(?:\/(?:day|week|month|year|schedule|agenda|customday|customweek|4day))?$/i.test(
          pathname
        )
      ) {
        pathname = '/calendar/u/0/r';
      }
    } else if (hostname === 'drive.google.com') {
      if (
        pathname === '' ||
        pathname === '/drive' ||
        pathname === '/drive/my-drive' ||
        pathname === '/drive/home' ||
        pathname === '/drive/u/0' ||
        pathname === '/drive/u/0/my-drive' ||
        pathname === '/drive/u/0/home'
      ) {
        pathname = '/drive/u/0/my-drive';
      }
    } else if (hostname === 'keep.google.com') {
      if (pathname === '' || pathname === '/u/0') {
        pathname = '/u/0';
      }
    } else if (hostname === 'docs.google.com') {
      const docMatch = pathname.match(
        /^(?:\/u\/(\d+))?\/(document|spreadsheets|presentation|forms)\/d\/([^/]+)(?:\/(?:edit|view|preview))?$/i
      );
      if (docMatch) {
        const accountIdx = docMatch[1];
        const docType = docMatch[2].toLowerCase();
        const docId = docMatch[3];
        const accountPrefix = accountIdx && accountIdx !== '0' ? `/u/${accountIdx}` : '';
        pathname = `${accountPrefix}/${docType}/d/${docId}`;
        searchParams.delete('usp');
        if (searchParams.get('tab') === 't.0') {
          searchParams.delete('tab');
        }
      }
    } else if (
      hostname === 'outlook.live.com' ||
      hostname === 'outlook.office.com' ||
      hostname === 'outlook.office365.com'
    ) {
      const lowerPath = pathname.toLowerCase();
      if (
        lowerPath === '' ||
        lowerPath === '/mail' ||
        lowerPath === '/mail/0' ||
        lowerPath === '/mail/inbox' ||
        lowerPath === '/mail/0/inbox'
      ) {
        pathname = '/mail/0/inbox';
      }
    } else if (hostname === 'discord.com') {
      if (pathname === '/app' || pathname === '/channels/@me') {
        pathname = '/channels/@me';
      }
    } else if (hostname === 'notion.so' || hostname.endsWith('.notion.so')) {
      searchParams.delete('pvs');
      const notionIdMatch = pathname.match(
        /([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
      );
      if (notionIdMatch) {
        const cleanHex = notionIdMatch[1].replace(/-/g, '').toLowerCase();
        hostname = 'notion.so';
        pathname = `/page/${cleanHex}`;
      }
    }

    searchParams.sort();
    const search = searchParams.toString() ? `?${searchParams.toString()}` : '';
    const port = parsed.port ? `:${parsed.port}` : '';

    return `${protocol}//${hostname}${port}${pathname}${search}${hash}`;
  } catch {
    return normalizeUrl(trimmed);
  }
}

/**
 * Checks whether an open/sleeping tab's URL matches a bookmark's URL, either via
 * standard URL normalization or deterministic canonical redirect equivalence.
 */
export function doesTabUrlMatchBookmark(tabUrl: string, bookmarkUrl: string): boolean {
  if (!tabUrl || !bookmarkUrl) return false;
  if (normalizeUrl(tabUrl) === normalizeUrl(bookmarkUrl)) return true;
  return getCanonicalUrlKey(tabUrl) === getCanonicalUrlKey(bookmarkUrl);
}

export function cleanDocumentTabTitle(rawTitle?: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .replace(/\s*(?:[-–—|]\s*(?:Google\s+(?:Docs|Sheets|Slides)|Notion))$/i, '')
    .trim();
}

export function isAutoRenameableDocumentUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'docs.google.com') {
      return /^(?:\/u\/\d+)?\/(document|spreadsheets|presentation)\/d\/[^/]+/i.test(
        parsed.pathname
      );
    }
    if (host === 'notion.so' || host.endsWith('.notion.so')) {
      return !parsed.pathname.toLowerCase().startsWith('/login');
    }
    return false;
  } catch {
    return false;
  }
}

export function isUntitledOrPlaceholderDocumentTitle(rawTitle?: string): boolean {
  const cleaned = cleanDocumentTabTitle(rawTitle);
  if (!cleaned) return true;
  const lower = cleaned.toLowerCase();
  if (
    lower === 'untitled' ||
    lower === 'untitled document' ||
    lower === 'untitled spreadsheet' ||
    lower === 'untitled presentation' ||
    lower === 'new google doc' ||
    lower === 'new google sheet' ||
    lower === 'new google slides' ||
    lower === 'new notion page' ||
    lower === 'new github gist' ||
    lower === 'google docs' ||
    lower === 'google sheets' ||
    lower === 'google slides' ||
    lower === 'notion' ||
    lower === 'loading' ||
    lower === 'loading...'
  ) {
    return true;
  }
  if (
    /^https?:\/\//i.test(cleaned) ||
    /^(?:www\.)?(?:docs\.google\.com|notion\.so)\b/i.test(cleaned) ||
    lower.includes('.new')
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves a one-time automatic bookmark title update when an untitled Google Doc/Sheet/Slides
 * or Notion bookmark gets named by the user inside the document for the first time.
 * Returns null if the bookmark already has a custom/non-untitled title, if the tab navigated away,
 * or if the incoming tab title is still an untitled/transient placeholder.
 */
export function resolveUntitledDocumentTitleUpdate(
  bookmarkTitle: string | undefined,
  originalUrl: string,
  currentUrl: string,
  tabTitle?: string
): string | null {
  if (!originalUrl || !currentUrl || !tabTitle) return null;
  if (!isAutoRenameableDocumentUrl(originalUrl)) return null;
  if (!doesTabUrlMatchBookmark(currentUrl, originalUrl)) return null;
  if (!isUntitledOrPlaceholderDocumentTitle(bookmarkTitle)) return null;

  const cleanedTabTitle = cleanDocumentTabTitle(tabTitle);
  if (isUntitledOrPlaceholderDocumentTitle(cleanedTabTitle)) {
    return null;
  }
  return cleanedTabTitle;
}

export interface DotNewRedirectResolution {
  nextOriginalUrl: string;
  bookmarkTitleUpdate?: string;
}

/**
 * Resolves `.new` document creation shortcuts (`docs.new`, `sheets.new`, `slides.new`,
 * `notion.new`, `gist.new`) once they redirect to the newly created document URL.
 */
export function resolveDotNewRedirect(
  originalUrl: string,
  currentUrl: string,
  tabTitle?: string
): DotNewRedirectResolution | null {
  if (!originalUrl || !currentUrl) return null;
  const normOrig = normalizeUrl(originalUrl);
  const isDotNewRedirect =
    ((normOrig === 'https://docs.new' || normOrig === 'https://document.new') &&
      currentUrl.startsWith('https://docs.google.com/document/d/')) ||
    ((normOrig === 'https://sheets.new' || normOrig === 'https://spreadsheet.new') &&
      currentUrl.startsWith('https://docs.google.com/spreadsheets/d/')) ||
    ((normOrig === 'https://slides.new' || normOrig === 'https://presentation.new') &&
      currentUrl.startsWith('https://docs.google.com/presentation/d/')) ||
    (normOrig === 'https://notion.new' &&
      (currentUrl.startsWith('https://www.notion.so/') ||
        currentUrl.startsWith('https://notion.so/')) &&
      !currentUrl.includes('/login')) ||
    (normOrig === 'https://gist.new' && currentUrl.startsWith('https://gist.github.com/'));

  if (!isDotNewRedirect) return null;

  const cleanedTitle = cleanDocumentTabTitle(tabTitle);
  const isDefaultPlaceholderTitle =
    !cleanedTitle ||
    cleanedTitle.includes('.new') ||
    cleanedTitle.startsWith('New Google ') ||
    cleanedTitle === 'New Notion Page' ||
    cleanedTitle === 'New GitHub Gist';

  return {
    nextOriginalUrl: currentUrl,
    ...(!isDefaultPlaceholderTitle ? { bookmarkTitleUpdate: cleanedTitle } : {})
  };
}

/**
 * Returns the Chrome internal favicon API URL.
 * Requires "favicon" permission in manifest.json.
 * Maps `.new` shortcut URLs to their canonical origins so Chrome's favicon cache resolves their website icon.
 */
export function getFaviconUrl(pageUrl: string, size: number = 32): string {
  if (!pageUrl) return '';
  let resolvedUrl = pageUrl;
  try {
    const host = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'docs.new' || host === 'document.new') {
      resolvedUrl = 'https://docs.google.com/document/';
    } else if (host === 'sheets.new' || host === 'spreadsheet.new') {
      resolvedUrl = 'https://docs.google.com/spreadsheets/';
    } else if (host === 'slides.new' || host === 'presentation.new') {
      resolvedUrl = 'https://docs.google.com/presentation/';
    } else if (host === 'notion.new') {
      resolvedUrl = 'https://www.notion.so/';
    } else if (host === 'gist.new') {
      resolvedUrl = 'https://gist.github.com/';
    }
  } catch {
    // keep raw pageUrl
  }
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    return `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(resolvedUrl)}&size=${size}`;
  }
  return '';
}

/**
 * Extracts a readable domain string for display/tooltips.
 */
export function getDomainFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    let host = parsed.hostname;
    if (host.startsWith('www.')) host = host.slice(4);
    return host;
  } catch {
    return url;
  }
}

export const ARCTIC_SCRATCHPAD_PREFIX = 'https://arctic.local/note/';
export const ARCTIC_GLOBAL_SCRATCHPAD_URL = 'https://arctic.local/scratchpad';

export function isScratchpadUrl(url?: string): boolean {
  if (!url) return false;
  return (
    url.startsWith(ARCTIC_SCRATCHPAD_PREFIX) ||
    url.startsWith(ARCTIC_GLOBAL_SCRATCHPAD_URL) ||
    url.startsWith('arctic://note/')
  );
}

export function getScratchpadNoteId(url?: string): string {
  if (!url) return '';
  let rest = '';
  if (url.startsWith(ARCTIC_SCRATCHPAD_PREFIX)) {
    rest = url.slice(ARCTIC_SCRATCHPAD_PREFIX.length);
  } else if (url.startsWith('arctic://note/')) {
    rest = url.slice('arctic://note/'.length);
  }
  if (!rest) return '';
  return rest.split('#')[0].split('?')[0];
}

/**
 * Encodes text into a URL-safe hash fragment.
 */
export function encodeNoteHash(text: string): string {
  if (!text) return '';
  try {
    return encodeURIComponent(text);
  } catch {
    return '';
  }
}

/**
 * Decodes text from a URL hash fragment.
 */
export function decodeNoteHash(hash: string): string {
  if (!hash) return '';
  try {
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    return decodeURIComponent(raw);
  } catch {
    return '';
  }
}

/**
 * Extracts decoded note content from a note bookmark URL (either from hash or query).
 */
export function extractNoteContentFromUrl(url?: string): string {
  if (!url) return '';
  const hashIdx = url.indexOf('#');
  if (hashIdx !== -1) {
    return decodeNoteHash(url.slice(hashIdx + 1));
  }
  return '';
}

export function isGoogleDocUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('docs.new') ||
    lower.includes('document.new') ||
    lower.includes('docs.google.com/document')
  );
}

const EXPLICIT_URL_SCHEME_RE = /^(?:https?|file|chrome|chrome-extension|edge|ftp):\/\//i;
const SPECIAL_URL_SCHEME_RE = /^(?:about|view-source|data|blob):/i;
const UNIX_LOCAL_FILE_PATH_RE =
  /^\/(?:Users|home|var|tmp|opt|mnt|Volumes|Library|Applications|private|etc)\/.+/;
const WINDOWS_LOCAL_FILE_PATH_RE = /^[a-zA-Z]:[\\/].+/;
const LOCALHOST_NAVIGATION_RE = /^localhost(:\d+)?([/?#].*)?$/i;
const IPV4_NAVIGATION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?([/?#].*)?$/;
const IPV6_LOCAL_NAVIGATION_RE = /^\[::1\](:\d+)?([/?#].*)?$/;
const DOMAIN_NAVIGATION_RE = /^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d+)?([/?#].*)?$/i;

/**
 * Checks whether a URL uses the local `file://` scheme.
 */
export function isFileUrl(url?: string): boolean {
  if (!url) return false;
  return /^file:\/\//i.test(url.trim());
}

/**
 * Determines whether user address-bar / command-bar input should be navigated to
 * directly as a URL or local file path rather than sent to a web search engine.
 */
export function isDirectNavigationUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  if (EXPLICIT_URL_SCHEME_RE.test(trimmed) || SPECIAL_URL_SCHEME_RE.test(trimmed)) {
    return true;
  }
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

/**
 * Normalizes direct URL / local file path input for `chrome.tabs.update` / `create`.
 * Returns `null` when the input should be treated as a search query.
 */
export function normalizeNavigationInput(input: string): string | null {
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
