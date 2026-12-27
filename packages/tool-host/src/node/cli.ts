#!/usr/bin/env node
/**
 * `tool-host` — serves the Node tool host on stdin/stdout (NDJSON, protocol v1) for a project folder.
 *
 *   node packages/tool-host/src/node/cli.ts --root ./my-project [--mode ask|acceptEdits|plan|auto|bypass]
 *     [--allow-bypass] [--allow '<pattern>']… [--deny '<pattern>']… [--protect '<glob>']…
 *     [--test-command 'pnpm test'] [--junit reports/junit.xml] [--audit ./audit.jsonl] [--no-pty] [--no-git]
 *
 * Permission requests go to the client (`permission.request` frames). Diagnostics go to stderr, never stdout.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CommandPolicy, DEFAULT_DENY_PATTERNS } from '../policy/commands.ts';
import { isPermissionMode } from '../protocol/permissions.ts';
import { createNodeToolHost, jsonlAuditSink } from './index.ts';
import { serveStdio } from './stdio.ts';

const USAGE =
  'usage: tool-host --root <dir> [--mode ask|acceptEdits|plan|auto|bypass] [--allow-bypass] [--allow <pattern>]… [--deny <pattern>]… [--protect <glob>]… [--test-command <cmd>] [--junit <path>] [--audit <file>] [--no-pty] [--no-git]\n';

export async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      root: { type: 'string' },
      mode: { type: 'string', default: 'ask' },
      'allow-bypass': { type: 'boolean', default: false },
      allow: { type: 'string', multiple: true, default: [] },
      deny: { type: 'string', multiple: true, default: [] },
      protect: { type: 'string', multiple: true, default: [] },
      'test-command': { type: 'string' },
      junit: { type: 'string' },
      audit: { type: 'string' },
      'no-pty': { type: 'boolean', default: false },
      'no-git': { type: 'boolean', default: false },
      stdio: { type: 'boolean', default: true },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help || values.root === undefined || !isPermissionMode(values.mode)) {
    process.stderr.write(USAGE);
    return values.help ? 0 : 2;
  }
  const host = await createNodeToolHost({
    root: values.root,
    permissions: {
      mode: values.mode,
      allowBypass: values['allow-bypass'],
      commands: new CommandPolicy({ allow: values.allow, deny: [...DEFAULT_DENY_PATTERNS, ...values.deny] }),
    },
    protectedPaths: values.protect,
    tests: {
      ...(values['test-command'] === undefined ? {} : { command: values['test-command'] }),
      ...(values.junit === undefined ? {} : { junitPath: values.junit }),
    },
    ...(values.audit === undefined ? {} : { audit: jsonlAuditSink(path.resolve(values.audit)) }),
    ...(values['no-pty'] ? { pty: null } : {}),
    ...(values['no-git'] ? { git: false } : {}),
  });
  await serveStdio(host);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
