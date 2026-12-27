/**
 * The fixture site of ../verify-browser-egress.test.ts: a page that loads a Google Fonts stylesheet (and so a font from
 * fonts.gstatic.com) and three.js as a module from unpkg, with a button, an input, a tiny canvas game driven by the
 * arrow keys and Space, a button that logs an error, and two requests it must NOT get: a host on no list
 * (example.com) and a POST to an asset host (unpkg.com).
 */
export const BROWSER_SITE = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Browser fixture</title>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Press+Start+2P&display=block" />
    <style>
      body { font-family: 'Press Start 2P', monospace; }
    </style>
  </head>
  <body>
    <h1>Fixture</h1>
    <button id="go">Count</button> <span id="count">0</span>
    <input id="name" placeholder="name" /> <span id="echo"></span>
    <button id="boom">Break</button>
    <canvas id="game" width="200" height="100"></canvas>
    <script type="module">
      import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
      window.__three = THREE.REVISION;
    </script>
    <script>
      let count = 0;
      document.getElementById('go').addEventListener('click', () => {
        count += 1;
        document.getElementById('count').textContent = String(count);
      });
      document.getElementById('name').addEventListener('input', (event) => {
        document.getElementById('echo').textContent = event.target.value;
      });
      document.getElementById('boom').addEventListener('click', () => {
        console.error('boom from the fixture');
      });
      const game = { x: 10, held: false, keys: [] };
      window.__game = game;
      addEventListener('keydown', (event) => {
        game.keys.push(event.key);
        if (event.key === 'ArrowRight') game.x += 10;
        if (event.key === ' ') game.held = true;
      });
      addEventListener('keyup', (event) => {
        if (event.key === ' ') game.held = false;
      });
      const ctx = document.getElementById('game').getContext('2d');
      (function draw() {
        ctx.clearRect(0, 0, 200, 100);
        ctx.fillRect(game.x, 40, 20, 20);
        requestAnimationFrame(draw);
      })();
      fetch('https://example.com/').catch(() => undefined);
      fetch('https://unpkg.com/', { method: 'POST', body: 'x' }).catch(() => undefined);
    </script>
  </body>
</html>
`;

/** What the page loaded and did, read in the page (the font's load status, three.js's revision, the widgets, the game). */
export const PAGE_STATE = `({
  fonts: [...document.fonts].filter((face) => face.family.includes('Press Start 2P')).map((face) => face.status),
  three: window.__three ?? null,
  count: document.getElementById('count').textContent,
  echo: document.getElementById('echo').textContent,
  game: { x: window.__game.x, held: window.__game.held, keys: window.__game.keys.slice(-20) },
})`;
