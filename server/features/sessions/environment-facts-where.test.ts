/**
 * The "where things are" line of the environment facts (backlog C2-shell-browser-11, E1-lanes-git-08): the agent is
 * told where the server logs go and that /tmp does not survive between commands, so it keeps scratch in the project.
 */
import { describe, expect, it } from 'vitest';
import { environmentFactsText, readHostFacts, type HostProbe } from './environment-facts.ts';

const probe: HostProbe = {
  hostname: () => 'box',
  interfaces: () => ({
    eth0: [{ address: '10.0.0.2', family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null }],
  }),
  os: () => 'linux 6.8',
  inContainer: () => false,
};

describe('environment facts: where things are', () => {
  it('says where the logs go and where scratch lives', () => {
    const text = environmentFactsText(readHostFacts(probe), []);
    expect(text).toContain('Where things are:');
    expect(text).toContain('`logs/engine.log` in the app folder');
    expect(text).toContain("`.cuckcode/scratch/`: /tmp is private to each command's sandbox");
  });
});
