/**
 * The CLI's names, from the brand (brand/brand.config.ts › app.cli, by default the slug of the name, the same rule
 * as the desktop app's package names in brand/derive.ts): a rebrand renames the command. `pnpm brand:sync` writes
 * the same names into packages/cli/package.json (`name`, `bin`), and the bundle bakes these in at build time.
 */
import { brand } from '../../../brand/brand.config.ts';
import { appFolderOf, cliNamesOf, projectFolderOf } from '../../../brand/derive.ts';

export { brand };

/** The product name ("Acme Code"). */
export const APP_NAME = brand.app.name;

/** The command the user types (`acme-code` for "Acme Code", unless the brand sets `app.cli`), the config folder. */
export const COMMAND = cliNamesOf(brand.app).command;

/** The CLI's npm package name (`app.cli.package`; by default the same as the command). */
export const PACKAGE = cliNamesOf(brand.app).package;

/** The prefix of the CLI's environment variables (`ACME_CODE_SERVER`, `ACME_CODE_CONFIG_DIR`). */
export const ENV_PREFIX = COMMAND.toUpperCase().replaceAll('-', '_');

/** One environment variable of the CLI's (`envName("SERVER")` → `ACME_CODE_SERVER`). */
export const envName = (suffix: string): string => `${ENV_PREFIX}_${suffix}`;

/**
 * The project's data folder (`.acme-code/` by default; the brand's `projectFolderOf`): the CLI's own settings next to
 * the code they configure, and where the hub keeps plans, knowledge, lane trees and sync bundles.
 */
export const PROJECT_DIR = projectFolderOf(brand.app);

/** The app's own folder in a project (`.acmecode/`): the agent's rules (`rules/*.md`) and written tools (`tools/`). */
export const APP_FOLDER = appFolderOf(APP_NAME);
