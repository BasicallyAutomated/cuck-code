/**
 * A launch picks the two moves up where the last one left them (P.9, P.14): a publish that was building when the app
 * stopped is failed (`interrupted`) and the hub told, so it does not wait out its request; a failure or an import
 * outcome the hub never heard is sent again; an import that was still being fetched is watched again. Best effort and
 * never blocks the launch; the outcomes are rows (./outcomes.ts), so there is nothing to lose by running it twice.
 * Each row is its hub's (accounts phase 4b): it is reported to its own link's hub, and to none when that link is gone.
 */
import { rm } from 'node:fs/promises';
import type { AppServices } from '../../../core/module.ts';
import { reportImport, watchImport } from './import-start.ts';
import { interruptedPublishes, openHubImports, setPublishFailed, unreportedFailures } from './outcomes.ts';
import { outgoingZipOf, reportFailure } from './publish.ts';

export async function resumeMoves(services: AppServices): Promise<void> {
  for (const publish of await interruptedPublishes(services.db)) {
    await setPublishFailed(services.db, publish.linkId, publish.publishId, services.now(), {
      code: 'interrupted',
      message: 'The app was closed while this build ran. Publish it again.',
    });
    // Its zip, if it got that far, waits on disk for nothing now.
    await rm(outgoingZipOf(services, publish.publishId, publish.linkId), { force: true }).catch(() => undefined);
  }
  for (const publish of await unreportedFailures(services.db)) {
    if (publish.status.state === 'failed')
      await reportFailure(services, publish.linkId, publish.publishId, publish.status);
  }
  for (const imported of await openHubImports(services.db)) {
    const status = imported.status;
    if (status.state === 'fetching') {
      void watchImport(services, imported.linkId, imported.importId, status.localImportId).catch((error: unknown) => {
        services.log.warn({ err: error, importId: imported.importId }, 'app-link: watching a hub import failed');
      });
    } else if (!imported.reported) {
      await reportImport(services, imported.linkId, imported.importId, status);
    }
  }
}
