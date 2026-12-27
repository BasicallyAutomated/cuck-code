/**
 * The conformance suite against the Rust host (src-tauri/tool-host: the desktop app's local mode), as its own
 * process over stdio — every case, the security ones included.
 *
 * It needs the built binary: `TOOL_HOST_RUST_BIN=<path to tool-host>`. `pnpm conformance:rust` builds it and runs
 * this file; `docker/run.sh conformance-rust` does the same in the Linux builder, and CI runs it. Without the
 * variable the suite is skipped (a plain `pnpm test` needs no Rust toolchain); `REQUIRE_RUST_HOST=1` turns a
 * missing binary into a failure.
 */
import { existsSync } from 'node:fs';
import { describe, it } from 'vitest';
import { rustFactory } from './factories.ts';
import { defineConformanceSuite } from './suite.ts';

const binary = process.env['TOOL_HOST_RUST_BIN'];
const required = process.env['REQUIRE_RUST_HOST'] === '1';
const posix = process.platform !== 'win32';

if (binary !== undefined && binary !== '' && existsSync(binary) && posix) {
  defineConformanceSuite('rust host over stdio', rustFactory(binary));
} else if (required) {
  describe('tool-host conformance: rust host over stdio', () => {
    it('has a built tool-host binary', () => {
      throw new Error(`TOOL_HOST_RUST_BIN does not name a built binary: ${binary ?? '(unset)'}`);
    });
  });
} else {
  describe.skip('tool-host conformance: rust host over stdio (set TOOL_HOST_RUST_BIN)', () => {
    it('runs with the built binary', () => undefined);
  });
}
