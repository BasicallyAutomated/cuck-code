/**
 * The `claude` launcher's copy (packages/cli/src/claude, A4h.5). Like ./cli.ts: the command-line app's only, never in
 * a web bundle, English, `{app}` and `{command}` filled for every string. Tone: docs/design-bible/02-voice-and-copy.md.
 */
export const cliClaude = {
  help: {
    usage:
      'Usage: {command} claude [--project <id>] [--server <url>] [-- <claude options>]\n       {command} claude --resume <session id> [-- <claude options>]\n       {command} claude setup [--project <id>] [--at <folder> | --worktrees] [--untrack] [--no-mcp]\n       {command} claude sign-in [--project <id> | --account <id> | --folder <path>]\n       {command} claude status [--project <id> | --account <id> | --folder <path>]',
    intro:
      'Starts Claude Code in this folder as the Claude account its project is assigned (or your default account, when the project has none and you set one), and only that account. On this computer it uses the same account folder as {app}’s own Claude Code runs, so its sessions show in {app} and {app}’s show here. --resume reopens one of {app}’s sessions in Claude Code (the command its menu shows). A folder is this project’s when it is linked to it, sits under a linked folder (its place there is the run’s focus) or is a git worktree of a linked checkout. setup writes this project’s Claude Code settings at the git checkout’s top (or --at <folder>, or every worktree with --worktrees): SessionStart and SessionEnd hooks for {app}’s memory that also hand {app} the run’s transcript (in .claude/settings.local.json, which git is told to ignore, since they name your project), and {app}’s MCP server in .mcp.json, all naming the project. So even a plain `claude` here, in a subfolder or a worktree shares {app}’s memory and shows as a session in {app}; {command} claude does it too. sign-in runs Claude Code’s own sign-in for that account in this terminal, once; status asks Claude Code whether the account is signed in. An account that is your own Anthropic key needs no sign-in.',
  },
  errors: {
    noProject:
      'No project is linked to this folder, a folder above it or the main checkout of its git worktree. Pass --project <id>, or start {command} here once.',
    atWithWorktrees: '--at names one folder; leave out --worktrees.',
    unassigned:
      'No Claude account is assigned to this project and you have no default, so Claude Code was not started. Pick one in Settings › Claude Code accounts.',
    notInstalled:
      'Claude Code is not installed here (no `{binary}` on the PATH). Install it, then run {command} claude again.',
    unknownFlag: 'Unknown option {flag}. Put options for Claude Code after --.',
    missingValue: '{flag} needs a value.',
    unknownAccount: 'You have no Claude subscription account {account}. See Settings › Claude Code accounts.',
    keyNoSignIn: '{account} is an Anthropic key: it needs no sign-in. Claude Code runs on that key.',
    folderNotAbsolute: '--folder needs a full path, not {folder}.',
    folderNotPlain: '{folder} is not a plain folder you own, so it was not used.',
    oneTarget: 'Name one account: --project, --account or --folder.',
    resumeElsewhere:
      'That session runs in {app} on another computer: open this terminal there (where its account folder is) to resume it.',
    resumeWithProject: '--resume names the session; leave out --project.',
    resumeOtherAccount:
      'That session’s Claude Code session is under another account, and this project now runs as {account}: it was not reopened as a different account.',
    unknownHook: 'Unknown hook {hook}. The hooks are: session-start, session-end.',
  },
  resuming: 'Resuming {app} session {session} in Claude Code as {account}.',
  setup: {
    wrote:
      'Wrote {app}’s Claude Code settings in {files}: SessionStart and SessionEnd hooks for its memory and its MCP server, naming the project.',
    unchanged: '{app}’s Claude Code settings are already in {folder}.',
    notJson: '{file} is not JSON, so it was left as it is: add {app}’s settings to it by hand.',
    refusedLocal:
      'git tracks {file}, so the hooks written there (they name your project id) would be committed for everyone, and excluding it in info/exclude does nothing for a tracked file. Nothing was written there. Run `{command} claude setup --untrack` to stop tracking that one file (git rm --cached; then commit its removal).',
    refusedMcp:
      'git tracks {file}, so {app}’s MCP server entry written there (it names your project id) would be committed for everyone. Nothing was written there. Add --untrack to stop tracking it (git rm --cached; committing the removal takes it out of the repository for everyone), or --no-mcp to leave the MCP server out.',
    untracked:
      'Stopped tracking {file} (git rm --cached, that file only) and kept it out of git in info/exclude: commit its removal.',
    launchRefused: 'Claude Code starts without {app}’s hooks in {file}: see `{command} claude setup` for why.',
  },
  folderLabel: 'the account in {folder}',
  starting: 'Starting Claude Code as {account}.',
  startingOnKey: 'Starting Claude Code on {account} (an Anthropic key, billed to it).',
  viaDefault: '{account} is your default Claude account: this project has none of its own.',
  signIn: {
    starting:
      'Claude Code’s own sign-in starts now for {account}. Sign in there; {app} never sees what you enter or the sign-in it keeps.',
    done: '{account} is signed in for Claude Code.',
    failed: 'Claude Code’s sign-in for {account} did not finish, so it is not signed in.',
  },
  status: {
    installed: 'Claude Code {version} is installed.',
    apiKey: '{account} is an Anthropic key: nothing to sign in.',
    signedIn: '{account} is signed in.',
    notSignedIn: '{account} is not signed in. Run {command} claude sign-in for it.',
    unknown: 'Claude Code did not say whether {account} is signed in.',
  },
} as const;
