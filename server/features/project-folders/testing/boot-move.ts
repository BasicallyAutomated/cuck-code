// The one-time folder move on a COPY of a real app folder (L.14 proof): boots its engine once with
// PROJECT_FOLDER_MOVE=<mode> (dry-run, apply, rollback), stops it, and prints each project's folder setting.
// `node server/features/project-folders/testing/boot-move.ts <copied app folder> <mode>` (through heavy). Never on the
// app folder in use: copy it first (`cp -a`).
import { DatabaseSync } from 'node:sqlite';
import { bootLocalEngine } from '../../../core/app-folder/boot.ts';
import { LOCAL_MODULES } from '../../index.ts';

const [dir, mode] = process.argv.slice(2) as [string, string];
const engine = await bootLocalEngine({
  dir,
  env: { ...process.env, PROJECT_FOLDER_MOVE: mode, ENGINE_LOG_LEVEL: 'info' },
  modules: LOCAL_MODULES,
});
await engine.stop();
const db = new DatabaseSync(`${dir}/cuck.db`, { readOnly: true });
const rows = db
  .prepare(
    'select p.name, s.folder from code_projects p left join project_folder_settings s on s.project_id = p.id order by p.created_at, p.id',
  )
  .all();
console.log(JSON.stringify({ mode, rows }));
db.close();
