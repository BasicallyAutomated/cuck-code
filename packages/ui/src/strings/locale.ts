/**
 * The language the kit formats numbers, dates and plurals in. The kit builds its `Intl` formatters when its modules
 * load, so the language has to be known by then: it is the document's own `lang` (the host sets `<html lang>` before
 * it loads the kit; the app does so in `src/app/boot-lang.ts`, imported first), else the browser's, else
 * English. A host that changes language reloads, as the app does.
 */
function detect(): string {
  const fromDocument = typeof document === 'undefined' ? '' : document.documentElement.lang;
  if (fromDocument !== '') return fromDocument;
  const fromNavigator = typeof navigator === 'undefined' ? '' : navigator.language;
  return fromNavigator === '' ? 'en' : fromNavigator;
}

export const LOCALE: string = detect();
