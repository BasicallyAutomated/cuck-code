/**
 * The "Finance" gallery section, made by pnpm new:component --section finance: the finance kit (packages/ui/src/Finance) with
 * sample data (gallery copy, so the pseudo-locale marks it): amounts, categories, budgets, accounts, goals, recurring
 * payments, transactions, a split and a column mapping.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useRef, useState } from 'react';
import { t, type CopyText } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  AccountCard,
  BudgetMeter,
  CATEGORY_ICONS,
  CategoryBadge,
  CategoryIcon,
  ColumnMapper,
  FilterBar,
  GoalCard,
  Grid,
  Inline,
  MoneyText,
  RecurringRow,
  RowList,
  SplitEditor,
  Stack,
  Text,
  TransactionPayee,
  TransactionTable,
  type CategoryData,
  type NumberRange,
  type SplitDraft,
  type TransactionRowData,
} from '@cuckcode/ui';

const usd = (amountMinor: number) => ({ amountMinor, currency: 'USD' });
const eur = (amountMinor: number) => ({ amountMinor, currency: 'EUR' });
const noop = (): void => undefined;

const categories = () =>
  ({
    groceries: { id: 'groceries', name: t('gallery.finance.categories.groceries'), icon: 'groceries' },
    dining: { id: 'dining', name: t('gallery.finance.categories.dining'), icon: 'dining' },
    transport: { id: 'transport', name: t('gallery.finance.categories.transport'), icon: 'transport' },
    subscriptions: {
      id: 'subscriptions',
      name: t('gallery.finance.categories.subscriptions'),
      icon: 'subscriptions',
    },
    shopping: { id: 'shopping', name: t('gallery.finance.categories.shopping'), icon: 'shopping' },
    salary: { id: 'salary', name: t('gallery.finance.categories.salary'), icon: 'income' },
  }) satisfies Record<string, CategoryData>;

const transactions = (): readonly TransactionRowData[] => {
  const c = categories();
  return [
    {
      id: 't1',
      date: '2026-10-14',
      payee: t('gallery.finance.transactionTable.pos'),
      amount: usd(-2_350),
      category: null,
      accountName: t('gallery.finance.transactionTable.checking'),
      pending: true,
    },
    {
      id: 't2',
      date: '2026-10-12',
      payee: t('gallery.finance.transactionTable.cafe'),
      amount: usd(-1_480),
      category: c.dining,
      accountName: t('gallery.finance.transactionTable.card'),
      hasNotes: true,
      receiptCount: 1,
    },
    {
      id: 't3',
      date: '2026-10-10',
      payee: t('gallery.finance.transactionTable.grocer'),
      amount: usd(-8_600),
      category: null,
      splits: [c.groceries, c.shopping],
      accountName: t('gallery.finance.transactionTable.checking'),
    },
    {
      id: 't4',
      date: '2026-10-01',
      payee: t('gallery.finance.transactionTable.payroll'),
      amount: usd(520_000),
      category: c.salary,
      accountName: t('gallery.finance.transactionTable.checking'),
    },
  ];
};

function TransactionTableSpecimen() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(['t1']));
  return (
    <Stack gap="2">
      <Text size="sm" tone="muted">
        {t('gallery.finance.transactionTable.selected', { count: String(selected.size) })}
      </Text>
      <TransactionTable
        label={t('gallery.finance.transactionTable.label')}
        rows={transactions()}
        onOpen={noop}
        selection={{ selectedIds: selected, onChange: setSelected, rowLabel: (row) => row.payee as CopyText }}
      />
    </Stack>
  );
}

function FilterBarSpecimen() {
  const [q, setQ] = useState('');
  const [amount, setAmount] = useState<NumberRange>({ min: 10, max: null });
  return (
    <FilterBar
      label={t('gallery.finance.filterBar.label')}
      filters={[
        { kind: 'search', id: 'q', label: t('gallery.finance.filterBar.search'), value: q, onChange: setQ },
        {
          kind: 'numberRange',
          id: 'amount',
          label: t('gallery.finance.filterBar.amount'),
          value: amount,
          onChange: setAmount,
          format: { kind: 'currency', currency: 'USD' },
        },
      ]}
    />
  );
}

function SplitEditorSpecimen() {
  const c = categories();
  const [parts, setParts] = useState<readonly SplitDraft[]>([
    { id: 'p1', categoryId: 'groceries', amountMinor: 6_200, note: t('gallery.finance.splitEditor.food') },
    { id: 'p2', categoryId: 'shopping', amountMinor: 1_400, note: t('gallery.finance.splitEditor.kettle') },
  ]);
  const next = useRef(3);
  return (
    <SplitEditor
      label={t('gallery.finance.splitEditor.label')}
      total={usd(-8_600)}
      categories={Object.values(c).map((category) => ({ value: category.id, label: category.name }))}
      parts={parts}
      onChange={setParts}
      newId={() => `p${String((next.current += 1))}`}
    />
  );
}

function ColumnMapperSpecimen() {
  const [mapping, setMapping] = useState<Readonly<Record<string, number | null>>>({ date: 0, payee: 1, amount: 2 });
  return (
    <ColumnMapper
      label={t('gallery.finance.columnMapper.label')}
      columns={[
        t('gallery.finance.columnMapper.columnDate'),
        t('gallery.finance.columnMapper.columnText'),
        t('gallery.finance.columnMapper.columnAmount'),
        t('gallery.finance.columnMapper.columnBalance'),
      ]}
      fields={[
        { id: 'date', label: t('gallery.finance.columnMapper.date'), required: true },
        { id: 'payee', label: t('gallery.finance.columnMapper.payee'), required: true },
        {
          id: 'amount',
          label: t('gallery.finance.columnMapper.amount'),
          required: true,
          description: t('gallery.finance.columnMapper.amountHint'),
        },
      ]}
      mapping={mapping}
      onChange={setMapping}
      previewRows={[
        ['2026-10-14', t('gallery.finance.transactionTable.grocer'), '-86.00', '1204.50'],
        ['2026-10-12', t('gallery.finance.transactionTable.cafe'), '-14.80', '1290.50'],
        ['2026-10-01', t('gallery.finance.transactionTable.payroll'), '5200.00', '1305.30'],
      ]}
      previewLabel={t('gallery.finance.columnMapper.previewLabel')}
    />
  );
}

export function FinanceSection() {
  const c = categories();
  const rows = transactions();
  return (
    <GallerySection name="finance" title={t('gallery.finance.title')}>
      <Specimen caption={t('gallery.finance.moneyText.caption')}>
        <Inline gap="6" wrap>
          <MoneyText value={usd(120_450)} />
          <MoneyText value={usd(520_000)} variant="signed" />
          <MoneyText value={usd(-4_000)} variant="signed" />
          <MoneyText value={eur(150_000)} converted={usd(163_043)} size="lg" />
          <MoneyText value={usd(1_204_550)} size="xl" weight="semibold" />
          <MoneyText value={usd(990)} size="sm" weight="regular" />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.finance.categoryIcon.caption')}>
        <Inline gap="2" wrap>
          {Object.keys(CATEGORY_ICONS).map((key) => (
            <CategoryIcon key={key} icon={key} />
          ))}
          <CategoryIcon icon="unknown-key" />
          <CategoryIcon icon={null} size="md" />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.finance.categoryBadge.caption')}>
        <Inline gap="2" wrap>
          <CategoryBadge category={c.groceries} />
          <CategoryBadge category={{ id: 'long', name: t('gallery.finance.categoryBadge.long'), icon: 'shopping' }} />
          <CategoryBadge category={null} />
        </Inline>
      </Specimen>
      <Specimen caption={t('gallery.finance.budgetMeter.caption')}>
        <Stack gap="4" as="ul">
          <BudgetMeter as="li" category={c.groceries} spent={usd(41_200)} limit={usd(80_000)} />
          <BudgetMeter as="li" category={c.transport} spent={usd(18_100)} limit={usd(20_000)} />
          <BudgetMeter as="li" category={c.dining} spent={usd(28_000)} limit={usd(25_000)} />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.finance.accountCard.caption')}>
        <Grid minColumn="md" gap="4" as="ul">
          <AccountCard
            as="li"
            name={t('gallery.finance.accountCard.checking')}
            kindLabel={t('gallery.finance.accountCard.kindChecking')}
            balance={usd(482_210)}
            badges={[{ id: 'linked', label: t('gallery.finance.accountCard.linked') }]}
            status={{ tone: 'success', label: t('gallery.finance.accountCard.synced') }}
            meta={[
              { id: 'bank', label: t('gallery.finance.accountCard.bank') },
              { id: 'mask', label: t('gallery.finance.accountCard.mask'), mono: true },
            ]}
            actions={[{ id: 'view', label: t('gallery.finance.accountCard.view'), onSelect: noop }]}
            overflow={[{ id: 'sync', label: t('gallery.finance.accountCard.sync'), onSelect: noop }]}
          />
          <AccountCard
            as="li"
            name={t('gallery.finance.accountCard.euro')}
            kindLabel={t('gallery.finance.accountCard.kindChecking')}
            balance={eur(108_190)}
            converted={usd(117_598)}
            badges={[{ id: 'linked', label: t('gallery.finance.accountCard.linked') }]}
            status={{ tone: 'warning', label: t('gallery.finance.accountCard.reconnect'), icon: 'warning' }}
          />
          <AccountCard
            as="li"
            name={t('gallery.finance.accountCard.cash')}
            kindLabel={t('gallery.finance.accountCard.kindCash')}
            icon="income"
            balance={usd(-1_250)}
            badges={[{ id: 'manual', label: t('gallery.finance.accountCard.manual') }]}
          />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.finance.goalCard.caption')}>
        <Grid minColumn="md" gap="4" as="ul">
          <GoalCard
            as="li"
            name={t('gallery.finance.goalCard.emergency')}
            saved={usd(640_000)}
            target={usd(1_000_000)}
            targetDate="2027-06-12"
            actions={[{ id: 'add', label: t('gallery.finance.goalCard.add'), onSelect: noop }]}
          />
          <GoalCard as="li" name={t('gallery.finance.goalCard.laptop')} saved={usd(180_000)} target={usd(180_000)} />
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.finance.recurringRow.caption')}>
        <RowList label={t('gallery.finance.recurringRow.label')}>
          <RecurringRow
            payee={t('gallery.finance.recurringRow.streamly')}
            category={c.subscriptions}
            amount={usd(-1_549)}
            cadenceLabel={t('gallery.finance.recurringRow.monthly')}
            dueDate="2026-10-21"
            badge={{ id: 'kind', label: t('gallery.finance.recurringRow.subscription') }}
          />
          <RecurringRow
            payee={t('gallery.finance.recurringRow.power')}
            category={null}
            amount={usd(-10_412)}
            cadenceLabel={t('gallery.finance.recurringRow.monthly')}
            dueDate="2026-10-28"
            badge={{ id: 'kind', label: t('gallery.finance.recurringRow.bill') }}
          />
          <RecurringRow
            payee={t('gallery.finance.recurringRow.payroll')}
            category={c.salary}
            amount={usd(520_000)}
            dueDate="2026-10-31"
            badge={{ id: 'kind', label: t('gallery.finance.recurringRow.income'), tone: 'success' }}
          />
        </RowList>
      </Specimen>
      <Specimen caption={t('gallery.finance.transactionPayee.caption')}>
        <Stack gap="3">
          {rows.slice(0, 3).map((row, index) => (
            <TransactionPayee key={row.id} transaction={row} {...(index === 2 ? { onOpen: noop } : {})} />
          ))}
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.finance.transactionTable.caption')}>
        <Stack gap="4">
          <TransactionTableSpecimen />
          <TransactionTable label={t('gallery.finance.transactionTable.loadingLabel')} rows={[]} loading />
          <TransactionTable
            label={t('gallery.finance.transactionTable.emptyLabel')}
            rows={[]}
            columns={['date', 'payee', 'amount']}
          />
        </Stack>
      </Specimen>
      <Specimen caption={t('gallery.finance.splitEditor.caption')}>
        <SplitEditorSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.finance.columnMapper.caption')}>
        <ColumnMapperSpecimen />
      </Specimen>
      <Specimen caption={t('gallery.finance.filterBar.caption')}>
        <FilterBarSpecimen />
      </Specimen>
      {/* @gen:specimens:finance */}
    </GallerySection>
  );
}
