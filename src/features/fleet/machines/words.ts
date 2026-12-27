/**
 * The Machines panel's sentences from the server's codes: a level, why the caller holds it, the pairing
 * command (with the brand's command-line name, never a literal one) and an expiry time.
 */
import { brand } from '#brand';
import type { MachineAccessLevel, MachineLevelReason } from '../../../api/contract/index.ts';
import { LOCALE, t, type CopyText } from '../../../copy/index.ts';
import { kebab } from '../../../lib/kebab.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });

/** The command people type: a brand's `app.cli.command`, else its slug (brand/derive.ts `cliNamesOf`'s rule). */
export const cliCommand = (app: { readonly name: string; readonly cli?: { readonly command: string } }): string =>
  app.cli?.command ?? kebab(app.name);

export const levelText = (level: MachineAccessLevel): CopyText => t(`machines.level.${level}`);

export const reasonText = (reason: MachineLevelReason): CopyText => t(`machines.reason.${reason}`);

/** What to run on the machine to pair it. */
export const pairCommand = (code: string): CopyText =>
  t('machines.pair.command', { command: cliCommand(brand.app), code });

export const expiresText = (iso: string): CopyText =>
  t('machines.pair.expires', { time: timeFormat.format(new Date(iso)) });

/** What a machine command rule stops (./MachineCommandRules.tsx groups the built-in deny patterns by it). */
export type CommandRuleGroup = 'root' | 'wipe' | 'disk' | 'power' | 'pipe' | 'other';
export const COMMAND_RULE_GROUPS: readonly CommandRuleGroup[] = ['root', 'wipe', 'disk', 'power', 'pipe', 'other'];

/** What a built-in pattern stops, by its command (a pattern added to the list later lands in `other`). */
export function patternGroup(pattern: string): CommandRuleGroup {
  const command = pattern.replace(/^=/, '').split(/[\s:*]/)[0] ?? '';
  if (['sudo', 'su', 'doas', 'pkexec'].includes(command)) return 'root';
  if (command === 'rm') return 'wipe';
  if (command === 'mkfs' || command === 'dd') return 'disk';
  if (['shutdown', 'reboot', 'halt', 'poweroff'].includes(command)) return 'power';
  if (command === 'curl' || command === 'wget') return 'pipe';
  return 'other';
}
