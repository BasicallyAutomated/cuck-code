/**
 * A1.14 and A1.15: the naming-style layer. Every styled text has BOTH values; every command's text and every
 * vocabulary term exists in both styles; the style resolves in one pure function (negative-controlled); the CLI and
 * the composer read the one registry.
 */
import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  commands,
  resolveNamingStyle,
  styledKey,
  type NamingStyle,
  type NamingStyleInputs,
} from '@cuckcode/ui/commands';
import { VOCABULARY } from '../../../brand/vocabulary.ts';
import { LOCALES } from '../../../config/locales.ts';
import { parameters } from '../../../scripts/check-locales.ts';
import { CLI_COMMANDS, describeCommand } from '../../../packages/cli/src/tui/registry.ts';
import { en } from '../../../src/copy/en/index.ts';

/** Every node that is a styled text, by path (a node with a `cuck` or `standard` child). */
function styledNodes(node: unknown, path = '', out: [string, Record<string, unknown>][] = []): typeof out {
  if (typeof node !== 'object' || node === null) return out;
  const record = node as Record<string, unknown>;
  const keys = Object.keys(record);
  // A styled text has ONLY style children (a node like ui.kbd, which has a `standard` layout beside others, is not one).
  if (keys.length > 0 && keys.every((key) => key === 'cuck' || key === 'standard')) out.push([path, record]);
  else for (const [key, child] of Object.entries(record)) styledNodes(child, path === '' ? key : `${path}.${key}`, out);
  return out;
}

function textAt(root: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>((node, segment) => (node as Record<string, unknown> | undefined)?.[segment], root);
}

describe('the naming-style parity (every key has both values)', () => {
  const nodes = styledNodes(en);

  it('finds the styled nodes', () => {
    expect(nodes.length).toBeGreaterThan(COMMAND_DEFINITIONS.length * 2);
  });

  it('every styled node is exactly { cuck, standard }, both text, the same {parameters}', () => {
    for (const [path, node] of nodes) {
      expect(Object.keys(node).sort(), path).toEqual(['cuck', 'standard']);
      expect(typeof node['cuck'], `${path}.cuck`).toBe('string');
      expect(typeof node['standard'], `${path}.standard`).toBe('string');
      // `{appName}` is injected from the brand, so one style may name the product and the other not (vocab.module).
      const params = (text: string): string =>
        parameters(text)
          .split(',')
          .filter((name) => name !== 'appName')
          .join(',');
      expect(params(String(node['cuck'])), path).toBe(params(String(node['standard'])));
      expect(String(node['cuck']).trim(), path).not.toBe('');
      expect(String(node['standard']).trim(), path).not.toBe('');
    }
  });

  it('negative control: the check catches a node with one style missing', () => {
    const broken = { commands: { x: { title: { cuck: 'only the joke' } } } };
    const [, node] = styledNodes(broken)[0] ?? ['', {}];
    expect(Object.keys(node).sort()).not.toEqual(['cuck', 'standard']);
  });

  it('every vocabulary term and every command text has both styles in the English catalog', () => {
    for (const [term, value] of Object.entries(VOCABULARY)) {
      expect(value.cuck.trim(), term).not.toBe('');
      expect(value.standard.trim(), term).not.toBe('');
      expect(en.vocab[term as keyof typeof en.vocab], term).toEqual(value);
    }
    for (const definition of COMMAND_DEFINITIONS) {
      for (const key of [definition.titleKey, definition.descriptionKey]) {
        for (const style of ['cuck', 'standard'] as const) {
          const text = textAt(en.commands, styledKey(key, style));
          expect(typeof text, `commands.${styledKey(key, style)}`).toBe('string');
        }
      }
    }
  });

  it('the cuck words of the design table are in the vocabulary', () => {
    expect(VOCABULARY.agent.cuck).toBe('the Bull');
    expect(VOCABULARY.subagents.cuck).toBe('the Boys');
    expect(VOCABULARY.checkpoints.cuck).toBe('Aftercare');
    expect(VOCABULARY.module.standard).toBe('Code');
  });
});

describe('who decides the style (one pure function; local only: no organization lock, no hub)', () => {
  type Row = readonly [string, NamingStyleInputs, NamingStyle];
  const rows: readonly Row[] = [
    ['nobody says anything: cuck', {}, 'cuck'],
    ['the brand pack default applies', { brandDefault: 'standard' }, 'standard'],
    ['the person beats the brand', { person: 'cuck', brandDefault: 'standard' }, 'cuck'],
    ['the person can choose standard on a cuck brand', { person: 'standard', brandDefault: 'cuck' }, 'standard'],
    ['a person who has not chosen gets the brand', { person: null, brandDefault: 'standard' }, 'standard'],
    ['a language without cuck wording shows standard', { person: 'cuck', languageStyles: ['standard'] }, 'standard'],
    [
      'a language without cuck wording beats the brand too',
      { brandDefault: 'cuck', languageStyles: ['standard'] },
      'standard',
    ],
    ['a language with both keeps the choice', { person: 'cuck', languageStyles: ['cuck', 'standard'] }, 'cuck'],
  ];

  for (const [name, inputs, expected] of rows) {
    it(name, () => {
      expect(resolveNamingStyle(inputs)).toBe(expected);
    });
  }

  it('negative controls: resolvers that ignore the person, the brand or the language fail the table', () => {
    const mutants: Record<string, (inputs: NamingStyleInputs) => NamingStyle> = {
      ignoresPerson: (i) => i.brandDefault ?? 'cuck',
      ignoresBrand: (i) => i.person ?? 'cuck',
      ignoresLanguage: (i) => i.person ?? i.brandDefault ?? 'cuck',
      brandBeatsPerson: (i) => i.brandDefault ?? i.person ?? 'cuck',
      standardByDefault: (i) => {
        const decided = i.person ?? i.brandDefault ?? 'standard';
        return (i.languageStyles ?? ['cuck', 'standard']).includes(decided) ? decided : 'standard';
      },
    };
    for (const [name, mutant] of Object.entries(mutants)) {
      const caught = rows.some(([, inputs, expected]) => mutant(inputs) !== expected);
      expect(caught, `mutant ${name} must be caught`).toBe(true);
    }
  });

  it('a stray server-mode organization lock is ignored, never obeyed (local only)', () => {
    expect(resolveNamingStyle({ person: 'cuck', ...{ organizationLock: 'standard' } })).toBe('cuck');
  });

  it('Spanish and Portuguese ship standard only, so they always resolve to it', () => {
    for (const id of ['es', 'pt']) {
      const locale = LOCALES.find((entry) => entry.id === id);
      expect(locale?.styles).toEqual(['standard']);
      expect(resolveNamingStyle({ person: 'cuck', languageStyles: locale?.styles ?? ['standard'] })).toBe('standard');
    }
  });
});

describe('one registry for the composer, chat and the CLI', () => {
  it('the CLI offers exactly the registry’s cli commands (the same objects)', () => {
    expect(CLI_COMMANDS).toEqual(commands.forSurface('cli'));
    for (const definition of CLI_COMMANDS) expect(commands.get(definition.id)).toBe(definition);
  });

  it('every command the CLI offers has a description line, and a missing one throws', () => {
    for (const definition of CLI_COMMANDS) {
      expect(describeCommand(definition.id, '/x').length, definition.id).toBeGreaterThan(0);
    }
    expect(() => describeCommand('no.such', '/x')).toThrow();
  });

  it('the composer and chat offer registry entries too', () => {
    for (const surface of ['composer', 'chat'] as const) {
      for (const definition of commands.forSurface(surface)) expect(commands.get(definition.id)).toBe(definition);
    }
  });
});
