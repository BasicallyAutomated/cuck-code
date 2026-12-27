/**
 * check-local-frontend (L.11, strip step 5): the real tree passes, and the negative controls prove the check can fail.
 * For EACH removed group alone, a planted import of its path is refused naming that group (and only it), and its path
 * brought back is reported; the restored tree passes again. Then the recipes (REMOVED_GROUPS in config/capabilities.ts):
 * each one's paths are gone, no recipe's path lies inside another's, and the tree before the strip (its pinned commit)
 * shows each recipe applies alone: the only other groups whose files imported it are the ones its `touches` names.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { REMOVED_GROUPS } from '../config/capabilities.ts';
import {
  checkFrontend,
  frontendViolationsIn,
  GROUP_IDS,
  importersOf,
  isInside,
  overlaps,
  targetsOf,
} from './check-local-frontend.ts';
import { hasCommit } from './lib/affected/git-tree.ts';
import { REPO_ROOT } from './lib/paths.ts';

/** integ-w4 when L.11's frontend half started: every group still in the tree. */
const BEFORE_STRIP = '2e4b405e5a312f72ee62d32f65b44d8e573594c6';

/** A file a recipe's path names (a folder's own index.ts, a copy stem in the English catalog). */
const fileOf = (target: string): string =>
  (target.endsWith('/') ? `${target}index.ts` : target).replaceAll('*', 'en').replace(/(?<!\.tsx?)$/, '.ts');

/** The relative specifier `from` would write to reach `to` (both repo-relative). */
const specifier = (from: string, to: string): string => {
  const relative = path.posix.relative(path.posix.dirname(from), to);
  return relative.startsWith('.') ? relative : `./${relative}`;
};

const scratches: string[] = [];
afterAll(() => {
  for (const dir of scratches) rmSync(dir, { recursive: true, force: true });
});
const scratch = (): ((rel: string, text: string) => void) & { readonly root: string } => {
  const root = mkdtempSync(path.join(tmpdir(), 'check-local-frontend-'));
  scratches.push(root);
  const put = (rel: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  return Object.assign(put, { root });
};

describe('check-local-frontend', () => {
  it('passes on the repository: no kept frontend file imports a removed group, and none is back', () => {
    const report = checkFrontend();
    expect(report.violations).toEqual([]);
    expect(report.returned).toEqual([]);
    // It really looked: src/ and the CLI hold well over a thousand source files, even in the chat-only copy
    // check:generators builds with every removable feature gone (about 1,200 there).
    expect(report.scanned).toBeGreaterThan(1000);
  });

  it('names eleven groups, each with something removed', () => {
    expect(GROUP_IDS).toHaveLength(11);
    for (const id of GROUP_IDS) expect(targetsOf([id]).length, id).toBeGreaterThan(0);
  });

  // NEGATIVE CONTROL, one group at a time: a kept file importing ANY path of the group is refused, naming that group.
  const planted = GROUP_IDS.flatMap((group) => targetsOf([group]).map((target) => [group, target.target] as const));
  it.each(planted)('refuses an import of %s’s %s', (group, target) => {
    const kept = 'src/app/shell/kept.ts';
    const found = frontendViolationsIn(kept, `import { x } from '${specifier(kept, fileOf(target))}';\n`);
    expect(found.map((v) => v.group)).toEqual([group]);
    // Every import form counts; a path in prose does not.
    const forms = [
      `export * from '${specifier(kept, fileOf(target))}';`,
      `const m = await import('${specifier(kept, fileOf(target))}');`,
    ];
    for (const line of forms) expect(frontendViolationsIn(kept, line), line).toHaveLength(1);
    expect(frontendViolationsIn(kept, `/** was ${fileOf(target)} */\nexport {};`)).toEqual([]);
  });

  it('allows what the groups left behind: the session, the local person, the moved pieces', () => {
    const kept = 'src/app/shell/kept.ts';
    for (const allowed of [
      'src/api/contract/auth.ts',
      'src/api/worker/http/auth.ts',
      'src/app/shell/account/local-person.ts',
      'src/app/shell/account/AccountControl.tsx',
      'src/api/contract/permissions.ts',
      'src/api/contract/audit.ts',
      'src/api/worker/http/audit.ts',
      'src/api/contract/storage-limits.ts',
      'src/app/governance/GovernanceSection.tsx',
      'src/app/mcp-connections/ConnectionsSection.tsx',
      'src/copy/en/mcpConnections.ts',
      'src/copy/en/governance.ts',
      'src/mocks/person.mock.ts',
    ]) {
      expect(frontendViolationsIn(kept, `import { x } from '${specifier(kept, allowed)}';`), allowed).toEqual([]);
    }
  });

  it.each(GROUP_IDS)(
    'in a scratch tree, %s alone: its planted import and its path back are reported, then restored passes',
    (group) => {
      const put = scratch();
      const target = targetsOf([group])[0];
      if (target === undefined) throw new Error(`${group}: no target`);
      const back = fileOf(target.target);
      const kept = 'src/features/chat/kept.tsx';
      put(kept, `import { x } from '${specifier(kept, back)}';\nexport const y = x;\n`);
      put('packages/cli/src/fine.ts', "import { z } from './engine/client.ts';\nexport { z };\n");
      put(back, 'export const x = 1;\n');
      const report = checkFrontend(put.root);
      expect(report.violations.map((v) => [v.file, v.group])).toEqual([[kept, group]]);
      expect(report.returned.map((r) => r.group)).toEqual([group]);
      // Restored: the import and the file gone, the same tree passes.
      rmSync(path.join(put.root, kept));
      rmSync(path.join(put.root, back));
      const restored = checkFrontend(put.root);
      expect(restored.violations).toEqual([]);
      expect(restored.returned).toEqual([]);
    },
  );

  it('skips proof files (a test may still name a removed path while it is being deleted)', () => {
    const put = scratch();
    put('src/app/x.test.ts', "import { a } from './orgs/permissions.ts';\n");
    put('src/app/testing/y.ts', "import { a } from '../orgs/permissions.ts';\n");
    expect(checkFrontend(put.root).violations).toEqual([]);
  });
});

describe('the removal recipes (config/capabilities.ts › REMOVED_GROUPS)', () => {
  it('each recipe is applied: none of its paths exists in the tree', () => {
    expect(checkFrontend().returned).toEqual([]);
  });

  it('no recipe’s path lies inside another’s (each can be applied without the others)', () => {
    expect(overlaps()).toEqual([]);
    // NEGATIVE CONTROL: the overlap test can fail (a folder and a file inside it).
    expect(isInside('src/features/admin/server/x.ts', 'src/features/admin/')).toBe(true);
  });

  // The tree before the strip is a commit: a tree with no history (a check-generators copy) holds none to read. The
  // unit shard runs in the repository (t3's `git` rig), so these checks still run there.
  const heldBase = hasCommit(REPO_ROOT, BEFORE_STRIP);
  describe.skipIf(!heldBase)('on the tree before the strip', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'check-local-frontend-base-'));
    scratches.push(base);
    if (heldBase) {
      const archive = execFileSync('git', ['-C', REPO_ROOT, 'archive', BEFORE_STRIP, 'src', 'packages/cli/src'], {
        maxBuffer: 512 * 1024 * 1024,
      });
      execFileSync('tar', ['-x', '-C', base], { input: archive });
    }

    it('every group was there, and every path of its recipe', () => {
      const report = checkFrontend(base);
      expect(new Set(report.returned.map((r) => r.group))).toEqual(new Set(GROUP_IDS));
    });

    it.each(GROUP_IDS)(
      '%s applies alone: its importers in other groups are exactly the groups `touches` names',
      (id) => {
        const found = importersOf(id, base);
        // Applying it edits kept files too (its steps): there is at least one importer outside every group.
        expect(found.some((importer) => importer.owner === null)).toBe(true);
        const owners = [
          ...new Set(found.flatMap((importer) => (importer.owner === null ? [] : [importer.owner]))),
        ].sort();
        expect(owners).toEqual([...REMOVED_GROUPS[id].touches].sort());
      },
    );
  });
});
