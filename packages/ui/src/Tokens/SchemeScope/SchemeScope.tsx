/**
 * SchemeScope — its children in one colour scheme, whatever the page's theme. Every colour token is
 * `light-dark(L, D)` (tools/vite-plugin-brand/tokens.ts), and `light-dark()` follows the used `color-scheme` of the
 * element it is computed on, so setting `color-scheme` here flips every colour inside. The scope paints that
 * scheme's page and ink, so text in it keeps the brand's checked contrast.
 */
import type { SchemeScopeProps } from '../../types.ts';
import { layoutClasses } from '../../Layout/layout.ts';
import { cx } from '../../lib/cx.ts';
import styles from './SchemeScope.module.css';

export function SchemeScope({ scheme, children, label, padding = '3' }: SchemeScopeProps) {
  return (
    <div
      className={cx(styles['scheme-scope'], styles[scheme], ...layoutClasses({ padding }))}
      data-ui="scheme-scope"
      data-scheme={scheme}
      {...(label === undefined ? {} : { role: 'group', 'aria-label': label })}
    >
      {children}
    </div>
  );
}
