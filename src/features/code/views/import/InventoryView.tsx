/**
 * One imported project's inventory (A2d.5): what it is, read from its files with no AI — languages, frameworks,
 * commands, entry points, size, git activity, CI and Docker files, environment variable names, the licence, and other
 * agents' files. A DescriptionList, stacked: one column on a phone, term beside details on a wide screen.
 */
import { DescriptionList, formatBytes, Text, type DescriptionItem } from '@cuckcode/ui';
import type { ReactNode } from 'react';
import type { CodeImportInventory } from '../../../../api/contract/index.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';

export function InventoryView({ name, inventory }: { readonly name: string; readonly inventory: CodeImportInventory }) {
  const t = useCopy();
  const none = (
    <Text tone="muted" size="sm">
      {t('code.imports.inventory.none')}
    </Text>
  );
  const list = (values: readonly string[]): ReactNode =>
    values.length === 0 ? (
      none
    ) : (
      <Text size="sm" mono>
        {values.join(', ')}
      </Text>
    );
  const git = inventory.git;
  const items: DescriptionItem[] = [
    {
      id: 'languages',
      term: t('code.imports.inventory.languages'),
      details: list(
        inventory.languages.map((language) =>
          t('code.imports.inventory.language', { name: language.name, files: formatCount(language.files) }),
        ),
      ),
    },
    {
      id: 'frameworks',
      term: t('code.imports.inventory.frameworks'),
      details: list(inventory.frameworks.map((framework) => framework.name)),
    },
    {
      id: 'commands',
      term: t('code.imports.inventory.commands'),
      details: list(inventory.commands.map((command) => command.command)),
    },
    { id: 'entry', term: t('code.imports.inventory.entryPoints'), details: list(inventory.entryPoints) },
    {
      id: 'size',
      term: t('code.imports.inventory.size'),
      details: (
        <Text size="sm">
          {t('code.imports.inventory.sizeText', {
            files: formatCount(inventory.size.files),
            bytes: formatBytes(inventory.size.bytes),
            lines: formatCount(inventory.size.lines),
          })}
        </Text>
      ),
    },
    {
      id: 'git',
      term: t('code.imports.inventory.git'),
      details:
        git === null ? (
          none
        ) : (
          <Text size="sm">
            {t('code.imports.inventory.gitText', {
              commits: formatCount(git.commits),
              branches: formatCount(git.branches),
            })}
          </Text>
        ),
    },
    {
      id: 'contributors',
      term: t('code.imports.inventory.contributors'),
      details: list(
        (git?.contributors ?? []).map((person) =>
          t('code.imports.inventory.contributor', { name: person.name, commits: formatCount(person.commits) }),
        ),
      ),
    },
    { id: 'ci', term: t('code.imports.inventory.ci'), details: list(inventory.ci) },
    { id: 'docker', term: t('code.imports.inventory.docker'), details: list(inventory.docker) },
    {
      id: 'env',
      term: t('code.imports.inventory.env'),
      details: (
        <>
          {list(inventory.envVarNames.map((entry) => entry.name))}
          <Text size="sm" tone="muted">
            {t('code.imports.inventory.envNote')}
          </Text>
        </>
      ),
    },
    {
      id: 'licence',
      term: t('code.imports.inventory.licence'),
      details: (
        <Text size="sm">
          {inventory.licence.spdx ?? inventory.licence.declared ?? t('code.imports.inventory.unknownLicence')}
        </Text>
      ),
    },
    {
      id: 'tools',
      term: t('code.imports.inventory.otherTools'),
      details: list(
        inventory.otherTools.map((entry) => t('code.imports.inventory.tool', { path: entry.path, tool: entry.tool })),
      ),
    },
  ];
  return <DescriptionList layout="columns" label={t('code.imports.inventory.label', { name })} items={items} />;
}
