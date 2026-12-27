/**
 * The hub's own starters (A5.8): built into the server, listed to everyone, never stored (a server admin's published
 * hub starters are rows beside them). Each is a small project that installs, runs and passes its own test, with an
 * `AGENTS.md` telling the agent how the project is laid out and how to check its work.
 *
 * Automation and Front Page starters are NOT here: nothing starts from those kinds yet (no consumer; the gallery says
 * so), so a built-in one would be a promise the server cannot keep.
 */
import type { Starter, StarterFile } from './types.ts';

/** Built-in ids are fixed (not uuids, so they never clash with a published row). */
export const HUB_STARTER_IDS = { webApp: 'hub-web-app', gameServer: 'hub-game-server', plugin: 'hub-plugin' } as const;

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const pkg = (name: string, scripts: Readonly<Record<string, string>>, dev: Readonly<Record<string, string>>) =>
  json({ name, version: '0.1.0', private: true, type: 'module', scripts, devDependencies: dev });

const hub = (entry: Omit<Starter, 'level' | 'orgId' | 'ownerUserId' | 'kind'>): Starter => ({
  ...entry,
  level: 'hub',
  kind: 'project',
  orgId: null,
  ownerUserId: null,
});

const file = (path: string, content: string): StarterFile => ({ path, content });

const WEB_APP = hub({
  id: HUB_STARTER_IDS.webApp,
  title: 'Web app',
  description: 'A Vite and React web app with a page, a component and its test.',
  tags: ['web', 'react', 'vite'],
  instructions: [
    '# Web app',
    '',
    'A Vite + React app in TypeScript. `src/main.tsx` mounts `src/App.tsx`; components live in `src/`.',
    '',
    '- Run it: `npm install`, then `npm run dev`.',
    '- Check your work: `npm test` (Vitest with Testing Library) and `npm run build` must both pass.',
    '- Keep components small and typed; add a test beside every component you add.',
    '',
  ].join('\n'),
  files: [
    file(
      'package.json',
      pkg(
        'web-app',
        { dev: 'vite', build: 'tsc --noEmit && vite build', test: 'vitest run' },
        {
          '@testing-library/react': '16.3.0',
          '@types/react': '19.1.8',
          '@types/react-dom': '19.1.6',
          '@vitejs/plugin-react': '4.6.0',
          jsdom: '26.1.0',
          react: '19.1.0',
          'react-dom': '19.1.0',
          typescript: '5.8.3',
          vite: '7.0.4',
          vitest: '3.2.4',
        },
      ),
    ),
    file(
      'index.html',
      '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>Web app</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n',
    ),
    file(
      'vite.config.ts',
      "import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({ plugins: [react()], test: { environment: 'jsdom' } });\n",
    ),
    file(
      'tsconfig.json',
      json({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          jsx: 'react-jsx',
          strict: true,
          skipLibCheck: true,
          types: ['vitest/globals'],
        },
        include: ['src', 'test', 'vite.config.ts'],
      }),
    ),
    file(
      'src/main.tsx',
      "import { StrictMode } from 'react';\nimport { createRoot } from 'react-dom/client';\nimport { App } from './App.tsx';\n\nconst root = document.getElementById('root');\nif (root === null) throw new Error('no #root element');\ncreateRoot(root).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n);\n",
    ),
    file(
      'src/App.tsx',
      'import { useState } from \'react\';\n\nexport function App() {\n  const [count, setCount] = useState(0);\n  return (\n    <main>\n      <h1>Hello</h1>\n      <button type="button" onClick={() => setCount((n) => n + 1)}>\n        Clicked {count} times\n      </button>\n    </main>\n  );\n}\n',
    ),
    file(
      'test/App.test.tsx',
      "import { fireEvent, render, screen } from '@testing-library/react';\nimport { expect, it } from 'vitest';\nimport { App } from '../src/App.tsx';\n\nit('counts clicks', () => {\n  render(<App />);\n  fireEvent.click(screen.getByRole('button'));\n  expect(screen.getByRole('button').textContent).toBe('Clicked 1 times');\n});\n",
    ),
  ],
});

const GAME_SERVER = hub({
  id: HUB_STARTER_IDS.gameServer,
  title: 'Game server',
  description: 'A WebSocket game server with rooms, a tick loop and a test of the rooms.',
  tags: ['game', 'websocket', 'node'],
  instructions: [
    '# Game server',
    '',
    'A Node WebSocket server (`ws`). `src/rooms.ts` holds the game state and is pure: no sockets, no timers, so it',
    'is tested directly. `src/server.ts` wires sockets to rooms and runs the tick loop (20 ticks a second).',
    '',
    '- Run it: `npm install`, then `npm start` (port 7000, or `PORT`).',
    '- Check your work: `npm test` (the built-in `node --test`) must pass. Keep game rules in `rooms.ts` and test them there.',
    '',
  ].join('\n'),
  files: [
    file(
      'package.json',
      pkg(
        'game-server',
        {
          start: 'node --experimental-strip-types src/server.ts',
          test: 'node --experimental-strip-types --test test/',
        },
        { '@types/node': '24.0.10', '@types/ws': '8.18.1', ws: '8.18.3' },
      ),
    ),
    file(
      'src/rooms.ts',
      '/** Rooms and players: pure game state, advanced one tick at a time. */\nexport interface Player {\n  readonly id: string;\n  x: number;\n  y: number;\n  dx: number;\n  dy: number;\n}\n\nexport class Room {\n  readonly players = new Map<string, Player>();\n  tick = 0;\n\n  join(id: string): Player {\n    const player: Player = { id, x: 0, y: 0, dx: 0, dy: 0 };\n    this.players.set(id, player);\n    return player;\n  }\n\n  leave(id: string): void {\n    this.players.delete(id);\n  }\n\n  steer(id: string, dx: number, dy: number): void {\n    const player = this.players.get(id);\n    if (player === undefined) return;\n    player.dx = Math.sign(dx);\n    player.dy = Math.sign(dy);\n  }\n\n  step(): void {\n    this.tick += 1;\n    for (const player of this.players.values()) {\n      player.x += player.dx;\n      player.y += player.dy;\n    }\n  }\n\n  snapshot() {\n    return { tick: this.tick, players: [...this.players.values()] };\n  }\n}\n',
    ),
    file(
      'src/server.ts',
      "import { randomUUID } from 'node:crypto';\nimport { WebSocketServer } from 'ws';\nimport { Room } from './rooms.ts';\n\nconst room = new Room();\nconst server = new WebSocketServer({ port: Number(process.env.PORT ?? 7000) });\n\nserver.on('connection', (socket) => {\n  const id = randomUUID();\n  room.join(id);\n  socket.send(JSON.stringify({ type: 'welcome', id }));\n  socket.on('message', (data) => {\n    const message = JSON.parse(String(data)) as { type: string; dx?: number; dy?: number };\n    if (message.type === 'steer') room.steer(id, message.dx ?? 0, message.dy ?? 0);\n  });\n  socket.on('close', () => room.leave(id));\n});\n\nsetInterval(() => {\n  room.step();\n  const frame = JSON.stringify({ type: 'state', ...room.snapshot() });\n  for (const client of server.clients) client.send(frame);\n}, 50);\n\nconsole.log(`listening on ${String(server.options.port)}`);\n",
    ),
    file(
      'test/rooms.test.ts',
      "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { Room } from '../src/rooms.ts';\n\ntest('a steered player moves one cell a tick', () => {\n  const room = new Room();\n  room.join('a');\n  room.steer('a', 5, -2);\n  room.step();\n  room.step();\n  assert.deepEqual(room.snapshot().players[0], { id: 'a', x: 2, y: -2, dx: 1, dy: -1 });\n});\n\ntest('a player who left is gone from the snapshot', () => {\n  const room = new Room();\n  room.join('a');\n  room.leave('a');\n  assert.equal(room.snapshot().players.length, 0);\n});\n",
    ),
  ],
});

const PLUGIN = hub({
  id: HUB_STARTER_IDS.plugin,
  title: 'Plugin',
  description: 'A chat plugin with its manifest, one command and the test of its handler.',
  tags: ['plugin'],
  instructions: [
    '# Plugin',
    '',
    '`plugin.json` is the manifest: what the plugin is, what it may ask for (`permissions`) and where it plugs in',
    '(`contributes`). Nothing undeclared runs. `src/index.ts` handles the declared command; it is pure and tested.',
    '',
    '- Check your work: `npm test` must pass, and every command `src/index.ts` handles must be declared in `plugin.json`.',
    '- Ask for the fewest permissions that work; `messages.read` is shown to people as sensitive.',
    '',
  ].join('\n'),
  files: [
    file(
      'package.json',
      pkg('word-count-plugin', { test: 'node --experimental-strip-types --test test/' }, { '@types/node': '24.0.10' }),
    ),
    file(
      'plugin.json',
      json({
        manifestVersion: 1,
        id: 'example.word-count',
        version: '0.1.0',
        name: 'Word count',
        publisher: 'Example',
        description: 'Counts the words in the composer and says how many.',
        permissions: ['notify'],
        contributes: { commands: [{ id: 'count-words', title: 'Count words', icon: 'count' }] },
      }),
    ),
    file(
      'src/index.ts',
      "/** The plugin's handlers: `onCommand(id)` runs a declared command. */\nexport function countWords(text: string): number {\n  return text.trim() === '' ? 0 : text.trim().split(/\\s+/).length;\n}\n\nexport function onCommand(id: string, text: string): string | null {\n  if (id !== 'count-words') return null;\n  const words = countWords(text);\n  return `${String(words)} ${words === 1 ? 'word' : 'words'}`;\n}\n",
    ),
    file(
      'test/index.test.ts',
      "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { countWords, onCommand } from '../src/index.ts';\n\ntest('counts words, not spaces', () => {\n  assert.equal(countWords('  two   words '), 2);\n  assert.equal(countWords(''), 0);\n});\n\ntest('only the declared command answers', () => {\n  assert.equal(onCommand('count-words', 'one'), '1 word');\n  assert.equal(onCommand('other', 'one'), null);\n});\n",
    ),
  ],
});

export const HUB_STARTERS: readonly Starter[] = [WEB_APP, GAME_SERVER, PLUGIN];
