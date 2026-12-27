import { describe, expect, it } from 'vitest';
import type { BrandConfig } from '../brand/types.ts';
import { email } from '../src/copy/en/email.ts';
import { buildEmails, MANIFEST_FILE } from './build-email.ts';
import { EMAIL_BLOCKS } from './lib/email/blocks.ts';
import { renderMustache } from './lib/email/check.ts';
import type { EmailCopy } from './lib/email/render.ts';
import { EMAIL_TEMPLATES, type EmailTemplate } from './lib/email/templates.ts';
import { emailPalette, emailTheme, toPx } from './lib/email/theme.ts';
import { readBrand } from './lib/load-brand.ts';

const { brand } = await readBrand();
const copy: EmailCopy = email;

interface ManifestEntry {
  readonly id: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly variables: readonly { readonly name: string; readonly kind: string }[];
}

function manifestOf(files: ReadonlyMap<string, string>): { readonly templates: readonly ManifestEntry[] } {
  return JSON.parse(files.get(MANIFEST_FILE) ?? '{}') as { readonly templates: readonly ManifestEntry[] };
}

const verify = EMAIL_TEMPLATES.find((template) => template.id === 'verify-email') as EmailTemplate;

describe('build:email', () => {
  const build = buildEmails({ brand });

  it('builds every email from the brand without a problem', () => {
    expect(build.problems).toEqual([]);
    for (const template of EMAIL_TEMPLATES) {
      for (const file of [`${template.id}.html`, `${template.id}.txt`, `preview/${template.id}.html`]) {
        expect(build.files.has(file), file).toBe(true);
      }
    }
  });

  it('publishes each email’s subject, files and variables in the manifest', () => {
    const manifest = manifestOf(build.files);
    expect(manifest.templates.map((entry) => entry.id)).toEqual(EMAIL_TEMPLATES.map((template) => template.id));
    const entry = manifest.templates.find((template) => template.id === 'verify-email');
    expect(entry?.subject).toBe(`{{code}} is your ${brand.app.name} code`);
    expect(entry?.variables.map((variable) => variable.name)).toEqual(['name', 'code', 'expiresInMinutes']);
  });

  it('inlines the brand’s colours and type, and swaps every role for dark mode', () => {
    const html = build.files.get('verify-email.html') ?? '';
    const palette = emailPalette(brand);
    const theme = emailTheme(brand);
    expect(html).toContain(`background-color:${palette.light.bg}`);
    expect(html).toContain(`color:${palette.light.fg}`);
    expect(html).toContain(`font-size:${theme.text.body.size}`);
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain(`.e-b-surface{background-color:${palette.dark.surface} !important}`);
    expect(html).toContain(`.e-c-accent{color:${palette.dark.accent} !important}`);
    expect(html).toContain(`<html lang="${brand.app.locale}"`);
  });

  it('keeps backend variables as Mustache tags and escapes the examples when filled', () => {
    const html = build.files.get('verify-email.html') ?? '';
    expect(html).toContain('{{code}}');
    expect(html).not.toMatch(/\{\{\{|\{\{&/);
    const filled = renderMustache(html, { name: '<b>Sam</b>', code: '1', expiresInMinutes: '5' }, true);
    expect(filled).toContain('&lt;b&gt;Sam&lt;/b&gt;');
    expect(filled).not.toContain('<b>Sam</b>');
  });

  it('renders list sections once per item', () => {
    const text = build.files.get('preview/digest.txt') ?? '';
    expect(text).toContain('- Alex Rivera in Launch plan');
    expect(text).toContain('- Priya Shah in Design team');
    expect(text).not.toContain('{{');
  });

  it('writes plain text without markup', () => {
    for (const template of EMAIL_TEMPLATES) {
      expect(build.files.get(`${template.id}.txt`)).not.toMatch(/<[a-z]/i);
    }
  });

  it('refuses a placeholder that is not a variable of the email', () => {
    const broken = { ...copy, verifyEmail: { ...copy['verifyEmail'], intro: 'Hi {nickname}' } };
    const { problems } = buildEmails({ brand, copy: broken, templates: [verify] });
    expect(problems.join('\n')).toContain('verify-email: intro uses {nickname}');
  });

  it('refuses a declared variable the email never shows', () => {
    const extra: EmailTemplate = {
      ...verify,
      variables: [...verify.variables, { name: 'unused', kind: 'text', description: 'x', example: 'x' }],
    };
    expect(buildEmails({ brand, templates: [extra] }).problems).toContain(
      "verify-email: variable 'unused' is never shown",
    );
  });

  it('refuses a button on a text variable', () => {
    const wrong: EmailTemplate = {
      ...verify,
      blocks: [
        ...verify.blocks,
        { kind: 'button', copy: 'heading', variable: 'code', fallback: 'common.linkFallback' },
      ],
    };
    expect(buildEmails({ brand, templates: [wrong] }).problems.join('\n')).toContain("'code' is a text variable");
  });

  it('fails a brand whose button text does not contrast with the button', () => {
    const flat = {
      ...brand,
      color: { ...brand.color, accentFg: brand.color.accent },
    } as BrandConfig;
    const { problems } = buildEmails({ brand: flat, templates: [verify] });
    expect(problems.join('\n')).toMatch(/contrast light: accentFg on accent is 1\.00:1/);
  });

  it('uses a hosted logo only when it is https, with the app name as its alt', () => {
    const logo = buildEmails({ brand, templates: [verify], logoUrl: 'https://cdn.example.com/logo.png' });
    expect(logo.problems).toEqual([]);
    expect(logo.files.get('verify-email.html')).toContain(
      `<img src="https://cdn.example.com/logo.png" alt="${brand.app.name}"`,
    );
    expect(buildEmails({ brand, templates: [verify], logoUrl: 'http://cdn.example.com/logo.png' }).problems).toContain(
      '--logo-url must be an https URL, got http://cdn.example.com/logo.png',
    );
  });

  it('has a renderer for every block kind the templates use', () => {
    for (const template of EMAIL_TEMPLATES) {
      for (const block of template.blocks) expect(EMAIL_BLOCKS).toHaveProperty(block.kind);
    }
  });

  it('converts brand lengths to px', () => {
    expect(toPx('0.9375rem')).toBe('15px');
    expect(toPx('0')).toBe('0px');
    expect(toPx('0.02em')).toBe('0.02em');
  });
});
