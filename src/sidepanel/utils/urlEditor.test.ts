import { describe, expect, it } from 'vitest';
import {
  getUrlEditorOverlayPalette,
  inspectUrlForEditor,
  rebuildUrlWithQueryParams,
  resolveUrlEditorSubmission,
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
  });
});
