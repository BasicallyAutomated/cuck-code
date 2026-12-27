/** The SSH targets panel's words for the codes the server sends (levels, reasons), from its catalog. */
import type { SshAccessLevel, SshLevelReason } from '../../../../api/contract/index.ts';
import { t, type CopyText } from '../../../../copy/index.ts';

export const levelText = (level: SshAccessLevel): CopyText => t(`sshTargets.level.${level}`);

export const reasonText = (reason: SshLevelReason): CopyText => t(`sshTargets.reason.${reason}`);

/** Read commands as typed (comma separated), trimmed, without blanks or repeats. */
export const parseReads = (text: string): readonly string[] => [
  ...new Set(
    text
      .split(',')
      .map((part) => part.trim().replace(/\s+/g, ' '))
      .filter((part) => part !== ''),
  ),
];
