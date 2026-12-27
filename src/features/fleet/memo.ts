/**
 * The board's re-render guards (P7). /v1/fleet answers the whole board every poll; TanStack Query keeps each part's
 * object when its value is the same (structural sharing), so a part that compares only the fields it shows, by
 * identity, re-renders when one of them really changed: the live memory gauge every poll, the jobs list when a job
 * starts or ends, the controls when a setting changes.
 */
import type { FleetData, FleetMachine } from '../../api/contract/index.ts';

/** The board without `generatedAt` (a new timestamp every poll, read by nothing on the page). */
export type FleetBoard = Omit<FleetData, 'generatedAt'>;

/** Drops `generatedAt` (the query's `select`), so an unchanged board is the same object poll after poll. */
export function boardOf(data: FleetData): FleetBoard {
  const { generatedAt: _generatedAt, ...board } = data;
  return board;
}

/** A memo comparator for `{ machine, …rest }` props: the named fields of the machine and every other prop, by identity. */
export function sameMachineFields<P extends { readonly machine: FleetMachine }>(
  ...fields: readonly (keyof FleetMachine)[]
): (a: Readonly<P>, b: Readonly<P>) => boolean {
  return (a, b) => {
    for (const key of Object.keys(a) as (keyof P)[]) {
      if (key === 'machine') continue;
      if (!Object.is(a[key], b[key])) return false;
    }
    return fields.every((field) => Object.is(a.machine[field], b.machine[field]));
  };
}

/** Whether two machine lists name the same machines in the same order (what a list of names shows). */
export function sameNames(a: readonly FleetMachine[], b: readonly FleetMachine[]): boolean {
  return (
    a.length === b.length &&
    a.every((machine, index) => machine.id === b[index]?.id && machine.label === b[index].label)
  );
}
