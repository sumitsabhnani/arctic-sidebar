export interface TranslateDictionaryEntry {
  pos: string;
  terms: string[];
}

export interface TranslateSelectionResult {
  ok: boolean;
  translatedText?: string;
  detectedSourceLang?: string;
  targetLang?: string;
  preferredLanguages?: string[];
  transliteration?: string;
  dictionary?: TranslateDictionaryEntry[];
  googleTranslateUrl?: string;
  error?: string;
}

export interface TranslateSelectionOptions {
  text: string;
  targetLang?: string;
  sourceLang?: string;
  pageLanguage?: string;
  navigatorLanguages?: readonly string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface GoogleTranslateDjSentence {
  trans?: string;
  orig?: string;
  translit?: string;
  src_translit?: string;
}

interface GoogleTranslateDjDictEntry {
  pos?: string;
  terms?: string[];
}

interface GoogleTranslateDjResponse {
  sentences?: GoogleTranslateDjSentence[];
  dict?: GoogleTranslateDjDictEntry[];
  src?: string;
  confidence?: number;
  ld_result?: {
    srclangs?: string[];
  };
}

export const SUPPORTED_TRANSLATE_LANGUAGES: readonly string[] = [
  'en',
  'de',
  'es',
  'fr',
  'it',
  'pt',
  'nl',
  'pl',
  'ru',
  'uk',
  'ja',
  'ko',
  'zh-CN',
  'zh-TW',
  'ar',
  'hi',
  'bn',
  'tr',
  'vi',
  'th',
  'id',
  'ms',
  'fil',
  'sv',
  'no',
  'da',
  'fi',
  'cs',
  'sk',
  'hu',
  'ro',
  'bg',
  'el',
  'he',
  'fa',
  'ur',
  'ta',
  'te',
  'mr',
  'gu',
  'kn',
  'ml',
  'pa',
  'sw',
  'af',
  'ca',
  'hr',
  'sr',
  'sl',
  'lt',
  'lv',
  'et'
];

const LEGACY_GOOGLE_LANG_MAP: Record<string, string> = {
  iw: 'he',
  in: 'id',
  jw: 'jv',
  ji: 'yi',
  nb: 'no',
  nn: 'no',
  tl: 'fil'
};

const MAX_TRANSLATE_CHARS = 2500;
const GET_URL_ENCODED_LIMIT = 1800;
const DEFAULT_TIMEOUT_MS = 8000;

export function normalizeTranslateLangCode(rawTag?: string | null): string {
  if (!rawTag || typeof rawTag !== 'string') return '';
  const cleaned = rawTag.trim().replace(/_/g, '-');
  if (!cleaned) return '';

  const parts = cleaned.toLowerCase().split('-').filter(Boolean);
  if (parts.length === 0) return '';

  const primary = parts[0];
  if (primary === 'auto' || primary === 'und') return '';

  if (primary === 'zh') {
    const isTraditional =
      parts.includes('hant') ||
      parts.includes('tw') ||
      parts.includes('hk') ||
      parts.includes('mo');
    return isTraditional ? 'zh-TW' : 'zh-CN';
  }

  const mapped = LEGACY_GOOGLE_LANG_MAP[primary] || primary;
  if (!/^[a-z]{2,3}$/.test(mapped)) {
    return '';
  }
  return mapped;
}

export function resolvePreferredTargetLanguages(options: {
  uiLanguage?: string | null;
  acceptLanguages?: readonly string[] | null;
  navigatorLanguages?: readonly string[] | null;
  pageLanguage?: string | null;
}): {
  primaryTarget: string;
  secondaryTarget: string | null;
  preferredList: string[];
} {
  const candidates: string[] = [];

  if (options.uiLanguage) {
    candidates.push(options.uiLanguage);
  }
  if (Array.isArray(options.acceptLanguages)) {
    for (const lang of options.acceptLanguages) {
      if (typeof lang === 'string') candidates.push(lang);
    }
  }
  if (Array.isArray(options.navigatorLanguages)) {
    for (const lang of options.navigatorLanguages) {
      if (typeof lang === 'string') candidates.push(lang);
    }
  }

  const seen = new Set<string>();
  const preferredList: string[] = [];
  for (const raw of candidates) {
    const norm = normalizeTranslateLangCode(raw);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      preferredList.push(norm);
    }
  }

  const primaryTarget = preferredList[0] || 'en';
  if (preferredList.length === 0) {
    preferredList.push('en');
  }

  let secondaryTarget: string | null = null;
  for (let i = 1; i < preferredList.length; i++) {
    if (preferredList[i] !== primaryTarget) {
      secondaryTarget = preferredList[i];
      break;
    }
  }

  if (!secondaryTarget && options.pageLanguage) {
    const normPage = normalizeTranslateLangCode(options.pageLanguage);
    if (normPage && normPage !== primaryTarget) {
      secondaryTarget = normPage;
    }
  }

  if (!secondaryTarget && primaryTarget !== 'en') {
    secondaryTarget = 'en';
  }

  return {
    primaryTarget,
    secondaryTarget,
    preferredList
  };
}

export function buildGoogleTranslateWebUrl(
  text: string,
  targetLang: string,
  sourceLang = 'auto'
): string {
  const cleanText = (text || '').trim().slice(0, MAX_TRANSLATE_CHARS);
  const tl = normalizeTranslateLangCode(targetLang) || 'en';
  const sl =
    sourceLang && sourceLang !== 'auto'
      ? normalizeTranslateLangCode(sourceLang) || 'auto'
      : 'auto';
  return `https://translate.google.com/?sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&text=${encodeURIComponent(cleanText)}&op=translate`;
}

export function parseGoogleTranslateResponse(
  data: unknown,
  fallbackSourceLang = ''
): {
  translatedText: string;
  detectedSourceLang: string;
  transliteration?: string;
  dictionary?: TranslateDictionaryEntry[];
} | null {
  if (!data) return null;

  // Format A: Structured dj=1 JSON response
  if (!Array.isArray(data) && typeof data === 'object') {
    const dj = data as GoogleTranslateDjResponse;
    const sentences = Array.isArray(dj.sentences) ? dj.sentences : [];
    const transParts: string[] = [];
    const targetTranslitParts: string[] = [];
    const sourceTranslitParts: string[] = [];

    for (const s of sentences) {
      if (!s || typeof s !== 'object') continue;
      if (typeof s.trans === 'string') {
        transParts.push(s.trans);
      }
      if (typeof s.translit === 'string' && s.translit.trim()) {
        targetTranslitParts.push(s.translit.trim());
      }
      if (typeof s.src_translit === 'string' && s.src_translit.trim()) {
        sourceTranslitParts.push(s.src_translit.trim());
      }
    }

    const translatedText = transParts.join('').trim();
    const rawSrc =
      (typeof dj.src === 'string' && dj.src) ||
      (Array.isArray(dj.ld_result?.srclangs) && dj.ld_result?.srclangs[0]) ||
      fallbackSourceLang;
    const detectedSourceLang = normalizeTranslateLangCode(rawSrc) || normalizeTranslateLangCode(fallbackSourceLang);

    const dictionary: TranslateDictionaryEntry[] = [];
    if (Array.isArray(dj.dict)) {
      for (const entry of dj.dict) {
        if (!entry || typeof entry.pos !== 'string' || !Array.isArray(entry.terms)) continue;
        const cleanTerms = entry.terms
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim())
          .slice(0, 5);
        if (entry.pos.trim() && cleanTerms.length > 0) {
          dictionary.push({ pos: entry.pos.trim(), terms: cleanTerms });
        }
        if (dictionary.length >= 3) break;
      }
    }

    if (!translatedText && dictionary.length === 0) {
      return null;
    }

    const finalText = translatedText || dictionary[0]?.terms[0] || '';
    const candidateTranslit =
      targetTranslitParts.join(' ').trim() || sourceTranslitParts.join(' ').trim();
    const transliteration =
      candidateTranslit && candidateTranslit.toLowerCase() !== finalText.toLowerCase()
        ? candidateTranslit
        : undefined;

    return {
      translatedText: finalText,
      detectedSourceLang,
      ...(transliteration ? { transliteration } : {}),
      ...(dictionary.length > 0 ? { dictionary } : {})
    };
  }

  // Format B: Classic positional nested-array response fallback
  if (Array.isArray(data)) {
    const sentenceRows = Array.isArray(data[0]) ? data[0] : [];
    const transParts: string[] = [];
    const translitParts: string[] = [];

    for (const row of sentenceRows) {
      if (!Array.isArray(row)) continue;
      if (typeof row[0] === 'string') {
        transParts.push(row[0]);
      }
      if (typeof row[2] === 'string' && row[2].trim()) {
        translitParts.push(row[2].trim());
      } else if (typeof row[3] === 'string' && row[3].trim()) {
        translitParts.push(row[3].trim());
      }
    }

    const translatedText = transParts.join('').trim();
    if (!translatedText) return null;

    const rawSrc = typeof data[2] === 'string' ? data[2] : fallbackSourceLang;
    const detectedSourceLang =
      normalizeTranslateLangCode(rawSrc) || normalizeTranslateLangCode(fallbackSourceLang);
    const candidateTranslit = translitParts.join(' ').trim();
    const transliteration =
      candidateTranslit && candidateTranslit.toLowerCase() !== translatedText.toLowerCase()
        ? candidateTranslit
        : undefined;

    return {
      translatedText,
      detectedSourceLang,
      ...(transliteration ? { transliteration } : {})
    };
  }

  return null;
}

async function readChromeLanguageEnvironment(sampleText: string): Promise<{
  uiLanguage: string;
  acceptLanguages: string[];
  cldDetectedLang: string;
}> {
  let uiLanguage = '';
  try {
    if (typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function') {
      uiLanguage = chrome.i18n.getUILanguage() || '';
    }
  } catch {
    // ignore
  }
  if (!uiLanguage && typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    uiLanguage = navigator.language;
  }

  const acceptPromise = (async (): Promise<string[]> => {
    try {
      if (typeof chrome !== 'undefined' && typeof chrome.i18n?.getAcceptLanguages === 'function') {
        const list = await chrome.i18n.getAcceptLanguages();
        if (Array.isArray(list)) {
          return list.filter((item): item is string => typeof item === 'string');
        }
      }
    } catch {
      // ignore
    }
    if (typeof navigator !== 'undefined' && Array.isArray(navigator.languages)) {
      return navigator.languages.filter((item): item is string => typeof item === 'string');
    }
    return [];
  })();

  const detectPromise = (async (): Promise<string> => {
    try {
      if (
        sampleText.length >= 12 &&
        typeof chrome !== 'undefined' &&
        typeof chrome.i18n?.detectLanguage === 'function'
      ) {
        const res = await chrome.i18n.detectLanguage(sampleText);
        const top = res?.languages?.[0];
        if (res?.isReliable && top && top.percentage >= 75) {
          return normalizeTranslateLangCode(top.language);
        }
      }
    } catch {
      // ignore
    }
    return '';
  })();

  const [acceptLanguages, cldDetectedLang] = await Promise.all([acceptPromise, detectPromise]);
  return {
    uiLanguage,
    acceptLanguages,
    cldDetectedLang
  };
}

async function requestGoogleTranslateEndpoint(params: {
  text: string;
  sourceLang: string;
  targetLang: string;
  fetchFn: typeof fetch;
  timeoutMs: number;
}): Promise<{
  translatedText: string;
  detectedSourceLang: string;
  transliteration?: string;
  dictionary?: TranslateDictionaryEntry[];
}> {
  const { text, sourceLang, targetLang, fetchFn, timeoutMs } = params;
  const queryBase = `client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t&dt=bd&dt=rm&dj=1`;
  const encodedQ = encodeURIComponent(text);
  const usePost = encodedQ.length > GET_URL_ENCODED_LIMIT;
  const endpointUrl = usePost
    ? `https://translate.googleapis.com/translate_a/single?${queryBase}`
    : `https://translate.googleapis.com/translate_a/single?${queryBase}&q=${encodedQ}`;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchFn(
      endpointUrl,
      usePost
        ? {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
            },
            body: new URLSearchParams({ q: text }).toString(),
            signal: controller.signal
          }
        : {
            method: 'GET',
            signal: controller.signal
          }
    );

    if (!response.ok) {
      throw new Error(`Translation service returned HTTP ${response.status}`);
    }

    const payload: unknown = await response.json();
    const parsed = parseGoogleTranslateResponse(payload, sourceLang);
    if (!parsed) {
      throw new Error('Could not parse translation response');
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export async function translateTextWithGoogle(
  options: TranslateSelectionOptions
): Promise<TranslateSelectionResult> {
  const cleanText = (options.text || '').trim().slice(0, MAX_TRANSLATE_CHARS);
  if (!cleanText) {
    return { ok: false, error: 'No text selected to translate.' };
  }

  const fetchFn =
    options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  if (!fetchFn) {
    return { ok: false, error: 'Network fetch is unavailable.' };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const env = await readChromeLanguageEnvironment(cleanText);
  const { primaryTarget, secondaryTarget, preferredList } = resolvePreferredTargetLanguages({
    uiLanguage: env.uiLanguage,
    acceptLanguages: env.acceptLanguages,
    navigatorLanguages: options.navigatorLanguages,
    pageLanguage: options.pageLanguage
  });

  const explicitTarget =
    options.targetLang && options.targetLang.trim().toLowerCase() !== 'auto'
      ? normalizeTranslateLangCode(options.targetLang)
      : '';

  const requestedSource =
    options.sourceLang && options.sourceLang.trim().toLowerCase() !== 'auto'
      ? normalizeTranslateLangCode(options.sourceLang) || 'auto'
      : 'auto';

  let activeTarget = explicitTarget || primaryTarget;
  if (
    !explicitTarget &&
    env.cldDetectedLang &&
    env.cldDetectedLang === primaryTarget &&
    secondaryTarget &&
    secondaryTarget !== primaryTarget
  ) {
    activeTarget = secondaryTarget;
  }

  try {
    let translated = await requestGoogleTranslateEndpoint({
      text: cleanText,
      sourceLang: requestedSource,
      targetLang: activeTarget,
      fetchFn,
      timeoutMs
    });

    // If auto-detecting target language and Google detected the source text is already
    // in the user's primary Chrome language, smart-pivot to their secondary language.
    if (
      !explicitTarget &&
      activeTarget === primaryTarget &&
      translated.detectedSourceLang === primaryTarget &&
      secondaryTarget &&
      secondaryTarget !== primaryTarget
    ) {
      activeTarget = secondaryTarget;
      translated = await requestGoogleTranslateEndpoint({
        text: cleanText,
        sourceLang: translated.detectedSourceLang || 'auto',
        targetLang: activeTarget,
        fetchFn,
        timeoutMs
      });
    }

    const detectedSource = translated.detectedSourceLang || 'auto';
    return {
      ok: true,
      translatedText: translated.translatedText,
      detectedSourceLang: detectedSource,
      targetLang: activeTarget,
      preferredLanguages: preferredList,
      ...(translated.transliteration ? { transliteration: translated.transliteration } : {}),
      ...(translated.dictionary ? { dictionary: translated.dictionary } : {}),
      googleTranslateUrl: buildGoogleTranslateWebUrl(cleanText, activeTarget, detectedSource)
    };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
    return {
      ok: false,
      targetLang: activeTarget,
      preferredLanguages: preferredList,
      googleTranslateUrl: buildGoogleTranslateWebUrl(cleanText, activeTarget, requestedSource),
      error: isAbort
        ? 'Translation timed out. Check your connection and try again.'
        : 'Could not reach Google Translate. Check your connection or open in Google Translate.'
    };
  }
}
