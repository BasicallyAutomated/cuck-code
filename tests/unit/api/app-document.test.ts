/**
 * The app document contract: the expression language, the validator (precise, repairable issues), record checks,
 * the JSON Schema derived from the spec table and the tool repair loop's first step.
 */
import { describe, expect, it } from 'vitest';
import {
  APP_BLOCK_SPECS,
  APP_BLOCK_TYPES,
  APP_LIMITS,
  APP_TOOL_NAMES,
  appDocumentJsonSchema,
  appToolDefinitions,
  checkAppToolInput,
  evaluateAppExpression,
  formatAppIssues,
  isHttpsOrigin,
  parseAppExpression,
  validateAppDocument,
  validateAppRecord,
  walkBlocks,
  type AppCollection,
  type AppIssue,
} from '../../../src/api/contract/index.ts';
import { APP_REPLIES, APP_REPLY_DOCUMENTS } from '../../../src/mocks/app-replies.mock.ts';
import { seedApps } from '../../../src/mocks/apps.mock.ts';

const evaluate = (source: string, scope: Readonly<Record<string, number>> = {}): number => {
  const parsed = parseAppExpression(source);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return evaluateAppExpression(parsed.node, (name) => scope[name]);
};

const issuesOf = (value: unknown): readonly AppIssue[] => {
  const result = validateAppDocument(value);
  return result.ok ? [] : result.issues;
};

const blocksDoc = (blocks: unknown[], extra: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  kind: 'blocks',
  collections: [
    {
      id: 'tasks',
      label: 'Tasks',
      fields: [
        { id: 'name', label: 'Name', type: 'text', required: true },
        { id: 'hours', label: 'Hours', type: 'number' },
        { id: 'state', label: 'State', type: 'choice', options: ['Open', 'Done'] },
      ],
    },
  ],
  variables: [{ id: 'rate', label: 'Rate', type: 'number', initial: 10 }],
  blocks,
  ...extra,
});

describe('app expressions', () => {
  it('computes arithmetic with precedence, comparisons and the functions', () => {
    expect(evaluate('1 + 2 * 3')).toBe(7);
    expect(evaluate('(1 + 2) * 3')).toBe(9);
    expect(evaluate('-2 * -3')).toBe(6);
    expect(evaluate('10 % 4')).toBe(2);
    expect(evaluate('hours * rate', { hours: 3, rate: 85 })).toBe(255);
    expect(evaluate('round(2 / 3, 2)')).toBe(0.67);
    expect(evaluate('min(4, 2, 9) + max(1, 5)')).toBe(7);
    expect(evaluate('if(rush, 2, 1)', { rush: 1 })).toBe(2);
    expect(evaluate('if(rush > 0, 2, 1)', { rush: 0 })).toBe(1);
    expect(evaluate('floor(2.7) + ceil(2.1) + abs(-1)')).toBe(6);
  });

  it('never yields Infinity or NaN: division by zero is 0, an unknown name is 0', () => {
    expect(evaluate('1 / 0')).toBe(0);
    expect(evaluate('5 % 0')).toBe(0);
    expect(evaluate('missing + 1')).toBe(1);
  });

  it('refuses what is not arithmetic, saying where', () => {
    const cases: [string, RegExp][] = [
      ['', /empty/],
      ['1 +', /expected a number/],
      ['alert(1)', /unknown function "alert"/],
      ['window.location', /unexpected character "\."/],
      ['"text"', /unexpected character/],
      ['round(1, 2, 3)', /takes 1 to 2 arguments/],
      ['(1 + 2', /expected "\)"/],
      ['1 2', /unexpected "2"/],
      ['x'.repeat(APP_LIMITS.expression + 1), /longer than/],
      [`${'('.repeat(40)}1${')'.repeat(40)}`, /nested too deeply/],
    ];
    for (const [source, message] of cases) {
      const parsed = parseAppExpression(source);
      expect(parsed.ok, source).toBe(false);
      if (!parsed.ok) expect(parsed.error.message, source).toMatch(message);
    }
  });
});

describe('validateAppDocument', () => {
  it('accepts every document the mock serves and writes', () => {
    for (const app of seedApps()) expect(issuesOf(app.document), app.id).toEqual([]);
    for (const [name, document] of Object.entries(APP_REPLY_DOCUMENTS)) expect(issuesOf(document), name).toEqual([]);
  });

  it('every block type is used by some mock document (each renderer gets exercised)', () => {
    const used = new Set<string>();
    for (const document of [...seedApps().map((app) => app.document), ...Object.values(APP_REPLY_DOCUMENTS)]) {
      if (document.kind === 'blocks') for (const block of walkBlocks(document.blocks)) used.add(block.type);
    }
    expect([...used].sort()).toEqual([...APP_BLOCK_TYPES].sort());
  });

  it('names the path and what is wrong, with what would be right', () => {
    const issues = issuesOf(
      blocksDoc([
        { id: 'a', type: 'table', collection: 'task', columns: ['name'] },
        {
          id: 'b',
          type: 'chart',
          chart: 'pie',
          title: 'T',
          collection: 'tasks',
          groupBy: 'hourz',
          measure: { op: 'sum' },
        },
        { id: 'a', type: 'heading', text: 'Dup', colour: 'red' },
        { id: 'c', type: 'stat', label: 'S', value: { kind: 'expression', expression: 'rate * hourz' } },
        { id: 'd', type: 'nope' },
      ]),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'blocks[0].collection',
          code: 'unknown_collection',
          message: 'unknown collection "task"; this app\'s collections: "tasks"',
        }),
        expect.objectContaining({ path: 'blocks[1].chart', code: 'not_allowed' }),
        expect.objectContaining({
          path: 'blocks[1].groupBy',
          code: 'unknown_field',
          message: 'unknown field "hourz" in collection "tasks"; its fields: "name", "hours", "state"',
        }),
        expect.objectContaining({ path: 'blocks[1].measure.field', code: 'required' }),
        expect.objectContaining({ path: 'blocks[2].id', code: 'duplicate_id' }),
        expect.objectContaining({ path: 'blocks[2].colour', code: 'unknown_property' }),
        expect.objectContaining({ path: 'blocks[3].value.expression', code: 'unknown_variable' }),
        expect.objectContaining({ path: 'blocks[4].type', code: 'unknown_block_type' }),
      ]),
    );
    expect(formatAppIssues(issues)).toContain('blocks[0].collection: unknown collection "task"');
  });

  it('checks field types, required fields of forms and buttons, and variables', () => {
    const issues = issuesOf(
      blocksDoc([
        { id: 'f', type: 'form', collection: 'tasks', fields: ['hours'], submitLabel: 'Add' },
        {
          id: 'g',
          type: 'chart',
          chart: 'bar',
          title: 'T',
          collection: 'tasks',
          groupBy: 'hours',
          measure: { op: 'count' },
        },
        {
          id: 'b',
          type: 'button',
          label: 'Add',
          action: { kind: 'addRecord', collection: 'tasks', values: [{ field: 'state', expression: '1' }] },
        },
        { id: 'i', type: 'input', variable: 'speed' },
      ]),
    );
    expect(issues.map(({ path, code }) => ({ path, code }))).toEqual([
      { path: 'blocks[0].fields', code: 'missing_required_field' },
      { path: 'blocks[1].groupBy', code: 'wrong_field_type' },
      { path: 'blocks[2].action.values[0].field', code: 'wrong_field_type' },
      { path: 'blocks[2].action.values', code: 'missing_required_field' },
      { path: 'blocks[3].variable', code: 'unknown_variable' },
    ]);
  });

  it('refuses unsafe images, deep nesting, too many blocks, a wrong version and kind', () => {
    expect(issuesOf(blocksDoc([{ id: 'i', type: 'image', src: 'javascript:alert(1)', alt: 'x' }]))[0]).toMatchObject({
      code: 'unsafe_url',
    });
    expect(
      issuesOf(blocksDoc([{ id: 'i', type: 'image', src: 'http://example.com/a.png', alt: 'x' }]))[0],
    ).toMatchObject({
      code: 'unsafe_url',
    });
    let nested: unknown = { id: 'leaf', type: 'text', text: 'x' };
    for (let depth = 0; depth < APP_LIMITS.depth + 1; depth += 1) {
      nested = { id: `card-${String(depth)}`, type: 'card', children: [nested] };
    }
    expect(issuesOf(blocksDoc([nested])).map((issue) => issue.code)).toContain('too_deep');
    const many = Array.from({ length: APP_LIMITS.blocks + 1 }, (_, index) => ({
      id: `t${String(index)}`,
      type: 'text',
      text: 'x',
    }));
    expect(issuesOf(blocksDoc(many)).map((issue) => issue.code)).toContain('too_many');
    expect(issuesOf({ ...blocksDoc([]), schemaVersion: 2 })[0]).toMatchObject({ code: 'schema_version' });
    expect(issuesOf({ schemaVersion: 1, kind: 'widget' })[0]).toMatchObject({ path: 'kind', code: 'unknown_kind' });
    expect(issuesOf('nope')[0]).toMatchObject({ path: '', code: 'wrong_type' });
  });

  it('checks code apps: html, permissions, https origins only', () => {
    expect(
      issuesOf({
        schemaVersion: 1,
        kind: 'code',
        html: '<p>Hi</p>',
        permissions: { storage: true, ai: false, fetchOrigins: ['https://api.example.com'] },
      }),
    ).toEqual([]);
    const issues = issuesOf({
      schemaVersion: 1,
      kind: 'code',
      html: '',
      permissions: {
        storage: 'yes',
        ai: false,
        fetchOrigins: ['http://api.example.com', 'https://a.example.com/path'],
      },
    });
    expect(issues.map(({ path, code }) => ({ path, code }))).toEqual([
      { path: 'html', code: 'required' },
      { path: 'permissions.storage', code: 'wrong_type' },
      { path: 'permissions.fetchOrigins[0]', code: 'unsafe_url' },
      { path: 'permissions.fetchOrigins[1]', code: 'unsafe_url' },
    ]);
    expect(isHttpsOrigin('https://api.example.com:8443')).toBe(true);
    expect(isHttpsOrigin('https://user:pw@api.example.com')).toBe(false);
  });

  it('reports at most MAX_APP_ISSUES', () => {
    const blocks = Array.from({ length: 100 }, (_, index) => ({ id: `x${String(index)}`, type: 'nope' }));
    expect(issuesOf(blocksDoc(blocks)).length).toBe(40);
  });
});

describe('validateAppRecord', () => {
  const collection: AppCollection = {
    id: 'c',
    label: 'C',
    fields: [
      { id: 'name', label: 'Name', type: 'text', required: true },
      { id: 'n', label: 'N', type: 'number' },
      { id: 'day', label: 'Day', type: 'date' },
      { id: 'ok', label: 'OK', type: 'boolean' },
      { id: 'pick', label: 'Pick', type: 'choice', options: ['A', 'B'] },
    ],
  };
  it('accepts values of each type, and null', () => {
    expect(validateAppRecord(collection, { name: 'x', n: 2, day: '2026-01-31', ok: true, pick: 'B' })).toEqual([]);
    expect(validateAppRecord(collection, { name: 'x', n: null })).toEqual([]);
  });
  it('refuses unknown fields, wrong types, missing required ones', () => {
    const issues = validateAppRecord(collection, { n: '2', day: '31/01/2026', pick: 'C', extra: 1 });
    expect(issues.map(({ path, code }) => ({ path, code }))).toEqual([
      { path: 'n', code: 'wrong_type' },
      { path: 'day', code: 'wrong_type' },
      { path: 'pick', code: 'wrong_type' },
      { path: 'extra', code: 'unknown_field' },
      { path: 'name', code: 'required' },
    ]);
  });
});

describe('the app tools', () => {
  it('derive one JSON Schema branch per block type, with its required properties', () => {
    const schema = appDocumentJsonSchema() as {
      $defs: { block: { oneOf: { properties: { type: { const: string } }; required: string[] }[] } };
    };
    const branches = schema.$defs.block.oneOf;
    expect(branches.map((branch) => branch.properties.type.const)).toEqual(APP_BLOCK_TYPES);
    for (const branch of branches) {
      const spec = APP_BLOCK_SPECS[branch.properties.type.const as keyof typeof APP_BLOCK_SPECS];
      const required = Object.entries(spec.props as Record<string, { optional?: true }>)
        .filter(([, entry]) => entry.optional !== true)
        .map(([key]) => key);
      expect(branch.required).toEqual(['id', 'type', ...required]);
    }
    expect(JSON.stringify(appDocumentJsonSchema({ defs: '#/x' }))).not.toContain('#/$defs');
  });

  it('give the model create_app and update_app with the document inline', () => {
    const tools = appToolDefinitions();
    expect(tools.map((tool) => tool.name)).toEqual(['create_app', 'update_app']);
    expect(JSON.stringify(tools)).toContain('#/properties/document/$defs/block');
  });

  it('accept a valid call and refuse an invalid one with the repair text (paths under "document")', () => {
    const [first, repaired] = APP_REPLIES.expenseLog.calls;
    const refused = checkAppToolInput(APP_TOOL_NAMES.create, first);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.resultText).toMatch(/^The app was not saved: 2 problems\./);
      expect(refused.resultText).toContain('document.blocks[0].value.field: unknown field "amout"');
      expect(refused.resultText).toContain('document.blocks[1].collection: unknown collection "expense"');
    }
    expect(checkAppToolInput(APP_TOOL_NAMES.create, repaired)).toMatchObject({ ok: true, tool: 'create_app' });
    expect(checkAppToolInput('drop_tables', {})).toMatchObject({ ok: false });
    expect(checkAppToolInput(APP_TOOL_NAMES.update, { document: {} })).toMatchObject({ ok: false });
  });
});
