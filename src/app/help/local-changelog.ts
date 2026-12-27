/**
 * The release notes that ship with the app: CHANGELOG.md (written by `pnpm release:version` from the `.changes/`
 * fragments; docs/recipes/cut-a-release.md), parsed. Its own lazy chunk: loaded when What's new is first needed.
 */
import changelog from '../../../CHANGELOG.md?raw';
import { parseChangelog, type ReleaseNotes } from '../../lib/help-content.ts';

export function localReleases(): ReleaseNotes[] {
  return parseChangelog(changelog);
}
