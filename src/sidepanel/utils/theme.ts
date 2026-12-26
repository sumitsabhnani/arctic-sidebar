export type ColorThemeId =
  | 'nordic-dusk'
  | 'everforest-mist'
  | 'velvet-frappe'
  | 'warm-oatmeal'
  | 'crystal-aqua'
  | 'aqua-lagoon'
  | 'arctic-aurora'
  | 'coral-breeze'
  | 'glacier-blue'
  | 'midnight-amethyst'
  | 'forest-sage'
  | 'warm-terracotta'
  | 'pure-monochrome'
  | 'slate-grey';

export type ThemeMode = 'dark' | 'soft' | 'light' | 'system';

export const THEME_BOOTSTRAP_STORAGE_KEY = 'arctic_theme_bootstrap';
export const DEFAULT_THEME_MODE: ThemeMode = 'light';
export const DEFAULT_COLOR_THEME: ColorThemeId = 'pure-monochrome';

export interface ThemeBootstrapSnapshot {
  theme: ThemeMode;
  colorTheme: ColorThemeId;
}

export interface ThemeOption {
  id: ColorThemeId;
  name: string;
  tag: string;
  description: string;
  swatchGradient: string;
  accentColor: string;
  indicatorColor: string;
  category?: 'comfort' | 'classic';
}

export const COLOR_THEMES: ThemeOption[] = [
  {
    id: 'nordic-dusk',
    name: 'Nordic Dusk',
    tag: 'Polar Slate & Frost',
    description: 'Low-glare dusty polar slate with soft snow text and icy Nordic frost accents.',
    swatchGradient: 'linear-gradient(135deg, #2e3440 0%, #4c566a 52%, #88c0d0 100%)',
    accentColor: '#88c0d0',
    indicatorColor: '#8fbcbb',
    category: 'comfort'
  },
  {
    id: 'everforest-mist',
    name: 'Everforest Mist',
    tag: 'Soft Sage & Wheat',
    description: 'Mineral eucalyptus-slate mid-tone with botanical sage and warm wheat highlights.',
    swatchGradient: 'linear-gradient(135deg, #2d353b 0%, #475258 52%, #a7c080 100%)',
    accentColor: '#83c092',
    indicatorColor: '#dbbc7f',
    category: 'comfort'
  },
  {
    id: 'velvet-frappe',
    name: 'Velvet Frappé',
    tag: 'Smoky Indigo & Lavender',
    description: 'Gentle dusky periwinkle-grey palette with muted lavender and soft rose accents.',
    swatchGradient: 'linear-gradient(135deg, #292c3c 0%, #414559 52%, #babbf1 100%)',
    accentColor: '#99b4f7',
    indicatorColor: '#f4b8e4',
    category: 'comfort'
  },
  {
    id: 'warm-oatmeal',
    name: 'Warm Oatmeal',
    tag: 'Sandstone Paper',
    description: 'Tactile warm parchment and linen tones with zero white glare and warm clay accents.',
    swatchGradient: 'linear-gradient(135deg, #ede6da 0%, #d8ccb8 52%, #c25e28 100%)',
    accentColor: '#c25e28',
    indicatorColor: '#d97706',
    category: 'comfort'
  },
  {
    id: 'crystal-aqua',
    name: 'Crystal Aqua',
    tag: 'Crisp White & Aqua',
    description: 'Clean white base with a soft crystal aqua mist and refreshing teal-aqua accents.',
    swatchGradient: 'linear-gradient(135deg, #ffffff 0%, #5eead4 55%, #0d9488 100%)',
    accentColor: '#0d9488',
    indicatorColor: '#14b8a6',
    category: 'classic'
  },
  {
    id: 'aqua-lagoon',
    name: 'Aqua Lagoon',
    tag: 'Fresh Turquoise',
    description: 'Luminous tropical aqua, turquoise & sky-cyan multi-tone gradient.',
    swatchGradient: 'linear-gradient(135deg, #042f2e 0%, #06b6d4 50%, #5eead4 100%)',
    accentColor: '#0891b2',
    indicatorColor: '#2dd4bf',
    category: 'classic'
  },
  {
    id: 'arctic-aurora',
    name: 'Arctic Aurora',
    tag: 'Mint, Sky & Lavender',
    description: 'Multi-hue pastel aurora blending fresh aqua-mint, sky blue, and soft periwinkle.',
    swatchGradient: 'linear-gradient(135deg, #2dd4bf 0%, #38bdf8 50%, #818cf8 100%)',
    accentColor: '#0284c7',
    indicatorColor: '#14b8a6',
    category: 'classic'
  },
  {
    id: 'coral-breeze',
    name: 'Coral Breeze',
    tag: 'Rose & Warm Peach',
    description: 'Uplifting warm white, soft rose blossom, and sunlit apricot-peach gradient.',
    swatchGradient: 'linear-gradient(135deg, #fb7185 0%, #f43f5e 50%, #fdba74 100%)',
    accentColor: '#e11d48',
    indicatorColor: '#f97316',
    category: 'classic'
  },
  {
    id: 'glacier-blue',
    name: 'Glacier Blue',
    tag: 'Arctic Default',
    description: 'Deep ice-blue & navy translucent gradient with cool cyan highlights.',
    swatchGradient: 'linear-gradient(135deg, #0e1726 0%, #0891b2 50%, #06b6d4 100%)',
    accentColor: '#06b6d4',
    indicatorColor: '#38bdf8',
    category: 'classic'
  },
  {
    id: 'midnight-amethyst',
    name: 'Midnight Amethyst',
    tag: 'Moody & Creative',
    description: 'Deep dark indigo & violet gradient with purple-magenta active indicators.',
    swatchGradient: 'linear-gradient(135deg, #160c24 0%, #9333ea 50%, #c084fc 100%)',
    accentColor: '#c084fc',
    indicatorColor: '#e879f9',
    category: 'classic'
  },
  {
    id: 'forest-sage',
    name: 'Forest Sage',
    tag: 'Earthy & Grounding',
    description: 'Earthy dark green & olive palette with warm sage & golden-amber dots.',
    swatchGradient: 'linear-gradient(135deg, #0d1a14 0%, #059669 50%, #f59e0b 100%)',
    accentColor: '#34d399',
    indicatorColor: '#f59e0b',
    category: 'classic'
  },
  {
    id: 'warm-terracotta',
    name: 'Warm Terracotta',
    tag: 'Autumnal Warmth',
    description: 'Rust, cinnamon & clay gradient paired with warm cream elements.',
    swatchGradient: 'linear-gradient(135deg, #20110a 0%, #ea580c 50%, #fed7aa 100%)',
    accentColor: '#fb923c',
    indicatorColor: '#fed7aa',
    category: 'classic'
  },
  {
    id: 'pure-monochrome',
    name: 'Pure Monochrome',
    tag: 'Normal White',
    description: 'Normal clean white in light mode, deep dark charcoal in dark mode. No colors.',
    swatchGradient: 'linear-gradient(135deg, #18181b 0%, #71717a 50%, #f4f4f5 100%)',
    accentColor: '#71717a',
    indicatorColor: '#e4e4e7',
    category: 'classic'
  },
  {
    id: 'slate-grey',
    name: 'Slate Grey',
    tag: 'Neutral Grey',
    description: 'Balanced neutral grey and steel tones for a calm, non-colored aesthetic.',
    swatchGradient: 'linear-gradient(135deg, #27272a 0%, #52525b 50%, #a1a1aa 100%)',
    accentColor: '#a1a1aa',
    indicatorColor: '#d4d4d8',
    category: 'classic'
  }
];

const COLOR_THEME_ID_SET: ReadonlySet<string> = new Set(COLOR_THEMES.map((t) => t.id));
const PAPER_SOFT_COLOR_THEMES: ReadonlySet<string> = new Set(['warm-oatmeal']);
const COMFORT_COLOR_THEME_SET: ReadonlySet<string> = new Set(
  COLOR_THEMES.filter((t) => t.category === 'comfort').map((t) => t.id)
);

export function isValidColorTheme(val: unknown): val is ColorThemeId {
  return typeof val === 'string' && COLOR_THEME_ID_SET.has(val);
}

export function isComfortColorTheme(val: unknown): boolean {
  return typeof val === 'string' && COMFORT_COLOR_THEME_SET.has(val);
}

export function isValidThemeMode(val: unknown): val is ThemeMode {
  return val === 'light' || val === 'soft' || val === 'dark' || val === 'system';
}

export function resolveEffectiveTheme(
  theme: ThemeMode,
  colorTheme?: ColorThemeId
): 'dark' | 'light' {
  if (theme === 'soft') {
    return colorTheme && PAPER_SOFT_COLOR_THEMES.has(colorTheme) ? 'light' : 'dark';
  }
  if (theme === 'system') {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      } catch {
        return 'light';
      }
    }
    return 'light';
  }
  return theme === 'dark' ? 'dark' : 'light';
}

/**
 * Reads the last-known theme snapshot synchronously from `localStorage` so
 * `sidepanel.html` and `command.html` initialize React state without flashing light mode.
 */
export function readThemeBootstrap(): ThemeBootstrapSnapshot {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(THEME_BOOTSTRAP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { theme?: unknown; colorTheme?: unknown };
        return {
          theme: isValidThemeMode(parsed?.theme) ? parsed.theme : DEFAULT_THEME_MODE,
          colorTheme: isValidColorTheme(parsed?.colorTheme)
            ? parsed.colorTheme
            : DEFAULT_COLOR_THEME
        };
      }
    } catch {
      // ignore localStorage access or JSON parse errors
    }
  }
  return {
    theme: DEFAULT_THEME_MODE,
    colorTheme: DEFAULT_COLOR_THEME
  };
}

/**
 * Persists a lightweight synchronous snapshot to `localStorage` so external pre-paint
 * bootstrap (`themeInit.js`) and initial `useState` avoid any flash of wrong theme.
 */
export function persistThemeBootstrap(patch: {
  theme?: ThemeMode;
  colorTheme?: ColorThemeId;
}): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const current = readThemeBootstrap();
    const next: ThemeBootstrapSnapshot = {
      theme: patch.theme && isValidThemeMode(patch.theme) ? patch.theme : current.theme,
      colorTheme:
        patch.colorTheme && isValidColorTheme(patch.colorTheme)
          ? patch.colorTheme
          : current.colorTheme
    };
    window.localStorage.setItem(THEME_BOOTSTRAP_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota or restricted storage errors
  }
}

export function applyThemeToDocument(
  theme: ThemeMode,
  colorTheme: ColorThemeId,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined
): 'dark' | 'light' {
  const effective = resolveEffectiveTheme(theme, colorTheme);
  const root = doc?.documentElement;
  if (root) {
    if (effective === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
    if (root.style) {
      root.style.colorScheme = effective;
    }
    root.setAttribute('data-theme-mode', theme);
    root.setAttribute('data-color-theme', colorTheme);
    if (theme === 'soft' || isComfortColorTheme(colorTheme)) {
      root.setAttribute('data-soft-surface', 'true');
    } else {
      root.removeAttribute('data-soft-surface');
    }
  }
  return effective;
}

export function resetThemeBootstrapForTests(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(THEME_BOOTSTRAP_STORAGE_KEY);
  } catch {
    // ignore
  }
}
