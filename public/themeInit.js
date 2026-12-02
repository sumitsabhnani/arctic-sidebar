(function () {
  try {
    var raw = window.localStorage && window.localStorage.getItem('arctic_theme_bootstrap');
    if (!raw) return;
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;

    var mode = parsed.theme;
    var palette = typeof parsed.colorTheme === 'string' ? parsed.colorTheme : '';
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
      isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    }

    var root = document.documentElement;
    if (root) {
      root.classList.toggle('dark', isDark);
      root.classList.toggle('light', !isDark);
      if (
        mode === 'light' ||
        mode === 'soft' ||
        mode === 'dark' ||
        mode === 'system'
      ) {
        root.setAttribute('data-theme-mode', mode);
      }
      if (palette) {
        root.setAttribute('data-color-theme', palette);
      }
      if (mode === 'soft' || isComfort) {
        root.setAttribute('data-soft-surface', 'true');
      } else {
        root.removeAttribute('data-soft-surface');
      }
    }
  } catch (_e) {
    // Ignore bootstrap errors and fall back to static HTML attributes
  }
})();
