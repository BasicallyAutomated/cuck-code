/**
 * A2c.6: the pick on a Choices page draws as a card in the turn it started (src/features/code/views/choices/
 * pick-renderer.ts): the option picked as the subject, the question it answered, "Picked" and when. Without the
 * renderer the kit draws nothing for the kind (the negative control).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentPartsProvider, AgentPartView } from '@cuckcode/ui';
import type { ChoicePickPart } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { choicePickRenderers } from '../../../../src/features/code/views/choices/pick-renderer.ts';

afterEach(() => {
  cleanup();
});

const part: ChoicePickPart = {
  type: 'choice_pick',
  id: 'choice-pick-1',
  choiceId: '0b6f5a52-4f7e-4a59-9a3c-2d6f1b9f6e11',
  question: 'Which layout?',
  option: { id: 'o2', title: 'List', description: null },
  optionCount: 2,
  pickedAt: '2026-11-16T10:00:00.000Z',
};

describe('the choice_pick card', () => {
  it('shows the picked option, the question and that it was picked', () => {
    render(
      <AgentPartsProvider value={{ renderers: choicePickRenderers() }}>
        <AgentPartView part={part} />
      </AgentPartsProvider>,
    );
    const card = screen.getByRole('group', { name: new RegExp(`^${t('code.choices.pickPart.kind')}`) });
    expect(card).toHaveTextContent('List');
    expect(card).toHaveTextContent('Which layout?');
    expect(card).toHaveTextContent(String(t('code.choices.pickPart.status')));
  });

  it('without the renderer the kit draws nothing for the kind', () => {
    const { container } = render(
      <AgentPartsProvider value={{}}>
        <AgentPartView part={part} />
      </AgentPartsProvider>,
    );
    expect(container).not.toHaveTextContent('List');
  });
});
