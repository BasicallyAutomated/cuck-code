/**
 * The project data folder is the host's to name (A1.14): every path the runtime keeps in a project derives from the
 * `dataFolder` it is given, so a second brand has its own plans, knowledge and lane trees, and the default brand's
 * folder means nothing to it.
 */
import { brand } from '#brand';
import { knowledgeFiles, planPath, projectFolders, touchesPlanFiles } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { projectFolderOf } from '../../../../brand/derive.ts';
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';

const DEFAULT_FOLDER = projectFolderOf(brand.app);

describe('projectFolders', () => {
  it('derives every path from the folder it is given', () => {
    expect(projectFolders(FIXTURE_FOLDER)).toEqual({
      root: FIXTURE_FOLDER,
      knowledgeDir: `${FIXTURE_FOLDER}/knowledge`,
      plansDir: `${FIXTURE_FOLDER}/plans`,
      plansPrefix: `${FIXTURE_FOLDER}/plans/`,
      worktreesDir: `${FIXTURE_FOLDER}/worktrees`,
      worktreesPrefix: `${FIXTURE_FOLDER}/worktrees/`,
      rulesFile: `${FIXTURE_FOLDER}/rules.md`,
    });
    expect(planPath(FIXTURE_FOLDER, 'p 1')).toBe(`${FIXTURE_FOLDER}/plans/p_1.md`);
    expect(knowledgeFiles(FIXTURE_FOLDER).manifest).toBe(`${FIXTURE_FOLDER}/knowledge/manifest.json`);
  });

  it('refuses anything but one dot-folder name, so no path can climb out of the project', () => {
    for (const bad of ['', '.', '..', '../up', '.a/b', 'plain', '/abs']) {
      expect(() => projectFolders(bad), bad).toThrow('not a project folder');
    }
  });

  it('is a second brand in these tests: its folder is not the default brand one', () => {
    expect(FIXTURE_FOLDER).not.toBe(DEFAULT_FOLDER);
  });

  it("holds the agent off the plans folder of THIS brand, and off nothing of another brand's", () => {
    expect(touchesPlanFiles([`${FIXTURE_FOLDER}/plans/x.md`, 'src/a.ts'], FIXTURE_FOLDER)).toBe(true);
    expect(touchesPlanFiles([`./${FIXTURE_FOLDER}//plans/x.md`], FIXTURE_FOLDER)).toBe(true);
    expect(touchesPlanFiles([`${DEFAULT_FOLDER}/plans/x.md`], FIXTURE_FOLDER)).toBe(false);
    expect(touchesPlanFiles([`${FIXTURE_FOLDER}/plans/x.md`], null)).toBe(false);
  });
});
