/**
 * cc-deploy-runner: the detached deploy runner (docs/deploy-runner.md). A small systemd service on the build machine:
 * it carries every deploy it admits through to a confirmed deploy or a rollback, whether or not whoever asked for it
 * stays connected, and serves its own status page.
 *
 *   CC_DEPLOY_CONFIG=/etc/cc-deploy/runner.json node deploy-runner/main.ts
 */
import { loadConfig } from './src/config.ts';
import { startRunner } from './src/service.ts';

const file = process.env['CC_DEPLOY_CONFIG'];
if (file === undefined || file === '') {
  process.stderr.write('CC_DEPLOY_CONFIG names the runner configuration file\n');
  process.exit(2);
}
const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};
const runner = await startRunner(loadConfig(file), log);

let closing = false;
const shutdown = (signal: string): void => {
  if (closing) return;
  closing = true;
  log(`${signal}: stopping (jobs in flight resume at their step on the next start)`);
  void runner.stop().then(() => process.exit(0));
};
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
