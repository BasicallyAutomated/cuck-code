/**
 * The import form's blocks step (A2d.3; DESIGN.md § Legacy project import, step 2 "Blocks first"): before the job
 * starts, the person chooses what the projects are kept from — AI vendors, web search, domains, package registries.
 * The server saves the choice as each project's own blocks before it fetches a file, so it is in force for every AI
 * step of the import and after (changed later on the project's Data trail). One column on a phone and a desktop.
 */
import { Card, Checkbox, CheckboxGroup, Heading, Stack, Text, TextField } from '@cuckcode/ui';
import { AI_VENDOR_IDS, type AiVendorId } from '../../../../api/contract/index.ts';
import { formatCount } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { blocksOf, type BlocksDraft } from './blocks.ts';

export function BlocksStep({
  draft,
  onChange,
  disabled,
}: {
  readonly draft: BlocksDraft;
  readonly onChange: (patch: Partial<BlocksDraft>) => void;
  readonly disabled: boolean;
}) {
  const t = useCopy();
  const outcome = blocksOf(draft);
  return (
    <Card label={t('code.imports.blocks.title')}>
      <Stack gap="3">
        <Heading level={2} size="sm">
          {t('code.imports.blocks.title')}
        </Heading>
        <Text tone="muted">{t('code.imports.blocks.intro')}</Text>
        <CheckboxGroup<AiVendorId>
          id="import-blocks-vendors"
          label={t('code.imports.blocks.vendors')}
          description={t('code.imports.blocks.vendorsDescription')}
          columns={2}
          disabled={disabled}
          value={draft.vendors}
          onChange={(vendors) => {
            onChange({ vendors });
          }}
          groups={[
            {
              id: 'vendors',
              options: AI_VENDOR_IDS.map((vendor) => ({
                value: vendor,
                label: t(`code.dataTrail.vendors.${vendor}`),
              })),
            },
          ]}
        />
        <Checkbox
          id="import-blocks-web"
          label={t('code.imports.blocks.webSearch')}
          disabled={disabled}
          checked={draft.webSearch}
          onChange={(webSearch) => {
            onChange({ webSearch });
          }}
        />
        <TextField
          id="import-blocks-domains"
          label={t('code.imports.blocks.domains')}
          description={t('code.imports.blocks.domainsDescription')}
          disabled={disabled}
          value={draft.domains}
          autoComplete="off"
          onChange={(domains) => {
            onChange({ domains });
          }}
          {...(outcome.badDomain === null
            ? {}
            : { error: t('code.imports.blocks.domainsInvalid', { value: outcome.badDomain }) })}
        />
        <Checkbox
          id="import-blocks-every-registry"
          label={t('code.imports.blocks.everyRegistry')}
          disabled={disabled}
          checked={draft.everyRegistry}
          onChange={(everyRegistry) => {
            onChange({ everyRegistry });
          }}
        />
        {draft.everyRegistry ? null : (
          <TextField
            id="import-blocks-registries"
            label={t('code.imports.blocks.registries')}
            description={t('code.imports.blocks.registriesDescription')}
            disabled={disabled}
            value={draft.registries}
            autoComplete="off"
            onChange={(registries) => {
              onChange({ registries });
            }}
            {...(outcome.badRegistry === null
              ? {}
              : { error: t('code.imports.blocks.registriesInvalid', { value: outcome.badRegistry }) })}
          />
        )}
        <Text size="sm" tone="muted">
          {outcome.blocks.length === 0
            ? t('code.imports.blocks.none')
            : t('code.imports.blocks.summary', { count: formatCount(outcome.blocks.length) })}
        </Text>
      </Stack>
    </Card>
  );
}
