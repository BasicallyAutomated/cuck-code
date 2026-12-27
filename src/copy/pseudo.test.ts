import { describe, expect, it } from 'vitest';
import { en } from './en/index.ts';
import { PSEUDO_CLOSE, PSEUDO_OPEN, pseudoCatalog, pseudoString } from './pseudo.ts';

const placeholders = (text: string): string[] => text.match(/\{\w+\}/g) ?? [];

function leaves(node: unknown, path = ''): [string, string][] {
  if (typeof node === 'string') return [[path, node]];
  if (typeof node !== 'object' || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) => leaves(value, path === '' ? key : `${path}.${key}`));
}

describe('pseudoString', () => {
  it('marks, accents and stretches the text by about 30%, keeping placeholders', () => {
    const out = pseudoString('Delete {name} from {count} chats');
    expect(out.startsWith(PSEUDO_OPEN)).toBe(true);
    expect(out.endsWith(PSEUDO_CLOSE)).toBe(true);
    expect(placeholders(out)).toEqual(['{name}', '{count}']);
    expect(out).not.toContain('Delete');
    const visible = 'Delete  from  chats'.length;
    expect(out.length - 2 - '{name}{count}'.length).toBe(visible + Math.ceil(visible * 0.3));
  });

  it('leaves empty and blank strings alone', () => {
    expect(pseudoString('')).toBe('');
    expect(pseudoString(' ')).toBe(' ');
  });
});

describe('pseudoCatalog', () => {
  it('converts every leaf of the catalog, same keys and the same placeholders', () => {
    const pseudo = leaves(pseudoCatalog(en));
    const english = leaves(en);
    expect(pseudo.map(([key]) => key)).toEqual(english.map(([key]) => key));
    for (const [index, [key, text]] of pseudo.entries()) {
      const original = english[index]?.[1] ?? '';
      if (original.trim() === '') continue;
      expect(text, key).toContain(PSEUDO_OPEN);
      expect(placeholders(text), key).toEqual(placeholders(original));
    }
  });
});
