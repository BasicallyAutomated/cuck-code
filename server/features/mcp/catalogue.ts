/**
 * This app's MCP tool catalogue: what `/mcp` serves (./module.ts, filtered by a connection's scopes) and what a Claude
 * Code engine run of a session is lent over its own bridge (../sessions/claude-tools.ts: every tool here, beside the
 * machines tools). One list, so an engine run never has less than `/mcp`. A new tool is one line here; the registry
 * refuses it at start if it breaks the write rule (./registry.ts).
 */
import type { McpTool } from './registry.ts';
import { askHumanTool } from './tools/ask.ts';
import { readProjectDocumentTool, updateProjectDocumentTool } from './tools/documents.ts';
import { recallMemoryTool } from './tools/memory.ts';
import { correctTool, forgetTool, rememberTool } from './tools/memory-writes.ts';
import { getProjectTool, listProjectsTool, renameProjectTool, setTestCommandTool } from './tools/projects.ts';
import { checkApprovalTool, getAiAccountsTool, whoamiTool } from './tools/reads.ts';
import { listSessionsTool, readSessionTool } from './tools/sessions.ts';
import { createWorktreeTool, listWorktreesTool, wipeWorktreeTool } from './tools/worktrees.ts';

export const MCP_TOOLS: readonly McpTool[] = [
  whoamiTool,
  listProjectsTool,
  getProjectTool,
  getAiAccountsTool,
  checkApprovalTool,
  recallMemoryTool,
  readProjectDocumentTool,
  listSessionsTool,
  readSessionTool,
  listWorktreesTool,
  askHumanTool,
  renameProjectTool,
  setTestCommandTool,
  rememberTool,
  correctTool,
  forgetTool,
  updateProjectDocumentTool,
  createWorktreeTool,
  wipeWorktreeTool,
];
