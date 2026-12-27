/**
 * cc-runner: the one process on a machine that holds the Docker or Podman socket (runner/README.md).
 *
 *   CC_RUNNER_CONFIG=/etc/cc-runner/runner.json CC_RUNNER_SECRET_FILE=/etc/cc-runner/runner.secret node runner/main.ts
 *
 * It detects what the engine can enforce, refuses to start on a project root it cannot resolve, starts its idle tick
 * and watchdog, and dials the hub.
 */
import { detectCapabilities } from './src/capabilities.ts';
import { loadConfig, readSecret } from './src/config.ts';
import { Dialback } from './src/dialback.ts';
import { EgressManager } from './src/egress/manager.ts';
import { socketNetworks } from './src/egress/networks.ts';
import { EgressProxy } from './src/egress/proxy.ts';
import { socketEngine } from './src/engine.ts';
import { resolveRoot } from './src/paths.ts';
import { RunNetworkManager } from './src/run-network/manager.ts';
import { Runner } from './src/runner.ts';
import { socketImages } from './src/warm/image-engine.ts';
import { WarmStarts } from './src/warm/warm.ts';

const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};

async function main(): Promise<void> {
  const configFile = process.env['CC_RUNNER_CONFIG'];
  const secretFile = process.env['CC_RUNNER_SECRET_FILE'];
  if (configFile === undefined || secretFile === undefined) {
    throw new Error('Set CC_RUNNER_CONFIG and CC_RUNNER_SECRET_FILE.');
  }
  const config = loadConfig(configFile);
  const secret = readSecret(secretFile);
  const engine = socketEngine(config.socketPath);
  const capabilities = detectCapabilities(await engine.info(), await engine.version());
  log(
    `engine ${capabilities.engine} ${capabilities.engineVersion}, ${capabilities.mode}, runtime ${capabilities.runtime}`,
  );
  for (const note of capabilities.notes) log(`note: ${note}`);
  const realRoot = await resolveRoot(config.projectRoot);
  let dialback: Dialback | null = null;
  const egressConfig = config.egress;
  const relayImageRef = egressConfig === null ? undefined : config.images[egressConfig.relayImage];
  const egress =
    egressConfig === null || relayImageRef === undefined
      ? undefined
      : new EgressManager({
          runnerId: config.runnerId,
          engine,
          networks: socketNetworks(config.socketPath),
          proxy: new EgressProxy({
            settings: { denyHosts: egressConfig.denyHosts, routes: egressConfig.routes },
            record: (entry) => {
              dialback?.pushEgress(entry);
            },
            onCanary: (context, where) => {
              log(`egress: canary seen (${where}) from project ${context.projectId}; its egress is closed`);
            },
          }),
          socketDir: egressConfig.socketDir,
          relayImageRef,
          uid: config.sandboxUid,
          gid: config.sandboxGid,
        });
  // Run networks (A4.2) share the egress section's socket folder and relay image: an operator who opened egress mode
  // has named both; without it a run's sandboxes stay NetworkMode none and a run network is refused.
  const runNetwork =
    egressConfig === null || relayImageRef === undefined
      ? undefined
      : new RunNetworkManager({
          runnerId: config.runnerId,
          engine,
          networks: socketNetworks(config.socketPath),
          socketDir: egressConfig.socketDir,
          relayImageRef,
          uid: config.sandboxUid,
          gid: config.sandboxGid,
        });
  if (egress !== undefined) log(`egress: proxy ready, ${String(await egress.restore())} sandbox(es) restored`);
  // A3.18: each project's warm image, rebuilt when its manifests change (builds go through the egress proxy).
  const warm = new WarmStarts({ runnerId: config.runnerId, engine, images: socketImages(config.socketPath), egress });
  const runner = new Runner(config, {
    engine,
    capabilities,
    realRoot,
    emit: (event) => {
      log(`event ${event.kind} ${event.sandboxId.slice(0, 12)}: ${event.reason}`);
      dialback?.push(event);
    },
    emitStream: (frame) => {
      dialback?.pushStream(frame);
    },
    ...(egress === undefined ? {} : { egress }),
    warm,
    ...(runNetwork === undefined ? {} : { runNetwork }),
  });
  dialback = new Dialback({ url: config.hubUrl, runnerId: config.runnerId, secret, runner, log });
  runner.start();
  dialback.connect();
  const stop = () => {
    runner.stopTimers();
    void egress?.proxy.closeAll();
    dialback.close();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main().catch((error: unknown) => {
  process.stderr.write(`cc-runner: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
