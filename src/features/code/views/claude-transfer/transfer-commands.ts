/** The CLI lines "Transfer from Claude Code" shows: machine strings (what the person types), never translated. */
import { brand } from '#brand';

const CLI = {
  transfer: [brand.app.cli.command, 'transfer', '.'],
  export: [brand.app.cli.command, 'transfer', 'export', '.', '--out', 'claude-transfer.zip'],
} as const;

export const TRANSFER_COMMAND = CLI.transfer.join(' ');
export const EXPORT_COMMAND = CLI.export.join(' ');
