/**
 * The ⌘K command palette's content (its own lazy chunk, loaded the first time it opens). Groups, in order:
 *  - "Go to": every nav feature's derived command (APP_FEATURES.commands), the person is offered (a feature's
 *    `nav.shown`: no "Go to Machines", nor any Machines command, for someone who is not one of this app's admins);
 *  - "Actions": commands features declare, then the shell's (new chat, theme, settings, shortcuts, help, feedback,
 *    what's new, sign out);
 *  - one group per search source (features' manifest `search`, then the shell's example, conversations), asked
 *    after a short pause in typing, with the previous search aborted.
 * Static items match by the palette's fuzzy filter; search results are listed as their source found them.
 * A highlighted item that navigates (a "Go to" tab, a search result) prefetches its destination once the highlight
 * rests (useHighlightIntent), as a link does when the pointer rests on it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { useCopy } from '../../../copy/index.ts';
import { useNamingStyle, useStyledCopy } from '../../personalize/naming-style.ts';
import { registryPaletteItems } from './registry-items.ts';
import { commands as commandRegistry } from '@cuckcode/ui/commands';
import { useThemePreference, useThemeServices } from '../../../theme/index.ts';
import {
  CommandPalette,
  matchCommand,
  type CommandPaletteGroup,
  type CommandPaletteItem,
  type IconName,
} from '@cuckcode/ui';
import { commandTitle, shownTo, type AppCommand } from '../../features/derive.ts';
import type { CommandAction } from '../../features/manifest.ts';
import { APP_FEATURES } from '../../features/registry.ts';
import { useFeedbackDialog, useHelpPanel, useWhatsNewDialog } from '../../help/overlays.ts';
import { useHighlightIntent } from '../../prefetch/intent.ts';
import { paths } from '../../route-paths.ts';
import { useServices } from '../../services.ts';
import { useAccountAccess } from '../account/account-access.ts';
import { useSettingsDialog } from '../settings-dialog.ts';
import { openOverlay } from './palette-state.ts';
import { SHELL_SHORTCUT_IDS } from './shortcuts.ts';
import { usePluginPaletteCommands } from './plugin-commands.ts';
import { runSearch, searchSourcesFor, type SourceResults } from './sources.ts';
import { useShortcutRegistry } from '../shortcuts.ts';

/** Wait this long after the last keystroke before asking the search sources. */
export const SEARCH_DEBOUNCE_MS = 150;

const SOURCES = searchSourcesFor(APP_FEATURES.ids, APP_FEATURES.searchSources);
const NOTHING_FOUND: readonly SourceResults[] = [];

/** What an item does when chosen: a route, or one of the shell's actions. */
type ItemRun = CommandAction | { readonly kind: 'run'; readonly run: () => void };

interface ShellAction {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly keywords: string;
  readonly shortcut?: string;
  readonly run: () => void;
}

function keywordsOf(text: string): readonly string[] {
  return text.split(/\s+/u).filter(Boolean);
}

export interface CommandPaletteDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CommandPaletteDialog({ open, onOpenChange }: CommandPaletteDialogProps) {
  const t = useCopy();
  const ts = useStyledCopy();
  const style = useNamingStyle();
  const navigate = useNavigate();
  const { api, platform } = useServices();
  const { theme } = useThemeServices();
  const preference = useThemePreference();
  const { show: showSettings } = useSettingsDialog();
  const registry = useShortcutRegistry();
  const helpPanel = useHelpPanel();
  const feedback = useFeedbackDialog();
  const whatsNew = useWhatsNewDialog();
  const pluginCommands = usePluginPaletteCommands();
  const [query, setQuery] = useState('');
  // What the sources found, and for which query (results of an older query are never shown for a newer one).
  const [answer, setAnswer] = useState<{ readonly query: string; readonly results: readonly SourceResults[] }>({
    query: '',
    results: [],
  });

  // Ask the sources after a pause in typing; a newer query (or closing) aborts the older search.
  const trimmed = query.trim();
  const asking = open && trimmed !== '' && SOURCES.length > 0;
  useEffect(() => {
    if (!asking) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void runSearch(SOURCES, trimmed, controller.signal, api).then((results) => {
        if (!controller.signal.aborted) setAnswer({ query: trimmed, results });
      });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [asking, trimmed, api]);
  const found = asking && answer.query === trimmed ? answer.results : NOTHING_FOUND;
  const searching = asking && answer.query !== trimmed;

  const actions = useMemo<readonly ShellAction[]>(() => {
    const list: ShellAction[] = [];
    if (APP_FEATURES.ids.includes('chat')) {
      list.push({
        id: 'shell.newChat',
        title: t('shell.palette.actions.newChat'),
        icon: 'newChat',
        keywords: t('shell.palette.keywords.newChat'),
        run: () => void navigate(paths.route('chat')),
      });
    }
    const dark = (preference === 'system' ? platform.systemTheme() : preference) === 'dark';
    list.push(
      {
        id: 'shell.theme',
        title: dark ? t('shell.palette.actions.themeLight') : t('shell.palette.actions.themeDark'),
        icon: dark ? 'sun' : 'moon',
        keywords: t('shell.palette.keywords.theme'),
        run: () => void theme.setPreference(dark ? 'light' : 'dark'),
      },
      {
        id: 'shell.settings',
        title: t('shell.palette.actions.settings'),
        icon: 'settings',
        keywords: t('shell.palette.keywords.settings'),
        run: () => {
          showSettings();
        },
      },
      {
        id: 'shell.shortcuts',
        title: t('shell.palette.actions.shortcuts'),
        icon: 'keyboard',
        keywords: t('shell.palette.keywords.shortcuts'),
        ...(registry.chordsFor(SHELL_SHORTCUT_IDS.help)[0] === undefined
          ? {}
          : { shortcut: registry.chordsFor(SHELL_SHORTCUT_IDS.help)[0] }),
        run: () => {
          openOverlay('shortcuts');
        },
      },
    );
    // Help (capability group `help`): its overlays open over the page once the palette closes.
    if (CAPABILITIES.help.center) {
      list.push({
        id: 'help.center',
        title: t('help.palette.helpCenter'),
        icon: 'help',
        keywords: t('help.palette.keywords.helpCenter'),
        run: () => {
          helpPanel.show();
        },
      });
    }
    if (CAPABILITIES.help.feedback) {
      list.push({
        id: 'help.feedback',
        title: t('help.palette.feedback'),
        icon: 'feedback',
        keywords: t('help.palette.keywords.feedback'),
        run: () => {
          feedback.show();
        },
      });
    }
    if (CAPABILITIES.help.whatsNew) {
      list.push({
        id: 'help.whatsNew',
        title: t('help.palette.whatsNew'),
        icon: 'whatsNew',
        keywords: t('help.palette.keywords.whatsNew'),
        run: whatsNew.show,
      });
    }
    return list;
  }, [t, navigate, theme, preference, platform, showSettings, registry, helpPanel, feedback, whatsNew.show]);

  const access = useAccountAccess();
  const { groups, runs, searchedIds } = useMemo(() => {
    const map = new Map<string, ItemRun>();
    const offered = shownTo(APP_FEATURES.commands, access);
    const fromCommand = (command: AppCommand): CommandPaletteItem => {
      map.set(command.id, command.action);
      return {
        id: command.id,
        title: commandTitle(command.title),
        icon: command.icon,
        ...(command.keywordsKey === undefined ? {} : { keywords: keywordsOf(t(command.keywordsKey)) }),
      };
    };
    const goTo = offered.filter((command) => 'goTo' in command.title).map(fromCommand);
    const declared = offered.filter((command) => !('goTo' in command.title)).map(fromCommand);
    const shell = actions.map((action): CommandPaletteItem => {
      map.set(action.id, { kind: 'run', run: action.run });
      return {
        id: action.id,
        title: action.title,
        icon: action.icon,
        keywords: keywordsOf(action.keywords),
        ...(action.shortcut === undefined ? {} : { shortcut: action.shortcut }),
      };
    });
    const searched = found.map(({ source, results }): CommandPaletteGroup => ({
      id: source.id,
      label: t(source.titleKey),
      items: results.map((result) => {
        const id = `${source.id}:${result.id}`;
        map.set(id, result.action);
        return {
          id,
          title: result.title,
          ...(result.hint === undefined ? {} : { hint: result.hint }),
          ...(result.icon === undefined ? {} : { icon: result.icon }),
        };
      }),
    }));
    const registered = registryPaletteItems(commandRegistry, style, ts).map((entry): CommandPaletteItem => {
      map.set(entry.item.id, {
        kind: 'run',
        run: () => {
          void commandRegistry.run({ id: entry.commandId, alias: null, text: '', surface: 'palette' });
        },
      });
      return entry.item;
    });
    const plugins = pluginCommands.map((command): CommandPaletteItem => {
      map.set(command.id, { kind: 'run', run: command.run });
      return { id: command.id, title: command.title, icon: command.icon, keywords: command.keywords };
    });
    const all: readonly CommandPaletteGroup[] = [
      { id: 'goTo', label: t('shell.palette.groups.goTo'), items: goTo },
      { id: 'actions', label: t('shell.palette.groups.actions'), items: [...declared, ...shell] },
      ...(registered.length === 0
        ? []
        : [{ id: 'commands', label: t('shell.palette.groups.commands'), items: registered }]),
      ...(plugins.length === 0 ? [] : [{ id: 'plugins', label: t('plugins.paletteGroup'), items: plugins }]),
      ...searched,
    ];
    return {
      groups: all,
      runs: map,
      // Search results already match (their source decided); everything else takes the palette's fuzzy match.
      searchedIds: new Set(searched.flatMap((group) => group.items.map((item) => item.id))),
    };
  }, [actions, found, t, ts, style, pluginCommands, access]);

  const filter = useCallback(
    (item: CommandPaletteItem, typed: string) => searchedIds.has(item.id) || matchCommand(item, typed),
    [searchedIds],
  );

  const highlightIntent = useHighlightIntent();
  const onHighlight = useCallback(
    (item: CommandPaletteItem | null) => {
      const run = item === null ? undefined : runs.get(item.id);
      highlightIntent(run?.kind === 'navigate' ? run.to : null);
    },
    [highlightIntent, runs],
  );

  const onSelect = useCallback(
    (item: CommandPaletteItem) => {
      const run = runs.get(item.id);
      if (run === undefined) return;
      if (run.kind === 'navigate') void navigate(run.to);
      else run.run();
    },
    [navigate, runs],
  );

  return (
    <CommandPalette
      open={open}
      onOpenChange={onOpenChange}
      label={t('shell.palette.label')}
      placeholder={t('shell.palette.placeholder')}
      groups={groups}
      query={query}
      onQueryChange={setQuery}
      filter={filter}
      loading={searching}
      onHighlight={onHighlight}
      onSelect={onSelect}
    />
  );
}

export default CommandPaletteDialog;
