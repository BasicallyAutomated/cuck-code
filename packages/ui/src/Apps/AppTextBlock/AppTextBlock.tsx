/** AppTextBlock — an app's plain paragraphs (the props' JSDoc in ../../types.ts says when to use it). */
import type { AppTextBlockProps } from '../../types.ts';
import { Stack } from '../../Stack/Stack.tsx';
import { Text } from '../../Text/Text.tsx';

/** The text's paragraphs (blank lines separate them), each with where it starts (a stable key). */
function paragraphsOf(text: string): { readonly at: number; readonly text: string }[] {
  const out: { at: number; text: string }[] = [];
  let at = 0;
  for (const part of text.split(/\n\s*\n/)) {
    const trimmed = part.trim();
    if (trimmed !== '') out.push({ at, text: trimmed });
    at += part.length + 2;
  }
  return out;
}

export function AppTextBlock({ block }: AppTextBlockProps) {
  return (
    <Stack gap="2">
      {paragraphsOf(block.text).map((paragraph) => (
        <Text key={paragraph.at} as="p" tone={block.tone === 'muted' ? 'muted' : 'default'}>
          {paragraph.text}
        </Text>
      ))}
    </Stack>
  );
}
