/**
 * A project's own `.mcp.json` (Claude Code's project MCP file, usually from an imported project; DESIGN § Legacy
 * project import): READ as suggestions a person may register, and nothing else. Nothing here connects, runs or
 * enables a server; the session resolver (./access.ts) never reads this file at all.
 */
import type { McpServerSuggestion } from '../../../src/api/contract/index.ts';
import { NodeFs } from '../../../packages/tool-host/src/node/index.ts';

export const MCP_JSON = '.mcp.json';
const MAX_SUGGESTIONS = 40;
const MAX_BYTES = 256 * 1024;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The servers a `.mcp.json` names, as suggestions (malformed entries skipped). */
export function parseMcpJson(text: string, source = MCP_JSON): readonly Omit<McpServerSuggestion, 'registered'>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const servers = isRecord(parsed) ? parsed['mcpServers'] : undefined;
  if (!isRecord(servers)) return [];
  const out: Omit<McpServerSuggestion, 'registered'>[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    if (out.length >= MAX_SUGGESTIONS || !isRecord(raw) || name.length > 120) continue;
    const url = typeof raw['url'] === 'string' ? raw['url'].slice(0, 2000) : null;
    const command = typeof raw['command'] === 'string' ? raw['command'].slice(0, 200) : null;
    const args = Array.isArray(raw['args'])
      ? (raw['args'] as readonly unknown[]).filter((arg): arg is string => typeof arg === 'string').slice(0, 32)
      : [];
    if (command !== null) out.push({ name, transport: 'stdio', command, args, url: null, source });
    else if (url !== null) out.push({ name, transport: 'http', command: null, args: [], url, source });
  }
  return out;
}

/** The project folder's `.mcp.json` as suggestions (none when it is absent, too large or unreadable). */
export async function projectSuggestions(dir: string): Promise<readonly Omit<McpServerSuggestion, 'registered'>[]> {
  try {
    const fs = await NodeFs.create(dir);
    const stat = await fs.stat(MCP_JSON);
    if (stat === null || stat.size > MAX_BYTES) return [];
    return parseMcpJson(new TextDecoder().decode(await fs.readFile(MCP_JSON)));
  } catch {
    return [];
  }
}
