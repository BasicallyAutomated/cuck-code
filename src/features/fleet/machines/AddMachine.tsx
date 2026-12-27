/**
 * The Machines page's ONE place to add a machine (worker tunnel contract § 11.2): a header menu, "Add a machine", with
 * the two ways. "Pair with a code" makes a pairing code and shows it once, with the command to run on that machine and
 * when it expires (A3.7); "Add over SSH" adds one this app reaches over plain SSH, with nothing installed on it
 * (./AddSshMachineDialog.tsx, its own chunk).
 */
import { Button, CodeBlock, Dialog, Menu, Stack, Text } from '@cuckcode/ui';
import { lazy, Suspense, useState } from 'react';
import type { MachinePairingCode } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { usePairingCode } from './use-machines.ts';
import { expiresText, pairCommand } from './words.ts';

/** The SSH dialog is its own chunk: it loads when the person opens it. */
const AddSshMachineDialog = lazy(() =>
  import('./AddSshMachineDialog.tsx').then((module) => ({ default: module.AddSshMachineDialog })),
);

function PairingDialog(props: { readonly code: MachinePairingCode | null; readonly onClose: () => void }) {
  const t = useCopy();
  const { code } = props;
  return (
    <Dialog
      open={code !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={t('machines.pair.title')}
      description={t('machines.pair.description')}
      footer={<Button onClick={props.onClose}>{t('machines.pair.done')}</Button>}
    >
      {code === null ? null : (
        <Stack gap="3">
          <CodeBlock code={pairCommand(code.code)} language="shell">
            {pairCommand(code.code)}
          </CodeBlock>
          <Text size="sm" tone="subtle">
            {expiresText(code.expiresAt)}
          </Text>
        </Stack>
      )}
    </Dialog>
  );
}

export function AddMachine() {
  const t = useCopy();
  const pairing = usePairingCode();
  const [code, setCode] = useState<MachinePairingCode | null>(null);
  const [addingSsh, setAddingSsh] = useState(false);
  return (
    <>
      <Menu
        label={t('machines.add.button')}
        icon="plus"
        variant="secondary"
        align="end"
        items={[
          {
            id: 'code',
            label: t('machines.add.code'),
            icon: 'link',
            disabled: pairing.isPending,
            onSelect: () => {
              pairing.mutate(undefined, { onSuccess: setCode });
            },
          },
          {
            id: 'ssh',
            label: t('machines.add.ssh'),
            icon: 'terminal',
            onSelect: () => {
              setAddingSsh(true);
            },
          },
        ]}
      />
      {addingSsh ? (
        <Suspense fallback={null}>
          <AddSshMachineDialog open onOpenChange={setAddingSsh} />
        </Suspense>
      ) : null}
      <PairingDialog
        code={code}
        onClose={() => {
          setCode(null);
        }}
      />
    </>
  );
}
