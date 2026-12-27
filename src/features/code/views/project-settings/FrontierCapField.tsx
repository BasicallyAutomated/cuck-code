/**
 * Project settings › Frontier calls per session (`settings.frontierCap`, 2026-12-06): how many Frontier-tier
 * subagent calls one session, its subagents included, may make before a Frontier worker is stopped on the cap
 * (server/features/sessions/worker-models.ts reads it at every reply). A whole number from 0 to 100, default 3; an
 * emptied field (null) shows the range error, and the dialog saves nothing until it holds a number.
 */
import { useCopy } from '../../../../copy/index.ts';
import { NumberField } from '@cuckcode/ui';

/** The range the server accepts (`frontierCap`: an integer from 0 to 100). */
const FRONTIER_CAP_MIN = 0;
const FRONTIER_CAP_MAX = 100;

export function FrontierCapField({
  value,
  onChange,
}: {
  /** null while the field is empty. */
  readonly value: number | null;
  readonly onChange: (cap: number | null) => void;
}) {
  const t = useCopy();
  return (
    <NumberField
      id="code-settings-frontier-cap"
      label={t('code.settings.frontierCap')}
      description={t('code.settings.frontierCapDescription')}
      {...(value === null ? { error: t('code.settings.frontierCapError') } : {})}
      value={value}
      min={FRONTIER_CAP_MIN}
      max={FRONTIER_CAP_MAX}
      step={1}
      onChange={onChange}
    />
  );
}
