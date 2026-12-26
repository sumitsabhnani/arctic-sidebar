(function () {
  var VALID_PALETTES = {
    'nordic-dusk': 1,
    'everforest-mist': 1,
    'velvet-frappe': 1,
    'warm-oatmeal': 1,
    'crystal-aqua': 1,
    'aqua-lagoon': 1,
    'arctic-aurora': 1,
    'coral-breeze': 1,
    'glacier-blue': 1,
    'midnight-amethyst': 1,
    'forest-sage': 1,
    'warm-terracotta': 1,
    'pure-monochrome': 1,
    'slate-grey': 1
  };

  try {
    var root = document.documentElement;
    if (!root) return;

    var raw = window.localStorage && window.localStorage.getItem('arctic_theme_bootstrap');
    if (!raw) {
      if (root.style) {
        root.style.colorScheme = 'light';
      }
      return;
    }

    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      if (root.style) {
        root.style.colorScheme = 'light';
      }
      return;
    }

    var rawMode = parsed.theme;
    var mode =
      rawMode === 'light' ||
      rawMode === 'soft' ||
      rawMode === 'dark' ||
      rawMode === 'system'
        ? rawMode
        : 'light';

    var rawPalette = typeof parsed.colorTheme === 'string' ? parsed.colorTheme : '';
    var palette = Object.prototype.hasOwnProperty.call(VALID_PALETTES, rawPalette)
      ? rawPalette
      : 'pure-monochrome';

    var isComfort =
      palette === 'nordic-dusk' ||
      palette === 'everforest-mist' ||
      palette === 'velvet-frappe' ||
      palette === 'warm-oatmeal';

    var isDark = false;
    if (mode === 'dark') {
      isDark = true;
    } else if (mode === 'soft') {
      isDark = palette !== 'warm-oatmeal';
    } else if (mode === 'system' && typeof window.matchMedia === 'function') {
      try {
        var mq = window.matchMedia('(prefers-color-scheme: dark)');
        isDark = Boolean(mq && mq.matches);
      } catch (_mErr) {
        isDark = false;
      }
    }

    root.classList.toggle('dark', isDark);
    root.classList.toggle('light', !isDark);
    if (root.style) {
      root.style.colorScheme = isDark ? 'dark' : 'light';
    }
    root.setAttribute('data-theme-mode', mode);
    root.setAttribute('data-color-theme', palette);
    if (mode === 'soft' || isComfort) {
      root.setAttribute('data-soft-surface', 'true');
    } else {
      root.removeAttribute('data-soft-surface');
    }
  } catch (_e) {
    // Ignore bootstrap errors and fall back to static HTML attributes
  }
})();
