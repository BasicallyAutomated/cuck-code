/**
 * An SSH machine's command rules, in its details on the Machines page (2026-12-21). Before, the app's built-in deny list (`mkfs*`, `dd … of=/dev/*`,
 * `sudo`, `reboot`, …) held on every machine, showed nowhere and could not be changed, so formatting a USB card on the
 * owner's own node was refused by a rule nobody could find.
 *
 * Each built-in pattern is a switch, grouped by what it stops (on: refused here; off: allowed on this machine), and
 * the machine's own patterns sit under them. Every change applies at once (`PATCH /v1/machines/:id { commandRules }`,
 * the whole rules); the next command on the machine gets them. Its owner's or a server admin's (`canManage`).
 */
import { Heading, Stack, TagInput, Text, ToggleGroupList, type ToggleGroupSpec } from '@cuckcode/ui';
import { useId } from 'react';
import type { MachineCommandRulesView, MachineEntry } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { useMachineControls } from './use-machines.ts';
import { COMMAND_RULE_GROUPS, patternGroup } from './words.ts';

/** The patterns as one shown pattern each (`=rm -rf /:*` reads as `rm -rf /`, with or without more arguments). */
const shown = (pattern: string): string => pattern.replace(/^=/, '').replace(/:\*$/, '');

export function MachineCommandRules({
  machine,
  rules,
}: {
  readonly machine: MachineEntry;
  readonly rules: MachineCommandRulesView;
}) {
  const t = useCopy();
  const headingId = useId();
  const { setCommandRules } = useMachineControls(machine.id);
  const busy = setCommandRules.isPending;
  const lifted = new Set(rules.lifted);

  const groups: ToggleGroupSpec[] = COMMAND_RULE_GROUPS.map((group) => ({
    id: group,
    title: t(`machines.commandRules.group.${group}`),
    items: rules.builtIn
      .filter((pattern) => patternGroup(pattern) === group)
      .map((pattern) => ({
        id: pattern,
        label: shown(pattern),
        // Only a lifted one says so: the exceptions stand out among a list that is refused by default.
        ...(lifted.has(pattern) ? { description: t('machines.commandRules.off') } : {}),
        checked: !lifted.has(pattern),
        disabled: busy,
      })),
  })).filter((group) => group.items.length > 0);

  return (
    <Stack gap="3" as="section" aria-labelledby={headingId}>
      <Stack gap="1">
        <Heading level={3} size="sm" id={headingId}>
          {t('machines.commandRules.title')}
        </Heading>
        <Text size="sm" tone="subtle">
          {t('machines.commandRules.note', { machine: machine.name })}
        </Text>
      </Stack>
      <ToggleGroupList
        groups={groups}
        headingLevel={4}
        onToggle={(_group, pattern, refused) => {
          const next = refused ? rules.lifted.filter((one) => one !== pattern) : [...rules.lifted, pattern];
          setCommandRules.mutate({ lifted: next, deny: rules.deny });
        }}
      />
      <TagInput
        label={t('machines.commandRules.own')}
        description={t('machines.commandRules.ownHint')}
        placeholder={t('machines.commandRules.ownPlaceholder')}
        value={rules.deny}
        max={100}
        disabled={busy}
        onChange={(deny) => {
          setCommandRules.mutate({ lifted: rules.lifted, deny });
        }}
      />
    </Stack>
  );
}
