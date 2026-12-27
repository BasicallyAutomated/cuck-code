/**
 * The settings dialog's groups: every section this build registers names its group (none falls into Advanced by
 * accident), each group's sections are in `order`, the group list matches the contract, and every address resolves —
 * `<group>`, `<group>/<section>` and an older bare `<section id>` (a notification, a palette command, the docs).
 * Every optional section is switched on here, so the check covers what any build can ship.
 */
import { describe, expect, it, vi } from 'vitest';
import { SETTINGS_GROUP_IDS } from '../../../src/api/contract/index.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { WORKBENCH_SETTINGS_GROUPS } from '../../../src/app/workbench/synthesize.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import {
  parseSettingsAddress,
  SETTINGS_GROUPS,
  SETTINGS_START,
  settingsAddress,
} from '../../../src/features/settings/settings-groups.ts';
import { groupOfSection, SETTINGS_SECTIONS } from '../../../src/features/settings/settings-registry.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    billing: { enabled: true },
    moderation: { blockMute: true, report: true },
    lifecycle: { autoUpdate: true },
    code: { enabled: true, localMode: true },
    notifications: { center: true, osNotifications: true },
    agents: { memory: true, personalization: true, import: true },
    approvals: { trustPolicies: true },
  }),
);

describe('settings groups', () => {
  it('lists the contract’s groups, each once, in navigation order', () => {
    expect(SETTINGS_GROUPS.map((group) => group.id)).toEqual([...SETTINGS_GROUP_IDS]);
    const orders = SETTINGS_GROUPS.map((group) => group.order);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
  });

  it('every workbench module names the group it would go in if a build placed it in Settings', () => {
    const groups: readonly string[] = SETTINGS_GROUP_IDS;
    const missing = Object.keys(WORKBENCH).filter((id) => {
      const group = WORKBENCH_SETTINGS_GROUPS[id];
      return group === undefined || !groups.includes(group);
    });
    expect(missing).toEqual([]);
  });

  it('every registered section names its group', () => {
    const declared = [...APP_FEATURES.settingsSections, ...SHELL_SETTINGS_SECTIONS];
    expect(declared.length).toBeGreaterThan(10);
    expect(declared.filter((section) => section.group === undefined).map((section) => section.id)).toEqual([]);
  });

  it('puts the sections where the design says, in order within each group', () => {
    const byGroup = Object.fromEntries(
      SETTINGS_GROUP_IDS.map((group) => [
        group,
        SETTINGS_SECTIONS.filter((section) => section.group === group).map((section) => section.id),
      ]),
    );
    // The time zone (2026-12-12: times in it, not UTC) sits between the chat's switches and notifications.
    expect(byGroup['general']?.slice(0, 3)).toEqual(['chat', 'time-zone', 'notifications']);
    expect(byGroup['general']?.at(-1)).toBe('about');
    expect(byGroup['appearance']).toEqual(['look', 'accessibility', 'shell-language']);
    expect(byGroup['ai']).toEqual(
      expect.arrayContaining(['workbench-myAccounts', 'workbench-myClaudeAccounts', 'agents-personalization']),
    );
    expect(byGroup['machines']).toEqual([
      'shell-local-workers',
      'shell-local-server',
      'shell-local-folders',
      'shell-local-swarm',
    ]);
    expect(byGroup['connections']).toEqual([
      'shell-app-link',
      'mcp-connections',
      'code-mcp-servers',
      'code-credentials',
      'shell-local-network',
    ]);
    // Upload limits (2026-12-11: a big project upload failed) sit with the other data sections.
    expect(byGroup['data']).toEqual(['agents-memory', 'agents-import', 'code-upload-limits']);
    expect(byGroup['privacy']?.slice(0, 3)).toEqual(['dataPrivacy', 'approvals-trust', 'governance']);
    expect(byGroup['advanced']).toEqual(['capability-gaps']);
    for (const group of SETTINGS_GROUP_IDS) {
      const orders = SETTINGS_SECTIONS.filter((section) => section.group === group).map((section) => section.order);
      expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    }
    // Merged away: their content lives in another section now.
    expect(SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('memory-all');
    expect(SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('shell-system-notifications');
  });

  it('offers a desktop-only section only where the platform has it', () => {
    const server = SETTINGS_SECTIONS.find((section) => section.id === 'shell-local-server');
    const folders = SETTINGS_SECTIONS.find((section) => section.id === 'shell-local-folders');
    const web = {} as Parameters<NonNullable<typeof server>['available']>[0];
    expect(server?.available(web)).toBe(false);
    expect(folders?.available(web)).toBe(false);
    expect(SETTINGS_SECTIONS.find((section) => section.id === 'chat')?.available(web)).toBe(true);
  });
});

describe('settings addresses', () => {
  it('resolves every registered section id, as an older bare link and in its group', () => {
    // No section shares a group's id (a bare id would be read as the group).
    const groups: readonly string[] = SETTINGS_GROUP_IDS;
    expect(SETTINGS_SECTIONS.filter((section) => groups.includes(section.id))).toEqual([]);
    for (const section of SETTINGS_SECTIONS) {
      const location = { group: section.group, section: section.id };
      expect(parseSettingsAddress(section.id, groupOfSection)).toEqual(location);
      expect(parseSettingsAddress(settingsAddress(location), groupOfSection)).toEqual(location);
    }
  });

  it('sends a merged section’s old links to where it lives now', () => {
    expect(parseSettingsAddress('memory-all', groupOfSection)).toEqual({ group: 'data', section: 'agents-memory' });
    expect(parseSettingsAddress('shell-system-notifications', groupOfSection)).toEqual({
      group: 'general',
      section: 'notifications',
    });
    // The workbench's own links (src/app/workbench/addresses.ts) are bare section ids.
    expect(parseSettingsAddress('workbench-myAccounts', groupOfSection)).toEqual({
      group: 'ai',
      section: 'workbench-myAccounts',
    });
  });

  it('opens a group, and the start for anything it cannot place', () => {
    expect(parseSettingsAddress('connections', groupOfSection)).toEqual({ group: 'connections', section: null });
    expect(parseSettingsAddress('connections/general', groupOfSection)).toEqual({
      group: 'connections',
      section: null,
    });
    expect(parseSettingsAddress('', groupOfSection)).toBe(SETTINGS_START);
    expect(parseSettingsAddress(null, groupOfSection)).toBe(SETTINGS_START);
    expect(parseSettingsAddress('no-such-section', groupOfSection)).toBe(SETTINGS_START);
    expect(settingsAddress(SETTINGS_START)).toBe('');
  });
});
