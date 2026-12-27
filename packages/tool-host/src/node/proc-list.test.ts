import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { NodeProcessList, parseNetTcp, parsePs, parseSs } from './proc-list.ts';

describe('proc.list', () => {
  it('finds a spawned child by name and by the port it listens on', async () => {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = spawn(
        process.execPath,
        [
          '-e',
          "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);setInterval(()=>{},1000)})// proclist-marker",
        ],
        { stdio: ['ignore', 'pipe', 'ignore'] },
      );
      probe.once('error', reject);
      probe.stdout.once('data', (chunk: Buffer) => {
        resolve(Number(chunk.toString().trim()));
      });
      cleanup.push(() => probe.kill());
    });
    try {
      const lister = new NodeProcessList();
      const signal = new AbortController().signal;
      const byName = await lister.list({ name: 'proclist-marker' }, signal);
      expect(byName.processes.length).toBeGreaterThan(0);
      const byPort = await lister.list({ port }, signal);
      expect(byPort.processes.map((entry) => entry.command).join('\n')).toContain('proclist-marker');
      expect(byPort.processes[0]?.ports).toContain(port);
    } finally {
      for (const stop of cleanup.splice(0)) stop();
    }
  });

  it('parses ps, ss and /proc/net/tcp output', () => {
    expect(parsePs('  12 node server.js --x\n 3 sh\n')).toEqual([
      { pid: 12, command: 'node server.js --x' },
      { pid: 3, command: 'sh' },
    ]);
    expect(parseSs('LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=77,fd=19))\n')).toEqual([
      { port: 5173, pid: 77 },
    ]);
    const net =
      '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n' +
      '   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1 x\n' +
      '   1: 0100007F:1436 0100007F:9999 01 00000000:00000000 00:00000000 00000000  1000        0 4243 1 x\n';
    expect(parseNetTcp(net)).toEqual([{ port: 5173, inode: '4242' }]);
  });
});

const cleanup: (() => void)[] = [];
