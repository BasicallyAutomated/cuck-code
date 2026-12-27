/**
 * verify-co-editing's helpers (./verify-co-editing.ts): a failed claim is `CheckFailed` (what a mutant must cause),
 * anything else is a crash; each check runs in a fresh world (./verify-world.ts) that is removed after.
 */
import { FILE, PROJECT, makeWorld, type World, type WorldOptions } from './verify-world.ts';

export class CheckFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckFailed';
  }
}

export function expect(ok: boolean, message: string): void {
  if (!ok) throw new CheckFailed(message);
}

export async function refused(work: Promise<unknown>, code: string, what: string): Promise<void> {
  try {
    await work;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const got = (error as { readonly code?: unknown }).code;
    expect(got === code, `${what}: refused as ${String(got)} (${message}), not ${code}`);
    return;
  }
  throw new CheckFailed(`${what}: was not refused`);
}

/** A step the check needs to succeed: a refusal fails the check (it is the behaviour under test), never crashes it. */
export async function must<T>(work: Promise<T>, what: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (typeof (error as { readonly code?: unknown }).code === 'string') {
      throw new CheckFailed(`${what}: refused (${error instanceof Error ? error.message : String(error)})`);
    }
    throw error;
  }
}

export async function withWorld(options: WorldOptions, body: (world: World) => Promise<void>): Promise<void> {
  const world = await makeWorld(options);
  try {
    await body(world);
  } finally {
    await world.dispose();
  }
}

export const settled = (world: World): Promise<void> =>
  world.service.get(PROJECT, FILE)?.settled() ?? Promise.resolve();
