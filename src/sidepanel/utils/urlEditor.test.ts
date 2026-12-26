import { describe, expect, it } from 'vitest';
import {
  getContrastingAccentFg,
  getUrlEditorOverlayPalette,
  hasDisallowedUrlScheme,
  inspectUrlForEditor,
  isBlankOrInternalNewTabUrl,
  isSafeFaviconDataUrl,
  rebuildUrlWithQueryParams,
  resolveUrlEditorSubmission,
  sanitizeOverlayAccentColor,
  sanitizeUrlEditorDraft,
  sanitizeUrlEditorInput
} from './urlEditor';

describe('urlEditor utilities', () => {
  it('strips CR/LF characters while preserving spaces and query syntax', () => {
    expect(sanitizeUrlEditorInput('https://example.com/path\n?a=1\r\n&b=2')).toBe(
      'https://example.com/path?a=1&b=2'
    );
  });

  it('inspects HTTPS, HTTP, local file, internal, and search inputs accurately', () => {
    const httpsInfo = inspectUrlForEditor('https://www.github.com/org/repo?tab=readme&page=2');
    expect(httpsInfo.isSecure).toBe(true);
    expect(httpsInfo.isInternal).toBe(false);
    expect(httpsInfo.host).toBe('github.com');
    expect(httpsInfo.canEditParams).toBe(true);
    expect(httpsInfo.params).toEqual([
      { id: 'qp-0', key: 'tab', value: 'readme' },
      { id: 'qp-1', key: 'page', value: '2' }
    ]);

    const internalInfo = inspectUrlForEditor('chrome://settings/appearance');
    expect(internalInfo.isInternal).toBe(true);
    expect(internalInfo.canEditParams).toBe(false);

    const searchInfo = inspectUrlForEditor('how to center a dialog in css?');
    expect(searchInfo.canEditParams).toBe(false);
    expect(searchInfo.params).toEqual([]);
  });

  it('rebuilds URLs with updated query params while preserving exact #hash and #:~:text= fragments', () => {
    const rawWithHighlight =
      'https://paulgraham.com/greatwork.html?utm_source=hn&view=full#:~:text=Curiosity%20is%20the%20best';
    const rebuilt = rebuildUrlWithQueryParams(rawWithHighlight, [
      { key: 'env', value: 'prod' },
      { key: 'page', value: '3' }
    ]);
    expect(rebuilt).toBe(
      'https://paulgraham.com/greatwork.html?env=prod&page=3#:~:text=Curiosity%20is%20the%20best'
    );

    // Removing all query params cleanly removes '?' while preserving hash
    expect(rebuildUrlWithQueryParams(rawWithHighlight, [])).toBe(
      'https://paulgraham.com/greatwork.html#:~:text=Curiosity%20is%20the%20best'
    );
  });

  it('validates and normalizes URLs vs search queries based on allowSearchQuery', () => {
    expect(resolveUrlEditorSubmission('github.com/facebook/react', false)).toEqual({
      ok: true,
      value: 'https://github.com/facebook/react',
      isSearchQuery: false
    });

    expect(resolveUrlEditorSubmission('not a valid url', false)).toEqual({
      ok: false,
      error: 'Enter a valid URL (e.g. https://example.com).'
    });

    expect(resolveUrlEditorSubmission('react testing library', true)).toEqual({
      ok: true,
      value: 'react testing library',
      isSearchQuery: true
    });

    expect(resolveUrlEditorSubmission('javascript:alert(1)', true)).toEqual({
      ok: false,
      error: 'Unsupported URL scheme.'
    });

    expect(resolveUrlEditorSubmission('   ', false)).toEqual({
      ok: false,
      error: 'Please enter a URL.'
    });
  });

  it('resolves overlay palettes and contrasting button text across dark, soft comfort, and light themes', () => {
    const nordicSoft = getUrlEditorOverlayPalette('nordic-dusk', 'dark', true, '#88c0d0');
    expect(nordicSoft.surfaceBg).toBe('rgba(46, 52, 64, 0.97)');
    expect(nordicSoft.accent).toBe('#88c0d0');
    expect(nordicSoft.accentFg).toBe('#18181b');

    const warmOatmeal = getUrlEditorOverlayPalette('warm-oatmeal', 'light', true, '#b85622');
    expect(warmOatmeal.surfaceBg).toBe('rgba(244, 238, 227, 0.98)');
    expect(warmOatmeal.accentFg).toBe('#ffffff');

    // Computed rgb(...) accents resolve accurate contrast foregrounds
    expect(getContrastingAccentFg('rgb(136, 192, 208)')).toBe('#18181b');
    expect(getContrastingAccentFg('rgb(2, 132, 199)')).toBe('#ffffff');

    // Malformed / CSS-injection accent strings fall back to theme default
    const sanitized = getUrlEditorOverlayPalette(
      'glacier-blue',
      'dark',
      false,
      '#fff; } * { display: none'
    );
    expect(sanitized.accent).toBe('#38bdf8');
    expect(sanitizeOverlayAccentColor('oklch(0.72 0.14 230)', '#0284c7')).toBe(
      'oklch(0.72 0.14 230)'
    );
  });

  it('adjusts selection offsets accurately when stripping CR/LF from multi-line pasted URLs', () => {
    const raw = 'https://example.com/\r\npath/\npage?x=1';
    // Caret placed right after 'page' (raw index 32 -> 3 CR/LF chars stripped before cursor -> index 29)
    const draft = sanitizeUrlEditorDraft(raw, 32, 32);
    expect(draft).toEqual({
      value: 'https://example.com/path/page?x=1',
      selectionStart: 29,
      selectionEnd: 29
    });
  });

  it('blocks control-character-obfuscated and view-source-wrapped javascript/vbscript schemes', () => {
    expect(hasDisallowedUrlScheme('java\tscript:alert(1)')).toBe(true);
    expect(hasDisallowedUrlScheme('vb\x00script:msgbox(1)')).toBe(true);
    expect(hasDisallowedUrlScheme('view-source:javascript:alert(1)')).toBe(true);
    expect(hasDisallowedUrlScheme('view-source:https://example.com')).toBe(false);

    expect(resolveUrlEditorSubmission('java\tscript:alert(1)', true)).toEqual({
      ok: false,
      error: 'Unsupported URL scheme.'
    });
    expect(resolveUrlEditorSubmission('view-source:javascript:alert(1)', false)).toEqual({
      ok: false,
      error: 'Unsupported URL scheme.'
    });
    expect(resolveUrlEditorSubmission('view-source:https://example.com', false)).toEqual({
      ok: true,
      value: 'view-source:https://example.com',
      isSearchQuery: false
    });
  });

  it('scopes blank/newtab detection strictly to internal URLs without hiding web URLs ending in /command.html or /newtab.html', () => {
    expect(isBlankOrInternalNewTabUrl('')).toBe(true);
    expect(isBlankOrInternalNewTabUrl('about:blank')).toBe(true);
    expect(isBlankOrInternalNewTabUrl('chrome://newtab/')).toBe(true);
    expect(isBlankOrInternalNewTabUrl('edge://newtab')).toBe(true);

    const ownId = chrome.runtime?.id || 'test-ext-id';
    expect(isBlankOrInternalNewTabUrl(`chrome-extension://${ownId}/command.html`)).toBe(true);
    expect(isBlankOrInternalNewTabUrl(`chrome-extension://${ownId}/newtab.html?focus=1`)).toBe(
      true
    );
    expect(isBlankOrInternalNewTabUrl(`chrome-extension://${ownId}/settings.html`)).toBe(false);

    // Real web or localhost URLs containing /command.html or /newtab.html must NEVER be treated as blank new tabs
    expect(
      isBlankOrInternalNewTabUrl('https://github.com/org/arctic-sidebar/blob/main/command.html')
    ).toBe(false);
    expect(isBlankOrInternalNewTabUrl('http://localhost:5173/docs/newtab.html')).toBe(false);

    expect(isSafeFaviconDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeFaviconDataUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeFaviconDataUrl('https://evil.example/track.png')).toBe(false);
  });
});
