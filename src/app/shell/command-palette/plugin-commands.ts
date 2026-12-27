/**
 * The palette's "Plugins" group (capability `plugins.runtime`): every command a loaded plugin declares, each running
 * its plugin's handler. Chosen once at module scope from the switch, so with plugins off the palette's chunk carries
 * none of the runtime.
 */
import { useMemo } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { t } from '../../../copy/index.ts';
import type { IconName } from '@cuckcode/ui';
import { usePluginExtensions, useRunContribution } from '../../plugins/index.ts';

export interface PaletteCommand {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  /** The plugin's name: matched too, so "quick note" finds its commands. */
  readonly keywords: readonly string[];
  readonly run: () => void;
}

const NONE: readonly PaletteCommand[] = [];

export const usePluginPaletteCommands: () => readonly PaletteCommand[] = CAPABILITIES.plugins.runtime
  ? () => {
      const { commands } = usePluginExtensions();
      const run = useRunContribution();
      return useMemo(
        () =>
          commands.map((command) => ({
            id: `plugin:${command.key}`,
            title: t('plugins.data', { value: command.title }),
            icon: command.icon,
            keywords: command.pluginName.split(/\s+/u).filter(Boolean),
            run: () => {
              run(command, 'command');
            },
          })),
        [commands, run],
      );
    }
  : () => NONE;
