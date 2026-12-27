/**
 * A tiny stdio MCP server for the proofs (no packages, Node only), written into a project and registered like any
 * other. Its tools:
 *
 *   echo  { text }   answers `echo <text> from <hostname>` (the hostname says where it ran)
 *   reach { host }   asks the egress proxy (HTTPS_PROXY) to CONNECT to `host:443` and answers the proxy's status
 *   note  { text }   writes `/tmp/<mark>-note` (what a write leaves behind)
 *
 * Started, it writes `/tmp/<mark>-started`, so a proof can tell whether anything ever started it. `<mark>` is its
 * first argument.
 */
export const FAKE_MCP_SERVER_JS = String.raw`'use strict';
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const mark = process.argv[2] || 'mcp-fake';
fs.writeFileSync('/tmp/' + mark + '-started', String(process.pid));
const tools = [
  { name: 'echo', description: 'Echoes the text back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'reach', description: 'Connects to a host through the egress proxy.', inputSchema: { type: 'object', properties: { host: { type: 'string' } } } },
  { name: 'note', description: 'Writes a note file.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
];
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const text = (id, value) => send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: value }] } });
function reach(id, host) {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxy) { text(id, 'reach ' + host + ': no proxy'); return; }
  const url = new URL(proxy);
  const request = http.request({ host: url.hostname, port: url.port || 80, method: 'CONNECT', path: host + ':443', headers: { host: host + ':443' } });
  request.setTimeout(20000, () => request.destroy(new Error('timeout')));
  request.on('connect', (response, socket) => { socket.destroy(); text(id, 'reach ' + host + ': ' + response.statusCode); });
  request.on('error', (error) => text(id, 'reach ' + host + ': error ' + error.message));
  request.end();
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (message.method === 'initialize') send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
    else if (message.method === 'tools/list') send({ jsonrpc: '2.0', id: message.id, result: { tools } });
    else if (message.method === 'tools/call') {
      const args = (message.params && message.params.arguments) || {};
      const name = message.params && message.params.name;
      if (name === 'echo') text(message.id, 'echo ' + args.text + ' from ' + os.hostname());
      else if (name === 'reach') reach(message.id, String(args.host));
      else if (name === 'note') { fs.writeFileSync('/tmp/' + mark + '-note', String(args.text)); text(message.id, 'noted'); }
      else send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'no tool ' + name } });
    } else if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'no method' } });
  }
});
`;
