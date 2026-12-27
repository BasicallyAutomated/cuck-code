/**
 * The tool is never offered first (A5.14): no surface profile lists its folder, a host that adds it puts it LAST
 * among the offered tools, and its description is the last-resort wording (says LAST RESORT, says twice that it does
 * not do the thing asked, says what `recorded: false` means). Each rule is a check over plain inputs, run against the
 * real registry (no violation) and against a mutant per rule (each must be caught).
 */
import {
  CAPABILITY_GAPS_FOLDER,
  FIND_TOOLS,
  REPORT_MISSING_TOOL,
  REPORT_MISSING_TOOL_DESCRIPTION,
  createCapabilityGapsToolSet,
  createCatalogue,
  type AnyAgentTool,
} from '@cuckcode/agent-runtime/tools';
import { PROFILES } from '@cuckcode/agent-runtime';
import { fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';

interface Registry {
  /** Folders every profile offers by default. */
  readonly profileFolders: readonly (readonly string[])[];
  /** The tools a host that added the folder offers, in order (find_tools last, as the catalogue does). */
  readonly offered: readonly string[];
  readonly description: string;
}

/** The rules; answers the ones broken. */
export function violations(registry: Registry): string[] {
  const broken: string[] = [];
  if (registry.profileFolders.some((folders) => folders.includes(CAPABILITY_GAPS_FOLDER)))
    broken.push('profile-lists-it');
  const real = registry.offered.filter((name) => name !== FIND_TOOLS);
  if (real.length > 1 && real.at(-1) !== REPORT_MISSING_TOOL) broken.push('not-last');
  if (!registry.description.startsWith('LAST RESORT')) broken.push('no-last-resort');
  if ((registry.description.match(/\bdoes NOT\b/g) ?? []).length < 2) broken.push('says-it-does-it');
  if (!registry.description.includes('recorded: false')) broken.push('silent-failure');
  return broken;
}

function realRegistry(): Registry {
  const ports = fakePorts({
    model: scriptedModel([]),
    toolHost: inProcessToolHost(createMemoryToolHost({ files: {} })),
    clock: manualClock(1),
  });
  const sink = { report: () => Promise.resolve({ recorded: true, repeat: false } as const) };
  const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) }, [createCapabilityGapsToolSet(sink)]);
  const withIt = catalogue.forFolders([...PROFILES.code.toolFolders, CAPABILITY_GAPS_FOLDER]);
  const tool: AnyAgentTool | undefined = catalogue.get(REPORT_MISSING_TOOL);
  return {
    profileFolders: Object.values(PROFILES).map((profile) => profile.toolFolders),
    offered: withIt.map((each) => each.name),
    description: tool?.description ?? '',
  };
}

describe('report_missing_tool is never offered first', () => {
  it('the real registry breaks no rule', () => {
    const registry = realRegistry();
    expect(registry.offered).toContain(REPORT_MISSING_TOOL);
    expect(violations(registry)).toEqual([]);
    expect(registry.description).toBe(REPORT_MISSING_TOOL_DESCRIPTION);
  });

  it('a default session does not offer it, and find_tools says it is only in the catalogue', async () => {
    const ports = fakePorts({
      model: scriptedModel([]),
      toolHost: inProcessToolHost(createMemoryToolHost({ files: {} })),
      clock: manualClock(1),
    });
    const sink = { report: () => Promise.resolve({ recorded: true, repeat: false } as const) };
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) }, [createCapabilityGapsToolSet(sink)]);
    for (const profile of Object.values(PROFILES)) {
      expect(catalogue.forFolders(profile.toolFolders).map((tool) => tool.name)).not.toContain(REPORT_MISSING_TOOL);
    }
    const finder = catalogue.forFolders(PROFILES.code.toolFolders).find((tool) => tool.name === FIND_TOOLS);
    const answer = await finder?.execute(
      {
        session: {} as never,
        ports,
        ledger: { kind: 'session', projectId: 'p', sessionId: 's' },
        signal: new AbortController().signal,
        emitPart: () => undefined,
      },
      { query: 'missing tool report' },
    );
    expect(answer).toMatchObject({ ok: true });
    const found = answer?.ok === true ? (answer.value as readonly { name: string; offered: boolean }[]) : [];
    expect(found.find((tool) => tool.name === REPORT_MISSING_TOOL)).toMatchObject({ offered: false });
  });

  const real = realRegistry();
  const mutants: readonly { readonly name: string; readonly breaks: string; readonly registry: Registry }[] = [
    {
      name: 'a profile lists the folder',
      breaks: 'profile-lists-it',
      registry: { ...real, profileFolders: [[...(real.profileFolders[0] ?? []), CAPABILITY_GAPS_FOLDER]] },
    },
    {
      name: 'offered ahead of the other tools',
      breaks: 'not-last',
      registry: {
        ...real,
        offered: [REPORT_MISSING_TOOL, ...real.offered.filter((name) => name !== REPORT_MISSING_TOOL)],
      },
    },
    {
      name: 'a description that does not say last resort',
      breaks: 'no-last-resort',
      registry: { ...real, description: real.description.replace('LAST RESORT', 'Use this when you want') },
    },
    {
      name: 'a description that promises the tool',
      breaks: 'says-it-does-it',
      registry: { ...real, description: real.description.replaceAll('does NOT', 'will') },
    },
    {
      name: 'a description that is silent about a failed report',
      breaks: 'silent-failure',
      registry: { ...real, description: real.description.replace('recorded: false', 'an error') },
    },
  ];
  for (const mutant of mutants) {
    it(`mutant "${mutant.name}" is caught (${mutant.breaks})`, () => {
      expect(violations(mutant.registry)).toContain(mutant.breaks);
    });
  }
});
