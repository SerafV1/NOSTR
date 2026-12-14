/**
 * The app in the reader's language.
 *
 * Every piece of text is written in English where it is used, wrapped in
 * t(): the English is the key, and each language is a table from it to the
 * translation. Anything not translated yet shows in English, so a missing
 * line is never a blank or a key name.
 *
 * Changing language restarts the app's tree (see App), so t() can be an
 * ordinary function — usable in components, helpers and notices alike —
 * rather than a hook.
 */

export type Lang = 'en' | 'de' | 'es' | 'fr' | 'pt' | 'ru' | 'uk' | 'zh';

export const LANGUAGES: { code: Lang; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'pt', name: 'Português' },
  { code: 'ru', name: 'Русский' },
  { code: 'uk', name: 'Українська' },
  { code: 'zh', name: '中文' }
];

/**
 * Each language is its own small file, fetched when it is chosen — seven of
 * them in the main bundle was a few hundred kilobytes everybody paid for to
 * read one.
 */
const LOADERS: Record<Exclude<Lang, 'en'>, () => Promise<{ default: Record<string, string> }>> = {
  de: () => import('./de'),
  es: () => import('./es'),
  fr: () => import('./fr'),
  pt: () => import('./pt'),
  ru: () => import('./ru'),
  uk: () => import('./uk'),
  zh: () => import('./zh')
};
const TABLES: Partial<Record<Lang, Record<string, string>>> = { en: {} };
const KNOWN = new Set<string>(LANGUAGES.map(l => l.code));

/** Fetch a language's table, once */
export async function loadLanguage(lang: Lang): Promise<void> {
  if (TABLES[lang]) return;
  try {
    TABLES[lang] = (await LOADERS[lang as Exclude<Lang, 'en'>]()).default;
  } catch {
    // Offline or missing: English, which is always there
    TABLES[lang] = {};
  }
}

const STORE = 'razr_language';

/** The browser's own language, where it is one of these */
function fromBrowser(): Lang {
  const wanted = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : [];
  for (const tag of wanted) {
    const code = (tag || '').toLowerCase().split('-')[0] as Lang;
    if (KNOWN.has(code)) return code;
  }
  return 'en';
}

let current: Lang = (() => {
  try {
    const stored = localStorage.getItem(STORE) as Lang | null;
    if (stored && KNOWN.has(stored)) return stored;
  } catch {
    // Unreadable storage: the browser's language, then
  }
  return fromBrowser();
})();

const listeners = new Set<(lang: Lang) => void>();

export const getLanguage = (): Lang => current;

export async function setLanguage(lang: Lang): Promise<void> {
  if (!KNOWN.has(lang) || lang === current) return;
  await loadLanguage(lang);
  current = lang;
  try {
    localStorage.setItem(STORE, lang);
  } catch {
    // Kept for this visit
  }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  for (const listener of listeners) listener(lang);
}

export function onLanguage(listener: (lang: Lang) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The text in the current language. `{name}` in it is filled from `vars`.
 */
export function t(english: string, vars?: Record<string, string | number>): string {
  const text = TABLES[current]?.[english] || english;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
}

/**
 * One form or the other by count: t() takes the English plural key, and a
 * language that has more forms writes them as "one|few|many" (Slavic
 * languages) — the right one is picked here.
 */
export function tn(one: string, many: string, count: number, vars?: Record<string, string | number>): string {
  const all = { count, ...(vars || {}) };
  if (current === 'ru' || current === 'uk') {
    const forms = t(many, all).split('|');
    if (forms.length === 3) {
      const n = Math.abs(count) % 100;
      const n1 = n % 10;
      const i = n > 10 && n < 20 ? 2 : n1 > 1 && n1 < 5 ? 1 : n1 === 1 ? 0 : 2;
      return forms[i];
    }
  }
  return count === 1 ? t(one, all) : t(many, all).split('|').pop() || t(many, all);
}

if (typeof document !== 'undefined') document.documentElement.lang = current;
