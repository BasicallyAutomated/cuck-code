import { describe, expect, it } from 'vitest';
import type { BrandConfig } from '../../brand/types.ts';
import { brand as rebrand } from '../../tests/fixtures/brands/rebrand.ts';
import { brand } from '../../tests/fixtures/brands/reference.ts';
import {
  assertSafeSvg,
  generatedIconSvg,
  generatedLogoSvg,
  iconSvg,
  logoSvg,
  PUBLIC_ICONS,
  webManifest,
} from './assets.ts';
import { mustParseColor, toHex } from './color.ts';
import { xmlErrors } from './test-dom.ts';

const hex = (color: string): string => toHex(mustParseColor(color));

const noOverrides = (): string => {
  throw new Error('no override files should be read');
};

describe('generated brand art', () => {
  it.each([
    ['icon', 'light', generatedIconSvg],
    ['light logo', 'light', (b: BrandConfig) => generatedLogoSvg(b, 'light')],
    ['dark logo', 'dark', (b: BrandConfig) => generatedLogoSvg(b, 'dark')],
  ] as const)('the generated %s is a well-formed, text-free SVG in the brand colors', async (_, scheme, generate) => {
    const svg = generate(brand);
    expect(await xmlErrors(svg)).toEqual({ root: 'svg', errors: 0 });
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    // Rasterizers must not need fonts, and nothing brand-identifying beyond color is baked in.
    expect(svg).not.toMatch(/<text|<tspan|font-family|<title/);
    expect(svg).not.toContain(brand.app.name);
    expect(svg).toContain(`fill="${hex(brand.color.accent[scheme])}"`);
    expect(svg).toContain(`fill="${hex(brand.color.accentFg[scheme])}"`);
  });

  it("draws the dark logo in the dark scheme's accent pair, not the light one", () => {
    const dark = generatedLogoSvg(rebrand, 'dark');
    expect(hex(rebrand.color.accent.dark)).not.toBe(hex(rebrand.color.accent.light));
    expect(dark).not.toContain(hex(rebrand.color.accent.light));
    expect(dark).not.toBe(generatedLogoSvg(rebrand, 'light'));
  });

  it('is deterministic and follows the brand colors', () => {
    expect(generatedIconSvg(brand)).toBe(generatedIconSvg(brand));
    expect(generatedIconSvg(rebrand)).not.toBe(generatedIconSvg(brand));
    expect(generatedIconSvg(rebrand)).toContain(hex(rebrand.color.accent.light));
  });

  it('uses the generated art unless the brand overrides it', () => {
    expect(iconSvg(brand, noOverrides)).toBe(generatedIconSvg(brand));
    expect(logoSvg(brand, noOverrides, 'light')).toBe(generatedLogoSvg(brand, 'light'));
    expect(logoSvg(brand, noOverrides, 'dark')).toBe(generatedLogoSvg(brand, 'dark'));
    const custom = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
    const overridden = { ...brand, assets: { iconSvg: 'art/icon.svg', logoSvg: 'art/logo.svg' } };
    const reads: string[] = [];
    const read = (file: string): string => {
      reads.push(file);
      return custom;
    };
    expect(iconSvg(overridden, read)).toBe(custom);
    expect(logoSvg(overridden, read, 'light')).toBe(custom);
    expect(reads).toEqual(['art/icon.svg', 'art/logo.svg']);
  });

  it('shows a single overridden logo in both schemes, and a dark override only in dark', () => {
    const files: Readonly<Record<string, string>> = {
      'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect width="2" height="1" fill="#123456"/></svg>',
      'logo-dark.svg': '<svg xmlns="http://www.w3.org/2000/svg"><rect width="2" height="1" fill="#fedcba"/></svg>',
    };
    const read = (file: string): string => files[file] ?? '';
    const single = { ...brand, assets: { logoSvg: 'logo.svg' } };
    expect(logoSvg(single, read, 'dark')).toBe(files['logo.svg']);
    const both = { ...brand, assets: { logoSvg: 'logo.svg', logoDarkSvg: 'logo-dark.svg' } };
    expect(logoSvg(both, read, 'light')).toBe(files['logo.svg']);
    expect(logoSvg(both, read, 'dark')).toBe(files['logo-dark.svg']);
    // A dark-only override keeps the generated light logo.
    const darkOnly = { ...brand, assets: { logoDarkSvg: 'logo-dark.svg' } };
    expect(logoSvg(darkOnly, read, 'light')).toBe(generatedLogoSvg(brand, 'light'));
    expect(() =>
      logoSvg({ ...brand, assets: { logoDarkSvg: 'bad.svg' } }, () => '<svg onload="x()"/>', 'dark'),
    ).toThrow(/assets\.logoDarkSvg \(bad\.svg\) contains an event-handler attribute/);
  });

  it.each([
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"></svg>',
    '<svg><foreignObject><div/></foreignObject></svg>',
    '<svg><a href="javascript:alert(1)"/></svg>',
    '<html></html>',
    // Namespace prefixes: these are script/foreignObject elements to an XML parser.
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><x:foreignObject xmlns:x="http://www.w3.org/2000/svg"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml"><h:img src="x"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/x&#104;tml"><h:img src="x"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><g xmlns="http://www.w3.org/1999/xhtml"><img src="x"/></g></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><h:iframe xmlns:h="urn:x"/></svg>',
    '<svg xmlns:a="urn:one"><g xmlns:a="http://www.w3.org/1999/xhtml"/></svg>',
    // Entity-encoded and whitespace-split URL schemes.
    '<svg><a href="&#106;avascript:alert(1)"/></svg>',
    '<svg><a href="&#x6A;avascript&colon;alert(1)"/></svg>',
    '<svg><a href="java&#x09;script:alert(1)"/></svg>',
    '<svg><a href=" JAVASCRIPT:alert(1)"/></svg>',
    '<svg><set attributeName="href" to="&#x6A;avascript:alert(1)"/></svg>',
    '<svg><image href="data:image/svg+xml;base64,PHN2Zz4="/></svg>',
    '<svg><a href="data:text/html,hi"/></svg>',
    // DTD entities expand into markup the tag scan cannot see.
    '<!DOCTYPE svg [<!ENTITY x "&#60;script&#62;alert(1)&#60;/script&#62;">]><svg>&x;</svg>',
    // Handlers in any namespace or case, and elements outside the SVG allowlist.
    '<svg><g x:onclick="alert(1)" xmlns:x="http://www.w3.org/2000/svg"/></svg>',
    '<svg><rect ONLOAD="alert(1)"/></svg>',
    '<svg><iframe/></svg>',
    '<svg><video/></svg>',
  ])('rejects an unsafe or non-SVG override: %s', (svg) => {
    expect(() => assertSafeSvg(svg, 'assets.iconSvg')).toThrow(/assets\.iconSvg/);
  });

  it.each([
    ['the generated art', generatedIconSvg(brand)],
    [
      'an editor export with metadata, comments, CDATA styles and an embedded raster',
      `<?xml version="1.0" encoding="UTF-8"?>
<!-- Created with an editor -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
     xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"
     xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 10 10">
  <metadata><rdf:RDF><dc:format>image/svg+xml</dc:format></rdf:RDF></metadata>
  <inkscape:grid type="xygrid"/>
  <style><![CDATA[ .a { fill: #123456; } ]]></style>
  <defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
  <g opacity="0.5"><path class="a" d="M0 0H10V10Z"/><rect width="1" height="1" fill="url(#g)"/></g>
  <image width="1" height="1" xlink:href="data:image/png;base64,iVBORw0KGgo="/>
  <animate attributeName="opacity" values="0;1" dur="1s"/>
</svg>`,
    ],
  ])('accepts %s', (_, svg) => {
    expect(assertSafeSvg(svg, 'assets.iconSvg')).toBe(svg);
  });
});

describe('webManifest', () => {
  it('describes the app with brand identity and colors', () => {
    const manifest = JSON.parse(
      webManifest(brand, [{ src: '/assets/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }], '/'),
    ) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      name: brand.app.name,
      short_name: brand.app.name,
      description: brand.app.description.short,
      lang: brand.app.locale,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: hex(brand.color.bg.light),
      background_color: hex(brand.color.bg.light),
      icons: [{ src: '/assets/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    });
  });

  it('declares the PNG naming contract shared with brand-sync', () => {
    expect(PUBLIC_ICONS.map((icon) => icon.file)).toEqual([
      'icon-32.png',
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-512.png',
    ]);
    expect(PUBLIC_ICONS.filter((icon) => icon.manifest).map((icon) => icon.size)).toEqual([192, 512]);
  });
});
