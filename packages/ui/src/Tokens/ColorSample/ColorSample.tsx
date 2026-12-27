/**
 * ColorSample — one colour token in one scheme: a SchemeScope (that scheme's page) holding the ColorSwatch, the
 * scheme's values (copyable TokenValues) and, when the token is in the contrast policy, the tightest pair (or the
 * worst failing one) with its ContrastBadge, and every pair behind a Disclosure (ContrastList).
 */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { ColorSampleProps, ContrastItem } from '../../types.ts';
import { Disclosure } from '../../Disclosure/Disclosure.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { ColorSwatch } from '../ColorSwatch/ColorSwatch.tsx';
import { ContrastBadge } from '../ContrastBadge/ContrastBadge.tsx';
import { ContrastList } from '../ContrastList/ContrastList.tsx';
import { SchemeScope } from '../SchemeScope/SchemeScope.tsx';
import { TokenValue } from '../TokenValue/TokenValue.tsx';
import styles from './ColorSample.module.css';

/** How far a pair sits above its minimum (below 1: it fails). */
const margin = (item: ContrastItem): number => item.ratio / item.min;

function summary(items: readonly ContrastItem[]): { readonly text: CopyText; readonly item: ContrastItem } | null {
  const [tightest] = [...items].sort((a, b) => margin(a) - margin(b));
  if (tightest === undefined) return null;
  const failing = items.filter((item) => item.ratio < item.min).length;
  const count = formatCount(items.length);
  const pair = t('ui.contrastList.pair', { fg: tightest.fg, bg: tightest.bg });
  const form = pluralForm(items.length);
  const text =
    failing > 0
      ? t(`ui.colorSample.failing.${form}`, { failing: formatCount(failing), count, pair })
      : t(`ui.colorSample.tightest.${form}`, { count, pair });
  return { text, item: tightest };
}

export function ColorSample({ scheme, label, token, values, contrast }: ColorSampleProps) {
  const tight = contrast === undefined ? null : summary(contrast);
  return (
    <SchemeScope scheme={scheme} label={label}>
      <div className={styles['color-sample']} data-ui="color-sample">
        <div className={styles['head']}>
          <ColorSwatch token={token} size="md" />
          <div className={styles['values']}>
            <span className={styles['scheme']}>{label}</span>
            {values.map((value, index) => (
              <TokenValue key={value} value={value} copy={index === 0} />
            ))}
          </div>
        </div>
        {contrast === undefined ? null : tight === null ? (
          <p className={styles['note']}>{t('ui.colorSample.unchecked')}</p>
        ) : (
          <div className={styles['contrast']}>
            <p className={styles['note']}>{tight.text}</p>
            <ContrastBadge ratio={tight.item.ratio} min={tight.item.min} />
            <Disclosure
              lazy
              showLabel={t(`ui.colorSample.show.${pluralForm(contrast.length)}`, {
                count: formatCount(contrast.length),
              })}
              hideLabel={t('ui.colorSample.hide')}
            >
              <ContrastList label={t('ui.colorSample.pairs', { scheme: label })} items={contrast} />
            </Disclosure>
          </div>
        )}
      </div>
    </SchemeScope>
  );
}
