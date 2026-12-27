/** One engine per app folder (L.10): the lock, the attach file, and `openAppEngine` over both. */
export { ATTACH_FILE, ATTACH_MODE, attachUrl, readAttach, type AttachInfo } from './attach.ts';
export { AppFolderError, ENGINE_LOCK, readLock, type LockRecord } from './lock.ts';
export {
  EngineVersionError,
  openAppEngine,
  probeAttach,
  type AppEngine,
  type AppFolderSeams,
  type BootedEngine,
  type OpenAppEngineOptions,
} from './engine.ts';
export {
  appFolderOf,
  bootedFrom,
  bootLocalEngine,
  engineLogOf,
  localEngineEnv,
  withBrandFolders,
  type LocalEngineBoot,
} from './boot.ts';
export { pidAlive, processStartOf } from './process.ts';
