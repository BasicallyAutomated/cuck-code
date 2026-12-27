/**
 * cc-deploy-watchdog: the third-machine watchdog (docs/deploy-runner.md § The watchdog).
 *
 *   CC_WATCHDOG_CONFIG=/etc/cc-watchdog/watchdog.json node deploy-runner/watchdog/main.ts
 */
import { loadWatchdogConfig } from './config.ts';
import { startWatchdog } from './service.ts';

const file = process.env['CC_WATCHDOG_CONFIG'];
if (file === undefined || file === '') {
  process.stderr.write('CC_WATCHDOG_CONFIG names the watchdog configuration file\n');
  process.exit(2);
}
const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};
const running = startWatchdog(loadWatchdogConfig(file), log);
const shutdown = (): void => {
  void running.stop().then(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
