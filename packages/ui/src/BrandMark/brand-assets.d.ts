// Merges into the `virtual:brand-assets` declaration in src/vite-env.d.ts (ambient module declarations merge).
// Kept next to BrandMark, its only importer; it can move into vite-env.d.ts beside `iconUrl` / `logoUrl`.
declare module 'virtual:brand-assets' {
  /** URL of the logo SVG for dark surfaces (`assets.logoDarkSvg`, else `assets.logoSvg`, else generated). */
  export const logoDarkUrl: string;
}
