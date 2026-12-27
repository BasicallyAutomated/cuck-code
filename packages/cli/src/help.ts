/** `--help`: usage, commands, options and examples, from the copy module (src/copy/en/cli.ts). */
import { COMMAND } from './brand.ts';
import { say } from './copy.ts';
import type { Painter } from './terminal/colors.ts';

const rows = (entries: readonly (readonly [string, string])[]): string => {
  const width = Math.max(...entries.map(([name]) => name.length));
  return entries.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`).join('\n');
};

export function helpText(painter: Painter): string {
  const title = (text: string) => painter.bold(text);
  const commands = rows([
    [`${COMMAND} [prompt]`, say('help.commands.interactive')],
    [`${COMMAND} -p "<prompt>"`, say('help.commands.print')],
    [`${COMMAND} config …`, say('help.commands.config')],
    [`${COMMAND} doctor`, say('help.commands.doctor')],
    [`${COMMAND} env`, say('help.commands.env')],
    [`${COMMAND} import <folder>`, say('help.commands.import')],
    [`${COMMAND} open`, say('help.commands.open')],
    [`${COMMAND} serve`, say('help.commands.serve')],
    [`${COMMAND} mcp`, say('help.commands.mcp')],
    [`${COMMAND} claude [--project <id>] [-- …]`, say('help.commands.claude')],
    [`${COMMAND} init [--yes]`, say('help.commands.init')],
    [`${COMMAND} transfer [--out <file.zip>]`, say('help.commands.transfer')],
    [`${COMMAND} tree list|get|sync|push|wipe`, say('help.commands.tree')],
  ]);
  const options = rows([
    ['-p, --print <prompt>', say('help.options.print')],
    ['--output-format <format>', say('help.options.outputFormat')],
    ['--permission-mode <mode>', say('help.options.permissionMode')],
    ['--allow-bypass', say('help.options.allowBypass')],
    ['--allowedTools <tools>', say('help.options.allowedTools')],
    ['--disallowedTools <tools>', say('help.options.disallowedTools')],
    ['-c, --continue', say('help.options.continue')],
    ['-r, --resume <id>', say('help.options.resume')],
    ['--max-turns <n>', say('help.options.maxTurns')],
    ['--model <id>', say('help.options.model')],
    ['--add-dir <dir>', say('help.options.addDir')],
    ['--append-system-prompt <text>', say('help.options.appendSystemPrompt')],
    ['--append-system-prompt-file <file>', say('help.options.appendSystemPromptFile')],
    ['--output-style <name>', say('help.options.outputStyle')],
    ['--root <dir>', say('help.options.root')],
    ['--server <url>', say('help.options.server')],
    ['--mock', say('help.options.mock')],
    ['--mock-workspace <kind>', say('help.options.mockWorkspace')],
    ['-y, --yes', say('help.options.yes')],
    ['--verbose', say('help.options.verbose')],
    ['-v, --version', say('help.options.version')],
    ['-h, --help', say('help.options.help')],
  ]);
  const examples = (
    [
      [say('help.examples.interactive'), COMMAND],
      [say('help.examples.print'), `${COMMAND} -p "explain src/format.ts"`],
      [
        say('help.examples.ci'),
        `${COMMAND} -p "fix the failing test" --output-format json --permission-mode acceptEdits --allowedTools test.run`,
      ],
      [say('help.examples.mock'), `${COMMAND} --mock`],
    ] as const
  )
    .map(([text, line]) => `  ${painter.dim(`# ${text}`)}\n  ${line}`)
    .join('\n');
  return [
    say('help.usage'),
    '',
    say('help.intro'),
    '',
    title(say('help.commandsTitle')),
    commands,
    '',
    title(say('help.optionsTitle')),
    options,
    '',
    title(say('help.examplesTitle')),
    examples,
    '',
    painter.dim(say('help.more')),
    '',
  ].join('\n');
}
