/**
 * Stand-in pictures for the attachment specimens: small abstract landscapes painted on a canvas from the brand's
 * own colour tokens (read at runtime, so no colour value lives here and a rebrand repaints them), returned as
 * data: URLs, which the CSP allows for images. In the app these would be blob: URLs from the media proxy.
 */
import { useState } from 'react';

const WIDTH = 320;
const HEIGHT = 240;
/** Token pairs (sky, land) for each picture. */
const PALETTES = [
  ['--color-chart-1', '--color-chart-2'],
  ['--color-chart-3', '--color-chart-1'],
  ['--color-chart-2', '--color-chart-4'],
  ['--color-chart-4', '--color-chart-3'],
  ['--color-chart-5', '--color-chart-2'],
] as const;

/**
 * A colour token resolved to a concrete colour: tokens hold `light-dark(…)`, which only CSS resolves, so a probe
 * element takes the token as its colour and the computed value (rgb) is what the canvas gets.
 */
function token(probe: HTMLElement, name: string): string {
  probe.style.color = `var(${name})`;
  return getComputedStyle(probe).color;
}

function paint(index: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d');
  if (context === null) return '';
  const probe = document.createElement('span');
  document.body.append(probe);
  const [sky, land] = PALETTES[index % PALETTES.length] ?? PALETTES[0];
  const gradient = context.createLinearGradient(0, 0, 0, HEIGHT);
  gradient.addColorStop(0, token(probe, '--color-surface-raised'));
  gradient.addColorStop(1, token(probe, sky));
  context.fillStyle = gradient;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  // A sun, and two hills whose height varies with the picture.
  context.fillStyle = token(probe, '--color-accent-subtle');
  context.beginPath();
  context.arc(WIDTH * (0.25 + 0.12 * index), HEIGHT * 0.32, HEIGHT * 0.12, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = token(probe, land);
  context.beginPath();
  context.moveTo(0, HEIGHT);
  context.quadraticCurveTo(WIDTH * 0.3, HEIGHT * (0.45 + 0.05 * index), WIDTH * 0.65, HEIGHT * 0.75);
  context.quadraticCurveTo(WIDTH * 0.85, HEIGHT * 0.6, WIDTH, HEIGHT * 0.7);
  context.lineTo(WIDTH, HEIGHT);
  context.closePath();
  context.fill();
  probe.remove();
  return canvas.toDataURL('image/png');
}

/** `count` pictures, painted once per mount. */
export function useSampleImages(count: number): readonly string[] {
  const [images] = useState(() => Array.from({ length: count }, (_, index) => paint(index)));
  return images;
}
