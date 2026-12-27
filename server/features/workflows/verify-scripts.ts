/**
 * verify-workflows' scripts and its in-process code host (the thing the server must never use): a workflow's pass
 * imported straight into THIS process from data: URLs, as a careless host would run it.
 */
import type { WorkflowCodeHost } from '@cuckcode/agent-runtime/workflows';
import type { SandboxSide } from './code-host.ts';

export const SCRIPTS = {
  /** Patch, then a check that always fails, at most 3 rounds. */
  repeatUntil: `export default async function (wf) {
  return wf.repeatUntil('fix', { max: 3, until: (check) => check.ok }, async (round, w) => {
    await w.agent('patch', { prompt: 'patch round ' + round, tier: 'standard' });
    return w.verify('tests', ['sh', '-c', 'exit 1']);
  });
}
`,
  /** Three steps; c reads b's answer. */
  abc: (b: string) => `export default async function (wf) {
  const a = await wf.agent('a', { prompt: 'first', tier: 'fast' });
  const b = await wf.agent('b', { prompt: ${JSON.stringify(b)}, tier: 'standard' });
  const c = await wf.agent('c', { prompt: 'use ' + b.text, tier: 'standard' });
  return [a.text, b.text, c.text];
}
`,
  /** Where the script itself runs: its machine's name, its pid, and a marker file in that machine's /tmp. */
  where: `import { hostname } from 'node:os';
import { writeFileSync } from 'node:fs';
export default async function (wf, args) {
  writeFileSync('/tmp/' + args.mark, 'ran here');
  return { host: hostname(), pid: process.pid };
}
`,
  /** One Frontier step per file of a for-each; `reason` is spliced into the step. */
  frontierLoop: (reason: string) => `export default async function (wf) {
  return wf.forEach('files', ['a.ts', 'b.ts'], {}, (file, i, w) => w.agent('fix', { prompt: 'fix ' + file, tier: 'frontier'${reason} }));
}
`,
} as const;

/** A pass run inside this process: the driver and the script imported from data: URLs. */
const inProcessHost: WorkflowCodeHost = {
  kind: 'in-process',
  async run(argv) {
    const payload = JSON.parse(Buffer.from(argv.slice(3).join(''), 'base64').toString('utf8')) as {
      driver: string;
      script: string;
      input: unknown;
    };
    const url = (source: string) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
    const driver = (await import(url(payload.driver))) as {
      runPass(input: unknown, scriptUrl: string, mode: string): Promise<unknown>;
    };
    const out = await driver.runPass(payload.input, url(payload.script), 'in-process');
    return { stdout: `\n\u0001wf:${JSON.stringify(out)}\n`, stderr: '', exitCode: 0 };
  },
};

export const inProcessSide = (): SandboxSide => ({
  code: inProcessHost,
  sandboxId: () => null,
  verify: () => Promise.reject(new Error('the in-process side runs no checks')),
});
