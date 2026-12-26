import { describe, it, expect, vi } from 'vitest';
import themeInitScriptSource from '../../../public/themeInit.js?raw';
import {
  COLOR_THEMES,
  THEME_BOOTSTRAP_STORAGE_KEY,
  applyThemeToDocument,
  isValidColorTheme,
  isValidThemeMode,
  persistThemeBootstrap,
  readThemeBootstrap,
  resolveEffectiveTheme
} from './theme';

function runPrePaintThemeInit(): void {
  new Function(themeInitScriptSource)();
}

describe('theme utilities', () => {
  describe('isValidColorTheme', () => {
    it('returns true for all registered ColorThemeIds', () => {
      for (const theme of COLOR_THEMES) {
        expect(isValidColorTheme(theme.id)).toBe(true);
      }
    });

    it('returns false for invalid or non-string values', () => {
      expect(isValidColorTheme('invalid-theme')).toBe(false);
      expect(isValidColorTheme('')).toBe(false);
      expect(isValidColorTheme(null)).toBe(false);
      expect(isValidColorTheme(undefined)).toBe(false);
      expect(isValidColorTheme(123)).toBe(false);
    });
  });

  describe('isValidThemeMode', () => {
    it('validates light, soft, dark, and system theme modes', () => {
      expect(isValidThemeMode('light')).toBe(true);
      expect(isValidThemeMode('soft')).toBe(true);
      expect(isValidThemeMode('dark')).toBe(true);
      expect(isValidThemeMode('system')).toBe(true);
      expect(isValidThemeMode('auto')).toBe(false);
      expect(isValidThemeMode(null)).toBe(false);
    });
  });

  describe('resolveEffectiveTheme', () => {
    it('returns explicit light, soft, or dark polarity accurately', () => {
      expect(resolveEffectiveTheme('light')).toBe('light');
      expect(resolveEffectiveTheme('dark')).toBe('dark');
      // Soft mode uses dusk polarity by default and warm paper polarity for Warm Oatmeal
      expect(resolveEffectiveTheme('soft', 'nordic-dusk')).toBe('dark');
      expect(resolveEffectiveTheme('soft', 'glacier-blue')).toBe('dark');
      expect(resolveEffectiveTheme('soft', 'warm-oatmeal')).toBe('light');
    });

    it('resolves system mode using window.matchMedia prefers-color-scheme', () => {
      const originalMatchMedia = window.matchMedia;
      try {
        window.matchMedia = vi.fn().mockReturnValue({ matches: true });
        expect(resolveEffectiveTheme('system')).toBe('dark');

        window.matchMedia = vi.fn().mockReturnValue({ matches: false });
        expect(resolveEffectiveTheme('system')).toBe('light');
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('falls back to light if matchMedia throws an error', () => {
      const originalMatchMedia = window.matchMedia;
      try {
        window.matchMedia = vi.fn(() => {
          throw new Error('matchMedia unavailable');
        });
        expect(resolveEffectiveTheme('system')).toBe('light');
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });
  });

  describe('theme bootstrap cache & pre-paint initialization', () => {
    it('returns safe defaults when bootstrap cache is empty or malformed', () => {
      expect(readThemeBootstrap()).toEqual({
        theme: 'light',
        colorTheme: 'pure-monochrome'
      });

      window.localStorage.setItem(THEME_BOOTSTRAP_STORAGE_KEY, '{invalid-json');
      expect(readThemeBootstrap()).toEqual({
        theme: 'light',
        colorTheme: 'pure-monochrome'
      });

      window.localStorage.setItem(
        THEME_BOOTSTRAP_STORAGE_KEY,
        JSON.stringify({ theme: 'bogus', colorTheme: 'not-a-palette' })
      );
      expect(readThemeBootstrap()).toEqual({
        theme: 'light',
        colorTheme: 'pure-monochrome'
      });
    });

    it('merges partial theme and palette updates into localStorage and applies classes to documentElement', () => {
      persistThemeBootstrap({ theme: 'dark' });
      expect(readThemeBootstrap()).toEqual({
        theme: 'dark',
        colorTheme: 'pure-monochrome'
      });

      persistThemeBootstrap({ colorTheme: 'midnight-amethyst' });
      expect(readThemeBootstrap()).toEqual({
        theme: 'dark',
        colorTheme: 'midnight-amethyst'
      });

      applyThemeToDocument('dark', 'midnight-amethyst');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.classList.contains('light')).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme-mode')).toBe('dark');
      expect(document.documentElement.getAttribute('data-color-theme')).toBe('midnight-amethyst');
      expect(document.documentElement.getAttribute('data-soft-surface')).toBeNull();

      // Soft mode on a classic palette enables soft surfaces and dusk polarity
      applyThemeToDocument('soft', 'glacier-blue');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme-mode')).toBe('soft');
      expect(document.documentElement.getAttribute('data-soft-surface')).toBe('true');

      // Warm Oatmeal in Soft mode uses warm paper light polarity with soft surfaces
      applyThemeToDocument('soft', 'warm-oatmeal');
      expect(document.documentElement.classList.contains('light')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('light');
      expect(document.documentElement.getAttribute('data-color-theme')).toBe('warm-oatmeal');
      expect(document.documentElement.getAttribute('data-soft-surface')).toBe('true');
    });

    it('resolves system mode correctly when applying theme to documentElement before paint', () => {
      const originalMatchMedia = window.matchMedia;
      try {
        window.matchMedia = vi.fn().mockReturnValue({ matches: true });
        document.documentElement.className = 'light';
        document.documentElement.setAttribute('data-color-theme', 'pure-monochrome');

        persistThemeBootstrap({ theme: 'system', colorTheme: 'glacier-blue' });
        const boot = readThemeBootstrap();
        applyThemeToDocument(boot.theme, boot.colorTheme);

        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(document.documentElement.classList.contains('light')).toBe(false);
        expect(document.documentElement.getAttribute('data-color-theme')).toBe('glacier-blue');
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('themeInit.js validates palettes/modes, sets colorScheme, and survives matchMedia throws before paint', () => {
      const originalMatchMedia = window.matchMedia;
      try {
        // 1. Rejects invalid palette & prototype property names back to pure-monochrome and invalid mode to light
        window.localStorage.setItem(
          THEME_BOOTSTRAP_STORAGE_KEY,
          JSON.stringify({ theme: 'invalid-mode', colorTheme: 'toString' })
        );
        document.documentElement.setAttribute('data-soft-surface', 'true');
        runPrePaintThemeInit();

        expect(document.documentElement.classList.contains('light')).toBe(true);
        expect(document.documentElement.classList.contains('dark')).toBe(false);
        expect(document.documentElement.style.colorScheme).toBe('light');
        expect(document.documentElement.getAttribute('data-theme-mode')).toBe('light');
        expect(document.documentElement.getAttribute('data-color-theme')).toBe('pure-monochrome');
        expect(document.documentElement.getAttribute('data-soft-surface')).toBeNull();

        // 2. Applies soft comfort palette accurately
        window.localStorage.setItem(
          THEME_BOOTSTRAP_STORAGE_KEY,
          JSON.stringify({ theme: 'soft', colorTheme: 'nordic-dusk' })
        );
        runPrePaintThemeInit();
        expect(document.documentElement.classList.contains('dark')).toBe(true);
        expect(document.documentElement.style.colorScheme).toBe('dark');
        expect(document.documentElement.getAttribute('data-theme-mode')).toBe('soft');
        expect(document.documentElement.getAttribute('data-color-theme')).toBe('nordic-dusk');
        expect(document.documentElement.getAttribute('data-soft-surface')).toBe('true');

        // 3. Isolates matchMedia throw in system mode so palette & attributes still apply
        window.matchMedia = vi.fn(() => {
          throw new Error('matchMedia blocked');
        });
        window.localStorage.setItem(
          THEME_BOOTSTRAP_STORAGE_KEY,
          JSON.stringify({ theme: 'system', colorTheme: 'velvet-frappe' })
        );
        runPrePaintThemeInit();
        expect(document.documentElement.classList.contains('light')).toBe(true);
        expect(document.documentElement.style.colorScheme).toBe('light');
        expect(document.documentElement.getAttribute('data-theme-mode')).toBe('system');
        expect(document.documentElement.getAttribute('data-color-theme')).toBe('velvet-frappe');
        expect(document.documentElement.getAttribute('data-soft-surface')).toBe('true');
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });
  });
});
