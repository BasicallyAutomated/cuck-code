/** The two modules scripts/portability/check.ts provides to the bare host. */
declare module 'portability:package' {
  const exports: Readonly<Record<string, unknown>>;
  export = exports;
}
declare module 'portability:mount' {
  /** The package's own mount (renders into the host's root), or null when it names none. */
  const mount: ((root: HTMLElement) => void) | null;
  export default mount;
}
