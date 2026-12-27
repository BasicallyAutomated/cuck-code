/**
 * The layout in every agent's instructions (A1.21): an instruction source decorator that adds the project's layout to
 * the person's user-level file, so it reaches every session whatever the project's own files say, without a change to
 * how instructions load. The project's files keep precedence over it (they load after the user-level file).
 */
import type { InstructionSource } from '../instructions/index.ts';
import { layoutText, type ProjectLayout } from './layout.ts';

export function withLayoutInstructions(
  source: InstructionSource,
  layout: ProjectLayout,
  projectFolder: string,
): InstructionSource {
  const text = layoutText(layout, projectFolder);
  return {
    read: (path) => source.read(path),
    glob: (pattern) => source.glob(pattern),
    write: (path, content) => source.write(path, content),
    ...(source.appendUser === undefined
      ? {}
      : { appendUser: (line: string) => source.appendUser?.(line) ?? Promise.resolve('') }),
    async readUser() {
      const user = await source.readUser();
      if (user === null) return { label: 'project layout', content: text };
      return { label: user.label, content: `${user.content.trimEnd()}\n\n${text}` };
    },
  };
}
