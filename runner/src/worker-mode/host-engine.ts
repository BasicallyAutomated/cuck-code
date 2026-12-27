/**
 * Tests only: the fake engine (../fake-engine.ts), except that an exec RUNS — as a host process, in the container's
 * one bind source (`/work` maps to it), with the argv the runner built. It lets the worker's sandbox placement be
 * proven end to end without a container engine; what a real engine adds (the template, network none, the user) is
 * the sandbox verify's (scripts/verify/sandbox.ts) and the disposable target's (A3.6).
 */
import { execFile } from 'node:child_process';
import type { ExecResult } from '../engine.ts';
import { FakeEngine } from '../fake-engine.ts';

export class HostExecEngine extends FakeEngine {
  /** Every exec's argv and cwd, in order. */
  readonly execs: { readonly argv: readonly string[]; readonly cwd: string }[] = [];

  override exec(
    id: string,
    spec: { readonly argv: readonly string[]; readonly cwd: string },
    options: { readonly signal: AbortSignal },
  ): Promise<ExecResult> {
    this.calls.push(`exec ${id}`);
    this.execs.push({ argv: spec.argv, cwd: spec.cwd });
    const source = this.containers.get(id)?.body?.HostConfig.Mounts[0]?.Source;
    if (source === undefined) return Promise.reject(new Error('no such container'));
    const cwd = spec.cwd === '/work' ? source : spec.cwd.replace(/^\/work\//, `${source}/`);
    const [file, ...args] = spec.argv;
    if (file === undefined) return Promise.reject(new Error('empty argv'));
    return new Promise((resolve) => {
      execFile(file, args, { cwd, signal: options.signal, encoding: 'utf8' }, (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ exitCode: code, stdout, stderr, truncated: false });
      });
    });
  }
}
