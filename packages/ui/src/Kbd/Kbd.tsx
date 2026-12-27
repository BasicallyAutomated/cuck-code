/**
 * Kbd — a keyboard chord ('Mod+Shift+K') as keycaps, or as plain key names inside a sentence (`variant="plain"`),
 * in the host platform's convention: glyphs without separators on Apple platforms (⌘⇧K), 'Ctrl + Shift + K'
 * elsewhere. Glyphs are drawn for sighted users and
 * hidden from assistive technology, which reads the spelled-out names from the catalog instead (modifiers,
 * named keys and punctuation; letters, digits and F-keys are their own names).
 */
import { Fragment } from 'react';
import { formatChord, type KbdPart } from '../lib/keyboard.ts';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { KbdProps } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { currentOs } from '../lib/os.ts';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Kbd.module.css';

interface Keycap {
  readonly glyph: CopyText | string;
  readonly name: CopyText | string;
}

/** Catalog name for a punctuation key, so 'Ctrl + -' is spoken 'Control Minus'; undefined for anything else. */
function symbolName(text: string): CopyText | undefined {
  switch (text) {
    case '+':
      return t('ui.kbd.symbolNames.plus');
    case '-':
      return t('ui.kbd.symbolNames.minus');
    case '=':
      return t('ui.kbd.symbolNames.equals');
    case ',':
      return t('ui.kbd.symbolNames.comma');
    case '.':
      return t('ui.kbd.symbolNames.period');
    case '/':
      return t('ui.kbd.symbolNames.slash');
    case '\\':
      return t('ui.kbd.symbolNames.backslash');
    case ';':
      return t('ui.kbd.symbolNames.semicolon');
    case "'":
      return t('ui.kbd.symbolNames.apostrophe');
    case '`':
      return t('ui.kbd.symbolNames.backtick');
    case '[':
      return t('ui.kbd.symbolNames.bracketLeft');
    case ']':
      return t('ui.kbd.symbolNames.bracketRight');
    default:
      return undefined;
  }
}

function keycap(part: KbdPart, style: 'apple' | 'standard'): Keycap {
  switch (part.kind) {
    case 'modifier':
      return { glyph: t(`ui.kbd.${style}.${part.modifier}`), name: t(`ui.kbd.names.${style}.${part.modifier}`) };
    case 'named':
      return { glyph: t(`ui.kbd.keys.${part.key}`), name: t(`ui.kbd.keyNames.${part.key}`) };
    case 'text':
      return { glyph: part.text, name: symbolName(part.text) ?? part.text };
  }
}

export function Kbd({ chord, variant = 'keycap' }: KbdProps) {
  const { style, parts } = formatChord(chord, currentOs());
  const caps = parts.map((part) => keycap(part, style));
  return (
    <kbd className={cx(styles['chord'], variant === 'plain' && styles['plain'])}>
      {caps.map((cap, index) => (
        // Parts are positional (a chord never reorders), so the index is a stable key.
        <Fragment key={index}>
          {index > 0 && style === 'standard' ? (
            <span className={styles['separator']} aria-hidden="true">
              {t('ui.kbd.separator')}
            </span>
          ) : null}
          <kbd className={styles['key']}>
            <span aria-hidden="true">{cap.glyph}</span>
            <span className={hidden['visually-hidden']}>{cap.name}</span>
          </kbd>
        </Fragment>
      ))}
    </kbd>
  );
}
