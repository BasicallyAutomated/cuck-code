import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SESSION_MODES } from '../../../../src/features/code/views/Modes.data.ts';

// 2026-11-25: the phone offered only Ask, Accept edits and Plan while the desk offered all five.
// 2026-12-11: the phone's chat is
// the one chat, so its modes are the one composer's.
describe('the phone chat offers the same permission modes as the desk', () => {
  const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8');
  const phone = read('src/features/code/views/phone/PhoneChat.tsx');
  const composer = read('src/features/code/views/chat/OneChatComposer.tsx');

  it('uses the shared SESSION_MODES list', () => {
    // The phone's composer is the one chat's, whose options menu offers SESSION_MODES.
    expect(phone).toMatch(/<OneChatComposer\b/);
    expect(composer).toMatch(/modes=\{SESSION_MODES\}/);
    expect(SESSION_MODES).toEqual(['plan', 'ask', 'acceptEdits', 'auto', 'bypass']);
  });

  it('keeps no hand-written short list (negative control: the old three-mode array)', () => {
    for (const source of [phone, composer]) expect(source).not.toMatch(/\[\s*'ask',\s*'acceptEdits',\s*'plan'\s*\]/);
  });
});
