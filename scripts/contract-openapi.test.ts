import { describe, expect, it } from 'vitest';
import { ENDPOINT_IDS } from '../src/api/contract/endpoints.ts';
import { buildOpenApi, clean, componentName, readContractSource, type DeclaredEndpoint } from './contract-openapi.ts';

describe('readContractSource', () => {
  it('reads endpoint chains (multi-line too), interfaces and aliases', () => {
    const into = { endpoints: new Map<string, DeclaredEndpoint>(), interfaces: new Map(), aliases: new Map() };
    const source = [
      'export type Cursor = string;',
      'export interface PageQuery { readonly limit: number; readonly before?: Cursor }',
      'export const thingsApi = defineApi({',
      '  endpoints: {',
      "    listThings: endpoint.get('/v1/things').query<PageQuery>().returns<CursorPage<Thing>>(),",
      '    renameThing: endpoint',
      "      .patch('/v1/things/:thingId')",
      '      .body<ThingPatch>()',
      '      .returns<Thing>(),',
      "    dropThing: endpoint.delete('/v1/things/:thingId').internal<null>(),",
      '  },',
      '  client: ({ request }) => ({ other: request }),',
      '});',
    ].join('\n');
    readContractSource('things', source, into);
    expect([...into.endpoints.values()]).toEqual([
      { id: 'listThings', feature: 'things', query: 'PageQuery', result: 'CursorPage<Thing>' },
      { id: 'renameThing', feature: 'things', body: 'ThingPatch', result: 'Thing' },
      { id: 'dropThing', feature: 'things', result: 'null' },
    ]);
    expect(into.interfaces.get('PageQuery')).toEqual([
      { name: 'limit', optional: false, type: 'number' },
      { name: 'before', optional: true, type: 'Cursor' },
    ]);
    expect(into.aliases.get('Cursor')).toBe('string');
  });
});

describe('helpers', () => {
  it('names components after their schema export', () => {
    expect(componentName('settingsPatchSchema')).toBe('SettingsPatch');
    expect(componentName('id')).toBeNull();
    expect(componentName('parseServerFrame')).toBeNull();
  });

  it('drops $schema, $id, readOnly and the date-time pattern', () => {
    const input = {
      $schema: 'x',
      $id: 'y',
      readOnly: true,
      properties: {
        at: { type: 'string', format: 'date-time', pattern: '^…$' },
        code: { type: 'string', pattern: '^A' },
      },
    };
    expect(clean(input)).toEqual({
      properties: { at: { type: 'string', format: 'date-time' }, code: { type: 'string', pattern: '^A' } },
    });
  });
});

describe('buildOpenApi', () => {
  it('has one operation per endpoint, and every $ref resolves', async () => {
    const doc = await buildOpenApi();
    const paths = doc['paths'] as Record<string, Record<string, { operationId: string }>>;
    const ids = Object.values(paths).flatMap((methods) => Object.values(methods).map((op) => op.operationId));
    expect(ids.toSorted()).toEqual([...ENDPOINT_IDS].sort());
    // Every local $ref is a JSON pointer into the document (a component, or a component's own `$defs`: AppDocument).
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"#\/([^"]+)"/g)].map((m) => m[1] ?? '');
    const resolves = (pointer: string): boolean => {
      let node: unknown = doc;
      for (const segment of pointer.split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))) {
        if (typeof node !== 'object' || node === null || !(segment in node)) return false;
        node = (node as Record<string, unknown>)[segment];
      }
      return true;
    };
    expect(refs.filter((pointer) => !resolves(pointer))).toEqual([]);
  });
});
