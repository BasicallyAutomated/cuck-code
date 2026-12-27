#!/usr/bin/env node
/** The executable: `<command> …` (the bundle's entry, dist/cli.js; `node packages/cli/src/cli.ts` from source). */
import { start } from './main.ts';

await start();
