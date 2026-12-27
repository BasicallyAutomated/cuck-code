/**
 * AppButtonBlock — a button that runs one action (the props' JSDoc in ../../types.ts says when to use it). Adding a
 * record evaluates each value's expression (a boolean field takes "not zero"); clearing a collection asks first;
 * setting a variable writes the expression's number (a toggle: not zero; a choice: the option with that value);
 * reset puts every variable back. Outcomes are announced; a refusal shows under the button until the next press.
 */
import { useState } from 'react';
import type { AppAction, AppVariable } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { AppActionResult, AppButtonBlockProps, AppRuntime, AppVariableValue, CopyText } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Button } from '../../Button/Button.tsx';
import { useConfirm } from '../../ConfirmDialog/useConfirm.ts';
import { Inline } from '../../Inline/Inline.tsx';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';
import { dataText, useAppRuntime } from '../runtime.ts';

const VARIANT = { primary: 'primary', secondary: 'secondary', danger: 'danger' } as const;

/** The value a variable takes from an expression's number. */
function valueFor(variable: AppVariable, number: number): AppVariableValue | undefined {
  switch (variable.type) {
    case 'number':
      return number;
    case 'toggle':
      return number !== 0;
    case 'choice':
      return variable.options.find((option) => option.value === number)?.id;
  }
}

/** Whether the runtime can run the action (a read-only app cannot add or clear). */
function runnable(action: AppAction, runtime: AppRuntime): boolean {
  if (action.kind === 'addRecord') return runtime.addRecord !== null;
  if (action.kind === 'clearCollection') return runtime.clearCollection !== null;
  return true;
}

export function AppButtonBlock({ block }: AppButtonBlockProps) {
  const runtime = useAppRuntime();
  const announce = useAnnounce();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CopyText | null>(null);
  const { action } = block;

  const settle = (result: AppActionResult, done: CopyText): void => {
    if (result.ok) {
      announce(done);
    } else {
      setFailure(result.message);
      announce(result.message, 'assertive');
    }
  };

  const run = async (): Promise<void> => {
    setFailure(null);
    switch (action.kind) {
      case 'addRecord': {
        const collection = runtime.collection(action.collection);
        if (runtime.addRecord === null || collection === undefined) return;
        const values = Object.fromEntries(
          action.values.map(({ field, expression }) => {
            const number = runtime.evaluate(expression);
            const type = collection.fields.find((candidate) => candidate.id === field)?.type;
            return [field, type === 'boolean' ? number !== 0 : number];
          }),
        );
        settle(
          await runtime.addRecord(collection.id, values),
          t('ui.apps.form.added', { collection: collection.label }),
        );
        return;
      }
      case 'clearCollection': {
        const collection = runtime.collection(action.collection);
        if (runtime.clearCollection === null || collection === undefined) return;
        const ok = await confirm({
          title: t('ui.apps.button.clearTitle', { collection: collection.label }),
          description: t('ui.apps.records.deleteDescription'),
          confirmLabel: t('ui.apps.button.clearConfirm'),
          tone: 'danger',
        });
        if (!ok) return;
        settle(
          await runtime.clearCollection(collection.id),
          t('ui.apps.button.cleared', { collection: collection.label }),
        );
        return;
      }
      case 'setVariable': {
        const variable = runtime.variable(action.variable);
        if (variable === undefined) return;
        const value = valueFor(variable, runtime.evaluate(action.expression));
        if (value !== undefined) runtime.setValue(variable.id, value);
        return;
      }
      case 'resetVariables':
        runtime.resetValues();
        announce(t('ui.apps.button.reset'));
        return;
    }
  };

  return (
    <Stack gap="1">
      <Inline>
        <Button
          variant={VARIANT[block.tone ?? 'secondary']}
          loading={busy}
          disabled={!runnable(action, runtime)}
          onClick={() => {
            if (busy) return;
            setBusy(true);
            void run().finally(() => {
              setBusy(false);
            });
          }}
        >
          {dataText(block.label)}
        </Button>
      </Inline>
      {failure === null ? null : (
        <Text size="sm" tone="danger">
          {failure}
        </Text>
      )}
    </Stack>
  );
}
