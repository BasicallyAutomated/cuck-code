/**
 * Name rules and case conversions shared by the generators. One id spelled one way per place:
 *   feature id `tasks-demo` → folder/URL/route id `tasks-demo`, identifiers `tasksDemo` / `TasksDemo` / `TASKS_DEMO`,
 *   copy module `tasksDemo` (keys `tasksDemo.*`), title `Tasks demo` (or --title);
 *   component `DemoThing` → folder `packages/ui/src/[<dir>/]DemoThing/`, CSS class `demo-thing`, specimen copy
 *   `gallery.<section block>.demoThing.*`.
 */

/** kebab-case: lowercase words of letters and digits joined by single hyphens, starting with a letter. */
export const KEBAB_CASE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** PascalCase: starts upper-case, letters and digits only, at least two characters. */
export const PASCAL_CASE = /^[A-Z][a-zA-Z0-9]+$/;
/** An endpoint id: camelCase letters only (the `?mock=` grammar addresses ids with `[A-Za-z]+`). */
export const ENDPOINT_NAME = /^[a-z][a-zA-Z]*$/;

export class GenError extends Error {
  override readonly name = 'GenError';
}

export function camelCase(kebab: string): string {
  return kebab.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

export function pascalCase(kebab: string): string {
  const camel = camelCase(kebab);
  return camel.charAt(0).toUpperCase() + camel.slice(1);
}

export function constantCase(kebab: string): string {
  return kebab.replaceAll('-', '_').toUpperCase();
}

/** `tasks-demo` → `Tasks demo` (sentence case, the copy catalog's style). */
export function sentenceCase(kebab: string): string {
  const words = kebab.split('-').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `DemoThing` → `demo-thing`. */
export function kebabFromPascal(pascal: string): string {
  return pascal
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/** `DemoThing` → `demoThing`. */
export function camelFromPascal(pascal: string): string {
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/** An object key as TypeScript source: bare when it is an identifier, quoted otherwise. */
export function objectKey(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`;
}

export interface FeatureNames {
  /** The kebab-case id: folder, route id, URL segment. */
  readonly id: string;
  readonly camel: string;
  readonly pascal: string;
  readonly constant: string;
  /** The tab and page title (`shell.routes.<id>`). */
  readonly title: string;
  /** `id` as an object key in TypeScript source. */
  readonly key: string;
}

export function featureNames(id: string, title?: string): FeatureNames {
  if (!KEBAB_CASE.test(id)) throw new GenError(`feature id must be kebab-case (like tasks-demo), got '${id}'`);
  return {
    id,
    camel: camelCase(id),
    pascal: pascalCase(id),
    constant: constantCase(id),
    title: title ?? sentenceCase(id),
    key: objectKey(id),
  };
}

export interface ComponentNames {
  readonly name: string;
  readonly kebab: string;
  readonly camel: string;
}

export function componentNames(name: string): ComponentNames {
  if (!PASCAL_CASE.test(name)) throw new GenError(`component name must be PascalCase (like DemoThing), got '${name}'`);
  return { name, kebab: kebabFromPascal(name), camel: camelFromPascal(name) };
}
