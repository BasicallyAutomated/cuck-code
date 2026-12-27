/** AppInputBlock — the live control of one app variable (the props' JSDoc in ../../types.ts says when to use it). */
import type { AppInputBlockProps } from '../../types.ts';
import { AppFieldControl } from '../AppFieldControl/AppFieldControl.tsx';
import { useAppRuntime } from '../runtime.ts';

export function AppInputBlock({ block }: AppInputBlockProps) {
  const runtime = useAppRuntime();
  const variable = runtime.variable(block.variable);
  if (variable === undefined) return null;
  return (
    <AppFieldControl
      kind="variable"
      variable={variable}
      value={runtime.value(variable.id) ?? variable.initial}
      onChange={(value) => {
        runtime.setValue(variable.id, value);
      }}
    />
  );
}
