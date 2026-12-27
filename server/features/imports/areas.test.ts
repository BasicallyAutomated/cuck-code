/** Placing imported notes in areas (./areas.ts) and the repo's own excludes (./stage.ts), as pure functions. */
import { describe, expect, it } from 'vitest';
import { areaForFolderName, areaForText, areaHolding } from './areas.ts';
import { excludesFileOf } from './stage.ts';

const AREAS = [
  { path: 'apps/server', name: '@hub/server', status: 'suggested' as const },
  { path: 'apps/kiosk', name: '@hub/kiosk', status: 'suggested' as const },
  { path: 'plugins/tabletop', name: 'tabletop', status: 'confirmed' as const },
  { path: 'plugins/fixturegame', name: 'fixturegame', status: 'ignored' as const },
];
/** An area whose bare package name differs from its folder: two different words name it. */
const DICE = { path: 'plugins/dice', name: 'dice-engine', status: 'suggested' as const };

describe('areaForText', () => {
  it('a repo path inside an area, its scoped package name or two different words naming it names it', () => {
    expect(areaForText('see plugins/tabletop/src/board.ts', AREAS)).toBe('plugins/tabletop');
    expect(areaForText('plugins/tabletop needs a new board', AREAS)).toBe('plugins/tabletop');
    expect(areaForText('The @hub/server boot order matters.', AREAS)).toBe('apps/server');
    // A suggested (unconfirmed) area is tagged by its path: confirming it later stays an explicit step.
    expect(areaForText('apps/kiosk/src/main.ts froze after Stop.', AREAS)).toBe('apps/kiosk');
    expect(areaForText('The dice-engine rolls each dice twice.', [...AREAS, DICE])).toBe('plugins/dice');
  });

  it('one bare word, a generic folder name, an ignored area, a tie or nothing gives no area', () => {
    expect(areaForText('The tabletop board freezes the Pi.', AREAS)).toBeNull();
    expect(areaForText('The kiosk froze after Stop.', AREAS)).toBeNull();
    expect(areaForText('tabletop: the tabletop board; the kiosk shows it', AREAS)).toBeNull();
    expect(areaForText('Restart the server after a deploy.', AREAS)).toBeNull();
    expect(areaForText('plugins/fixturegame is a test fixture', AREAS)).toBeNull();
    expect(areaForText('see plugins/tabletop/a.ts and apps/kiosk/b.ts', AREAS)).toBeNull();
    expect(areaForText('Bump the version on every release.', AREAS)).toBeNull();
    expect(areaForText('anything', [])).toBeNull();
  });

  it('the most-named strong area wins', () => {
    expect(areaForText('plugins/tabletop/a.ts, plugins/tabletop/b.ts; the kiosk shows it', AREAS)).toBe(
      'plugins/tabletop',
    );
  });
});

describe('areaForFolderName and areaHolding', () => {
  it('a folder name matches an area folder or unscoped package name, once', () => {
    expect(areaForFolderName('kiosk', AREAS)).toBe('apps/kiosk');
    expect(areaForFolderName('Tabletop', AREAS)).toBe('plugins/tabletop');
    expect(areaForFolderName('fixturegame', AREAS)).toBeNull();
    expect(areaForFolderName('deploy', AREAS)).toBeNull();
  });

  it('a subfolder widens to the area holding it, else stays itself', () => {
    expect(areaHolding('plugins/tabletop/web', AREAS)).toBe('plugins/tabletop');
    expect(areaHolding('docs/notes', AREAS)).toBe('docs/notes');
  });
});

describe('excludesFileOf', () => {
  it('reads core.excludesFile from a git config, the last one winning', () => {
    expect(excludesFileOf('[core]\n\texcludesFile = ~/.gitignore_global\n')).toBe('~/.gitignore_global');
    expect(excludesFileOf('[core]\n excludesfile = "a"\n[user]\n excludesfile = b\n[core]\n excludesFile = c\n')).toBe(
      'c',
    );
    expect(excludesFileOf('[user]\n name = x\n')).toBeNull();
  });
});
