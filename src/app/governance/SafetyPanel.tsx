/**
 * Admin › Governance › Safety (A4b.8): the policy (what each finding does) with its edit dialog, when the offline
 * advisory database was imported, and the recent scans with their findings. A finding names a place and a rule, never
 * the secret. Four states through StateView.
 */
import { useCallback, useState } from 'react';
import type { SafetyScan, SafetyScansPage } from '../../api/contract/index.ts';
import { formatCount, formatDate, pluralForm, toAsyncState } from '../shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import {
  Badge,
  Button,
  DescriptionList,
  Disclosure,
  Inline,
  Stack,
  StateView,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Text,
} from '@cuckcode/ui';
import { PolicyDialog } from './PolicyDialog.tsx';
import { CLASSES, findingText, severityText } from './safety-text.ts';
import { useSafety } from './use-governance.ts';

const VERDICT_TONE = { pass: 'success', warn: 'warning', block: 'danger' } as const;

function ScanRow({ scan }: { readonly scan: SafetyScan }) {
  const t = useCopy();
  return (
    <TableRow>
      <TableCell header>{formatDate(scan.at)}</TableCell>
      <TableCell>{t(`governance.safety.trigger.${scan.trigger}`)}</TableCell>
      <TableCell>
        <Badge tone={VERDICT_TONE[scan.verdict]}>{t(`governance.safety.verdict.${scan.verdict}`)}</Badge>
      </TableCell>
      <TableCell>
        {scan.findings.length === 0 ? (
          t(`governance.safety.findingsCount.${pluralForm(0)}`, { count: formatCount(0) })
        ) : (
          <Disclosure
            showLabel={t('governance.safety.showFindings')}
            hideLabel={t('governance.safety.hideFindings')}
            lazy
          >
            <Stack gap="1" as="ul">
              {scan.findings.map((finding, index) => (
                <li key={`${finding.kind}-${String(index)}`}>
                  <Text size="sm" tone={finding.action === 'block' ? 'danger' : 'default'}>
                    {t(`governance.safety.action.${finding.action}`)}: {findingText(t, finding)}
                  </Text>
                </li>
              ))}
            </Stack>
          </Disclosure>
        )}
      </TableCell>
      <TableCell>
        {t('governance.safety.scannedText', {
          files: formatCount(scan.filesScanned),
          packages: formatCount(scan.packagesScanned),
        })}
      </TableCell>
    </TableRow>
  );
}

function Page({ page, onEdit }: { readonly page: SafetyScansPage; readonly onEdit: () => void }) {
  const t = useCopy();
  return (
    <Stack gap="4">
      <Text size="sm" tone={page.advisoryDbAt === null ? 'warning' : 'subtle'}>
        {page.advisoryDbAt === null
          ? t('governance.safety.noAdvisoryDb')
          : t('governance.safety.advisoryDb', { date: formatDate(page.advisoryDbAt) })}
      </Text>
      <Stack gap="2">
        <Text weight="semibold">{t('governance.safety.policyTitle')}</Text>
        <DescriptionList
          label={t('governance.safety.policyLabel')}
          layout="properties"
          items={[
            {
              id: 'secrets',
              term: t('governance.safety.secrets'),
              details: t(`governance.safety.action.${page.policy.secrets}`),
            },
            {
              id: 'block',
              term: t('governance.safety.advisoryBlockAt'),
              details: severityText(t, page.policy.advisoryBlockAt),
            },
            {
              id: 'warn',
              term: t('governance.safety.advisoryWarnAt'),
              details: severityText(t, page.policy.advisoryWarnAt),
            },
            ...CLASSES.map((licenceClass) => ({
              id: licenceClass,
              term: t(`governance.safety.licence.${licenceClass}`),
              details: t(`governance.safety.action.${page.policy.licences[licenceClass]}`),
            })),
          ]}
        />
        <Inline gap="2">
          <Button size="sm" variant="secondary" onClick={onEdit}>
            {t('governance.safety.editPolicy')}
          </Button>
        </Inline>
      </Stack>
      {page.scans.length === 0 ? (
        <Text size="sm" tone="subtle">
          {t('governance.safety.empty.description')}
        </Text>
      ) : (
        <Table label={t('governance.safety.scansLabel')}>
          <TableHead>
            <TableRow>
              <TableCell>{t('governance.safety.columns.when')}</TableCell>
              <TableCell>{t('governance.safety.columns.trigger')}</TableCell>
              <TableCell>{t('governance.safety.columns.verdict')}</TableCell>
              <TableCell>{t('governance.safety.columns.findings')}</TableCell>
              <TableCell>{t('governance.safety.columns.scanned')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {page.scans.map((scan) => (
              <ScanRow key={scan.id} scan={scan} />
            ))}
          </TableBody>
        </Table>
      )}
    </Stack>
  );
}

export function SafetyPanel() {
  const t = useCopy();
  const query = useSafety();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const [editing, setEditing] = useState(false);
  const edit = () => {
    setEditing(true);
  };
  return (
    <Stack gap="4">
      <Text>{t('governance.safety.intro')}</Text>
      <StateView<SafetyScansPage>
        state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
        label={t('governance.safety.regionLabel')}
        errorTitle={t('governance.safety.errorTitle')}
        isEmpty={(page) => page.scans.length === 0 && page.advisoryDbAt === null}
        empty={{
          illustration: 'empty',
          title: t('governance.safety.empty.title'),
          description: t('governance.safety.empty.description'),
          action: (
            <Button size="sm" variant="secondary" onClick={edit}>
              {t('governance.safety.editPolicy')}
            </Button>
          ),
        }}
      >
        {(page) => <Page page={page} onEdit={edit} />}
      </StateView>
      {editing && query.data !== undefined ? (
        <PolicyDialog
          policy={query.data.policy}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </Stack>
  );
}
