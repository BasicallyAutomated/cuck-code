import { describe, expect, it } from 'vitest';
import { freedesktopCategories } from './categories.ts';
import {
  findRegion,
  GENERATED_MARKER,
  hasGeneratedHeader,
  regionEnd,
  regionStart,
  replaceRegion,
} from './generated.ts';
import { deleteKey, formatKeyPath, getKey, jsonEqual, setKey, type JsonObject } from './json-keys.ts';
import { EMPTY_MANIFEST, parseManifest } from './manifest.ts';
import { desktopExecArg, desktopString, shGlob, shQuote, xmlEscape, yamlScalar } from './quote.ts';

describe('quote', () => {
  it('shQuote leaves safe words bare and single-quotes everything else', () => {
    expect(shQuote('usr/bin/app-1.0')).toBe('usr/bin/app-1.0');
    expect(shQuote('a b')).toBe("'a b'");
    expect(shQuote("it's")).toBe(`'it'\\''s'`);
    expect(shQuote('')).toBe("''");
  });

  it('shGlob keeps `*` live and quotes literal runs', () => {
    expect(shGlob('My App_*-setup.exe')).toBe("'My App_'*-setup.exe");
    expect(shGlob('app_*_*.deb')).toBe('app_*_*.deb');
  });

  it('xmlEscape escapes markup and drops illegal control characters', () => {
    expect(xmlEscape(`a<b>&"c"'\u0001`)).toBe('a&lt;b&gt;&amp;&quot;c&quot;&apos;');
  });

  it('desktop entry escaping blocks key injection and quotes reserved Exec characters', () => {
    expect(desktopString('a\nKey=evil')).toBe('a\\nKey=evil');
    expect(desktopString(' lead')).toBe('\\slead');
    expect(desktopExecArg('app')).toBe('app');
    expect(desktopExecArg('my app')).toBe('"my app"');
    expect(desktopExecArg('a$b')).toBe('"a\\\\$b"');
  });

  it('yamlScalar quotes anything that YAML could reinterpret', () => {
    expect(yamlScalar('org.gnome.Platform')).toBe('org.gnome.Platform');
    expect(yamlScalar('--share=ipc')).toBe('--share=ipc');
    for (const value of ['51', 'yes', 'a b', 'a: b', '#x', '- x', ''])
      expect(yamlScalar(value)).toBe(JSON.stringify(value));
  });
});

describe('json-keys', () => {
  it('sets through array selectors, creating what is missing', () => {
    const doc: JsonObject = { app: { windows: [{ label: 'other' }] } };
    setKey(doc, ['app', 'windows', '[label=main]', 'title'], 'T');
    setKey(doc, ['bundle', 'linux', 'deb', 'files', '/usr/share/x.xml'], '../x.xml');
    expect(doc).toEqual({
      app: { windows: [{ label: 'other' }, { label: 'main', title: 'T' }] },
      bundle: { linux: { deb: { files: { '/usr/share/x.xml': '../x.xml' } } } },
    });
    expect(getKey(doc, ['app', 'windows', '[label=main]', 'title'])).toBe('T');
    deleteKey(doc, ['bundle', 'linux', 'deb', 'files', '/usr/share/x.xml']);
    expect(getKey(doc, ['bundle', 'linux', 'deb', 'files'])).toEqual({});
    expect(formatKeyPath(['app', 'windows', '[label=main]', 'title'])).toBe('app.windows[label=main].title');
    expect(formatKeyPath(['files', '/a.b'])).toBe('files["/a.b"]');
  });

  it('jsonEqual ignores object key order but not array order', () => {
    expect(jsonEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(jsonEqual({ b: [2, 1] }, { b: [1, 2] })).toBe(false);
  });
});

describe('generated markers', () => {
  it('detects the header only near the top of a file', () => {
    expect(hasGeneratedHeader(`<?xml?>\n<!-- ${GENERATED_MARKER}. -->\n`)).toBe(true);
    expect(hasGeneratedHeader(`${'\n'.repeat(10)}# ${GENERATED_MARKER}`)).toBe(false);
  });

  it('replaces a region body and leaves files without markers alone', () => {
    const text = `# T\n\n${regionStart('x')}\nold\n${regionEnd('x')}\ntail\n`;
    expect(replaceRegion(text, 'x', 'new')).toBe(`# T\n\n${regionStart('x')}\nnew\n\n${regionEnd('x')}\ntail\n`);
    expect(replaceRegion('plain', 'x', 'new')).toBe('plain');
    expect(() => findRegion(regionStart('x'), 'x')).toThrow(/matching/);
  });
});

describe('categories', () => {
  it('maps Tauri categories (and bundler aliases) like tauri-bundler', () => {
    expect(freedesktopCategories('Productivity')).toBe('Office;');
    expect(freedesktopCategories('DeveloperTool')).toBe('Development;');
    expect(freedesktopCategories('public.app-category.developer-tools')).toBe('Development;');
    expect(freedesktopCategories('Role-Playing Game')).toBe('Game;RolePlaying;');
    expect(() => freedesktopCategories('Nonsense')).toThrow(/unknown bundle category/);
  });
});

describe('manifest', () => {
  it('tolerates missing or malformed manifests', () => {
    expect(parseManifest(undefined)).toEqual(EMPTY_MANIFEST);
    expect(parseManifest('{not json')).toEqual(EMPTY_MANIFEST);
    expect(
      parseManifest(
        JSON.stringify({ files: { a: { whole: true }, b: { bogus: 1 } }, releases: { '1.0.0': 'yesterday' } }),
      ),
    ).toEqual({
      files: { a: { whole: true } },
      dirs: [],
      releases: {},
    });
  });
});
