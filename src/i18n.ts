import type { Localized } from '@kiosko/sdk';

/** A text in the plugin's five languages: English, Spanish, German, Simplified and Traditional Chinese. */
export const L = (en: string, es: string, de: string, hans: string, hant: string): Localized => ({ en, es, de, 'zh-Hans': hans, 'zh-Hant': hant });

export const LANGUAGES = ['en', 'es', 'de', 'zh-Hant', 'zh-Hans'];

/** The plugin's languages, each with the locale its numbers are written in. */
export const LOCALES: Record<string, string> = { en: 'en', es: 'es', de: 'de', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' };

const formats = new Map<string, Intl.NumberFormat>();
/** Numbers in a locale's way, with up to `digits` decimals: made once per locale and digits (painting asks often). */
export function nf(locale: string, digits = 0): Intl.NumberFormat {
  const tag = LOCALES[langOf(locale)] ?? 'en';
  const key = `${tag}|${digits}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.NumberFormat(tag, { maximumFractionDigits: digits, minimumFractionDigits: 0 })));
  return f;
}

/** `{name}` in a text replaced by `vars.name`. */
export const fill = (text: string, vars: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

/** One text per language, made by `f` from the language and its locale (for alerts, which are painted in the screen's language). */
export const each = (f: (lang: string, locale: string) => string): Localized => Object.fromEntries(Object.entries(LOCALES).map(([lang, locale]) => [lang, f(lang, locale)])) as Localized;

/** The language of the plugin's that fits a locale (`es-ES` → `es`, `zh-TW` → `zh-Hant`). */
export function langOf(locale: string): string {
  const l = locale.toLowerCase();
  if (l.startsWith('zh')) return /hant|tw|hk|mo/.test(l) ? 'zh-Hant' : 'zh-Hans';
  const base = l.split('-')[0]!;
  return base in LOCALES ? base : 'en';
}

/** A text of `L(…)` in one language. */
export const pick = (text: Localized, lang: string): string => (typeof text === 'string' ? text : ((text as Record<string, string>)[lang] ?? (text as Record<string, string>).en ?? ''));
