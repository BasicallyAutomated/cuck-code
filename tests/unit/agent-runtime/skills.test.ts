/**
 * Skills in the runtime (A5.1): the SKILL.md format, the three levels and their precedence, `/name` and loading one
 * by its description through `use_skill`, against a scripted model.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, type ModeCeiling, type SurfaceProfile } from '@cuckcode/agent-runtime';
import {
  expandSlash,
  formatSkillMd,
  parseSkillMd,
  parseSlash,
  resolveSkills,
  type LibrarySkill,
  type SkillSource,
} from '@cuckcode/agent-runtime/skills';
import { done, fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, noteTools, person } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 6 };
const CEILING: ModeCeiling = { max: 'auto', reason: 'keys' };

const skill = (over: Partial<LibrarySkill> & Pick<LibrarySkill, 'name' | 'level'>): LibrarySkill => ({
  id: `${over.level}-${over.name}`,
  version: 1,
  description: `${over.name} at ${over.level}`,
  body: `Body of ${over.name} (${over.level}) for $ARGUMENTS.`,
  argumentHint: null,
  allowedTools: [],
  disableModelInvocation: false,
  userInvocable: true,
  ...over,
});

const source = (skills: readonly LibrarySkill[]): SkillSource => ({ skillsFor: () => Promise.resolve(skills) });

describe('SKILL.md', () => {
  it('reads the front matter and the body, and writes it back the same', () => {
    const parsed = parseSkillMd(
      [
        '---',
        'name: release-notes',
        'description: "Writes the release notes. Use when asked for a changelog."',
        'argument-hint: [version]',
        'allowed-tools: read_file grep',
        'x-custom: 1',
        '---',
        '',
        'Read the commits since $ARGUMENTS.',
      ].join('\n'),
      'release-notes',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill).toMatchObject({
      name: 'release-notes',
      description: 'Writes the release notes. Use when asked for a changelog.',
      argumentHint: '[version]',
      allowedTools: ['read_file', 'grep'],
      body: 'Read the commits since $ARGUMENTS.',
    });
    expect(parsed.ignoredKeys).toEqual(['x-custom']);
    const again = parseSkillMd(formatSkillMd(parsed.skill));
    expect(again.ok && again.skill).toEqual(parsed.skill);
  });

  it('refuses a bad name, a missing description, a name that is not its folder', () => {
    const bad = parseSkillMd('---\nname: Bad_Name\n---\nbody', 'other');
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.problems.join('\n')).toMatch(/name: lower-case/);
    expect(bad.problems.join('\n')).toMatch(/description: required/);
    expect(bad.problems.join('\n')).toMatch(/does not match its folder/);
    expect(parseSkillMd('no front matter').ok).toBe(false);
  });
});

describe('levels and /name', () => {
  it('the organisation wins a clash, then the person, then the project; the losers are reported', () => {
    const all = [
      skill({ name: 'deploy', level: 'project' }),
      skill({ name: 'deploy', level: 'org' }),
      skill({ name: 'deploy', level: 'personal' }),
      skill({ name: 'lint', level: 'project' }),
    ];
    const resolved = resolveSkills(all);
    expect(resolved.skills.map((s) => `${s.name}:${s.level}`)).toEqual(['deploy:org', 'lint:project']);
    expect(resolved.shadowed.map((s) => `${s.skill.level}<${s.by}`).sort()).toEqual(['personal<org', 'project<org']);
  });

  it('expands /name with its arguments; an unknown /word is left alone', () => {
    expect(parseSlash('/release-notes 2.4 final')).toEqual({ name: 'release-notes', args: '2.4 final' });
    const skills = [skill({ name: 'release-notes', level: 'project' })];
    expect(expandSlash('/release-notes 2.4', skills)?.text).toContain('Body of release-notes (project) for 2.4.');
    expect(expandSlash('/model fast', skills)).toBeNull();
    expect(expandSlash('please /release-notes', skills)).toBeNull();
  });
});

describe('skills in a turn', () => {
  async function turn(input: string, skills: readonly LibrarySkill[], replies: Parameters<typeof scriptedModel>[0]) {
    const model = scriptedModel(replies);
    const ports = fakePorts({ model, clock: manualClock(1_000) });
    const runtime = createRuntime(ports, PROFILE, {
      jsonSchemaOf,
      extraToolSets: [noteTools({ writes: [], hangNext: false })],
      skills: source(skills),
    });
    const session = await runtime.createSession({ projectId: 'p1', title: 't', ceiling: CEILING });
    const result = await runtime.runTurn(session.id, input, person(), new AbortController().signal);
    return { model, result };
  }

  it('a /name prompt reaches the model with the skill instructions', async () => {
    const { model } = await turn('/greet Ada', [skill({ name: 'greet', level: 'personal' })], [[done('end_turn')]]);
    const opening = JSON.stringify(model.requests[0]?.messages.at(-1));
    expect(opening).toContain('/greet Ada');
    expect(opening).toContain('Body of greet (personal) for Ada.');
  });

  it('the listing offers each skill by description, and use_skill loads it', async () => {
    const skills = [
      skill({ name: 'triage', level: 'org', description: 'Sorts incoming bug reports by severity.' }),
      skill({ name: 'secret-only', level: 'project', disableModelInvocation: true }),
    ];
    const { model, result } = await turn('sort these bug reports', skills, [
      [{ type: 'tool_use', id: 'c1', name: 'use_skill', input: { name: 'triage' } }, done('tool_use')],
      [done('end_turn')],
    ]);
    const system = model.requests[0]?.system ?? '';
    expect(system).toContain('triage (org): Sorts incoming bug reports by severity.');
    expect(system).not.toContain('secret-only');
    expect(model.requests[0]?.tools.map((tool) => tool.name)).toContain('use_skill');
    const loaded = JSON.stringify(model.requests[1]?.messages.at(-1));
    expect(loaded).toContain('Body of triage (org)');
    expect(result.status).toBe('done');
  });

  it('use_skill refuses a person-only skill and finds no skill the source does not hold', async () => {
    const skills = [skill({ name: 'secret-only', level: 'project', disableModelInvocation: true })];
    const { model } = await turn('go', skills, [
      [
        { type: 'tool_use', id: 'c1', name: 'use_skill', input: { name: 'secret-only' } },
        { type: 'tool_use', id: 'c2', name: 'use_skill', input: { name: 'another-orgs-skill' } },
        done('tool_use'),
      ],
      [done('end_turn')],
    ]);
    const answers = JSON.stringify(model.requests[1]?.messages.at(-1));
    expect(answers).toContain('runs only when a person types /secret-only');
    expect(answers).toContain('no skill named another-orgs-skill is available');
  });
});
