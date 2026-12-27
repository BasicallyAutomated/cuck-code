/**
 * The per-project data folder names of the layouts before L.14 (a pure helper, shared by the one-time move
 * (./move.ts) and by the CLI, which reads a repository's old `<repo>/.cuck/config.json` once).
 */
import { brand } from '../../../brand/brand.config.ts';
import { appFolderOf, cliNamesOf, projectFolderOf } from '../../../brand/derive.ts';
import { projectFolderFromName } from '../../../src/lib/kebab.ts';

/**
 * The per-project folder names of the layout before L.14: `.app` (the engine's, when nothing named the brand), the
 * CLI command's (`.<command>`, the brand's project folder before L.14) and the kebab-case name's (the server's
 * default for the brand's name). Never the brand's folder of today, nor `current`.
 */
export function legacyDataFolders(current: string): readonly string[] {
  const names = [
    projectFolderFromName('App'),
    `.${cliNamesOf(brand.app).command}`,
    projectFolderFromName(brand.app.name),
  ];
  const today = new Set([current, appFolderOf(brand.app.name), projectFolderOf(brand.app)]);
  return [...new Set(names)].filter((name) => !today.has(name));
}
