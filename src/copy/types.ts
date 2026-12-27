/** Copy catalog typing: dot-path keys and `{param}` extraction from the literal message templates. */

export interface CatalogModule {
  readonly [key: string]: string | CatalogModule;
}

/** A string that came from the copy catalog. UI text props accept only this (literals fail typecheck). One type with the kit's. */
export type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';

type Join<P extends string, K extends string> = P extends '' ? K : `${P}.${K}`;

/** All dot-paths to string leaves of a catalog object. */
export type LeafPaths<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? Join<P, K> : LeafPaths<T[K], Join<P, K>>;
}[keyof T & string];

/** The template string at a dot-path. */
export type ValueAt<T, K extends string> = K extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? ValueAt<T[Head], Rest>
    : never
  : K extends keyof T
    ? T[K]
    : never;

/** `{name}` placeholders in a template literal type. */
export type ParamNames<S> = S extends `${string}{${infer P}}${infer Rest}` ? P | ParamNames<Rest> : never;

/**
 * A translated catalog (or module) for a language other than English: the same keys as `T` (the English module),
 * each optional, every text a plain `string`. `satisfies Translation<typeof en.x>` makes a misspelled or retired
 * key a type error; `pnpm check:locales` checks the rest (missing keys of a complete language, `{parameters}`).
 */
export type Translation<T> = {
  readonly [K in keyof T]?: T[K] extends string ? string : Translation<T[K]>;
};
