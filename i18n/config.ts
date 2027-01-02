export const locales = ["en", "uk"] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "en";

/** Cookie that stores the visitor's chosen language. */
export const LOCALE_COOKIE = "locale";

/** Each language's own name for itself, as shown in the switcher. */
export const localeNames: Record<Locale, string> = {
  en: "English",
  uk: "Українська",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}
