import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockChrome } from '../../test/setup';
import {
  buildGoogleTranslateWebUrl,
  normalizeTranslateLangCode,
  parseGoogleTranslateResponse,
  resolvePreferredTargetLanguages,
  translateTextWithGoogle
} from './translate';

describe('translate utility (Google Translate & Chrome language auto-detection)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes BCP-47, Chinese script variants, and legacy Google language tags', () => {
    expect(normalizeTranslateLangCode('en-US')).toBe('en');
    expect(normalizeTranslateLangCode('de_DE')).toBe('de');
    expect(normalizeTranslateLangCode('zh-CN')).toBe('zh-CN');
    expect(normalizeTranslateLangCode('zh-Hans-SG')).toBe('zh-CN');
    expect(normalizeTranslateLangCode('zh-TW')).toBe('zh-TW');
    expect(normalizeTranslateLangCode('zh-Hant-HK')).toBe('zh-TW');
    expect(normalizeTranslateLangCode('iw')).toBe('he');
    expect(normalizeTranslateLangCode('in')).toBe('id');
    expect(normalizeTranslateLangCode('nb-NO')).toBe('no');
    expect(normalizeTranslateLangCode('tl')).toBe('fil');
    expect(normalizeTranslateLangCode('auto')).toBe('');
    expect(normalizeTranslateLangCode('und')).toBe('');
    expect(normalizeTranslateLangCode('')).toBe('');
  });

  it('resolves primary and secondary target languages from Chrome UI, accept-languages, navigator, and page lang', () => {
    const bilingual = resolvePreferredTargetLanguages({
      uiLanguage: 'en-US',
      acceptLanguages: ['en-US', 'en', 'de-DE', 'fr-FR'],
      navigatorLanguages: ['en-US']
    });
    expect(bilingual.primaryTarget).toBe('en');
    expect(bilingual.secondaryTarget).toBe('de');
    expect(bilingual.preferredList).toEqual(['en', 'de', 'fr']);

    // Falls back to pageLanguage as secondary when Chrome settings are monolingual
    const monolingualOnGermanPage = resolvePreferredTargetLanguages({
      uiLanguage: 'en-GB',
      acceptLanguages: ['en-GB', 'en'],
      pageLanguage: 'de-AT'
    });
    expect(monolingualOnGermanPage.primaryTarget).toBe('en');
    expect(monolingualOnGermanPage.secondaryTarget).toBe('de');

    // Non-English monolingual Chrome falls back to English as secondary
    const germanOnly = resolvePreferredTargetLanguages({
      uiLanguage: 'de',
      acceptLanguages: ['de-DE']
    });
    expect(germanOnly.primaryTarget).toBe('de');
    expect(germanOnly.secondaryTarget).toBe('en');
  });

  it('parses both dj=1 structured JSON responses (including multi-sentence, transliteration, and dictionary) and array fallbacks', () => {
    const djParsed = parseGoogleTranslateResponse({
      sentences: [
        { trans: 'Good morning, ', orig: 'Guten Morgen, ' },
        { trans: 'how are you?', orig: 'wie geht es Ihnen?' },
        { src_translit: '' }
      ],
      dict: [
        {
          pos: 'interjection',
          terms: ['good morning', 'morning']
        }
      ],
      src: 'de'
    });

    expect(djParsed).toEqual({
      translatedText: 'Good morning, how are you?',
      detectedSourceLang: 'de',
      dictionary: [{ pos: 'interjection', terms: ['good morning', 'morning'] }]
    });

    const arrayParsed = parseGoogleTranslateResponse([
      [
        ['Hello world', 'こんにちは世界', null, 'Kon\'nichiwa sekai']
      ],
      null,
      'ja'
    ]);
    expect(arrayParsed).toEqual({
      translatedText: 'Hello world',
      detectedSourceLang: 'ja',
      transliteration: 'Kon\'nichiwa sekai'
    });
  });

  it('translates foreign text into the user primary Chrome language and smart-pivots to secondary language when text matches primary', async () => {
    Object.assign(mockChrome, {
      i18n: {
        getUILanguage: vi.fn(() => 'en-US'),
        getAcceptLanguages: vi.fn(async () => ['en-US', 'en', 'de-DE']),
        detectLanguage: vi.fn(async () => ({ isReliable: false, languages: [] }))
      }
    });

    // 1. Foreign text (German -> English) completes in 1 request
    const fetchForeign = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        sentences: [{ trans: 'Invoice for groceries', orig: 'Rechnung für Lebensmittel' }],
        src: 'de'
      })
    })) as unknown as typeof fetch;

    const foreignRes = await translateTextWithGoogle({
      text: 'Rechnung für Lebensmittel',
      fetchImpl: fetchForeign
    });

    expect(fetchForeign).toHaveBeenCalledTimes(1);
    expect(String((fetchForeign as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain('tl=en');
    expect(foreignRes.ok).toBe(true);
    expect(foreignRes.translatedText).toBe('Invoice for groceries');
    expect(foreignRes.detectedSourceLang).toBe('de');
    expect(foreignRes.targetLang).toBe('en');
    expect(foreignRes.preferredLanguages).toEqual(['en', 'de']);

    // 2. Text already in primary Chrome language (English) auto-pivots to secondary Chrome language (German)
    const fetchSame = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          sentences: [{ trans: 'Good evening', orig: 'Good evening' }],
          src: 'en'
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          sentences: [{ trans: 'Guten Abend', orig: 'Good evening' }],
          src: 'en'
        })
      }) as unknown as typeof fetch;

    const sameRes = await translateTextWithGoogle({
      text: 'Good evening',
      fetchImpl: fetchSame
    });

    expect(fetchSame).toHaveBeenCalledTimes(2);
    expect(String((fetchSame as ReturnType<typeof vi.fn>).mock.calls[1][0])).toContain('tl=de');
    expect(sameRes.ok).toBe(true);
    expect(sameRes.translatedText).toBe('Guten Abend');
    expect(sameRes.detectedSourceLang).toBe('en');
    expect(sameRes.targetLang).toBe('de');
  });

  it('pre-pivots in a single request when chrome.i18n.detectLanguage reliably detects primary language, and switches to POST for long Unicode selections', async () => {
    Object.assign(mockChrome, {
      i18n: {
        getUILanguage: vi.fn(() => 'en-US'),
        getAcceptLanguages: vi.fn(async () => ['en-US', 'es-ES']),
        detectLanguage: vi.fn(async () => ({
          isReliable: true,
          languages: [{ language: 'en', percentage: 98 }]
        }))
      }
    });

    const longJapanese = '日本語のテキストを翻訳します。'.repeat(70); // > 1800 URL-encoded bytes
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        sentences: [{ trans: 'Texto traducido', orig: longJapanese }],
        src: 'en'
      })
    })) as unknown as typeof fetch;

    const res = await translateTextWithGoogle({
      text: longJapanese,
      fetchImpl: fetchMock
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit
    ];
    expect(calledUrl).toContain('tl=es');
    expect(calledUrl).not.toContain('&q=');
    expect(calledInit.method).toBe('POST');
    expect(String(calledInit.body)).toContain('q=');
    expect(res.ok).toBe(true);
    expect(res.targetLang).toBe('es');
    expect(buildGoogleTranslateWebUrl('Hola', 'en', 'es')).toBe(
      'https://translate.google.com/?sl=es&tl=en&text=Hola&op=translate'
    );
  });
});
