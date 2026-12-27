/**
 * The composer's accent (2026-12-20: the text field's outline says which harness the chat runs on): the field's
 * shell carries it as `data-accent`, which its stylesheet colours (border, and the focus ring while typing); none: the
 * plain outline.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { AgentComposer } from './AgentComposer.tsx';

afterEach(cleanup);

const label = t('gallery.codingWorkspace.agentComposer.label');

function shellOf(props: Partial<Parameters<typeof AgentComposer>[0]>): HTMLElement {
  const { container } = render(
    <AgentComposer label={label} value="" onChange={vi.fn()} onSend={vi.fn()} onStop={vi.fn()} {...props} />,
  );
  const shell = container.querySelector<HTMLElement>('[data-ui="composer-field"]');
  if (shell === null) throw new Error('no composer field');
  return shell;
}

describe('AgentComposer accent', () => {
  it.each(['ember', 'moss', 'sky'] as const)('marks the field %s', (accent) => {
    expect(shellOf({ accent }).dataset['accent']).toBe(accent);
  });

  it('control: no accent, no mark (the plain outline)', () => {
    expect(shellOf({}).hasAttribute('data-accent')).toBe(false);
  });
});
