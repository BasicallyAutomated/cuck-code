import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { prettyJson } from '@cuckcode/ui/internal/Chat/format.ts';
import { ToolCallCard } from './ToolCallCard.tsx';

afterEach(cleanup);

function nth<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`no item ${String(index)}`);
  return value;
}

describe('prettyJson', () => {
  it('indents valid JSON and passes anything else through', () => {
    expect(prettyJson('{"a":1}')).toEqual({ code: '{\n  "a": 1\n}', json: true });
    expect(prettyJson('plain text')).toEqual({ code: 'plain text', json: false });
  });
});

describe('ToolCallCard', () => {
  it('names the tool and its status in words, collapsed by default', () => {
    render(<ToolCallCard name="get_weather" status="running" input='{"city":"x"}' />);
    const header = screen.getByRole('button', { expanded: false });
    expect(header).toHaveTextContent(t('ui.toolCallCard.tool'));
    expect(header).toHaveTextContent('get_weather');
    expect(header).toHaveTextContent(t('ui.toolCallCard.status.running'));
    expect(screen.queryByText(t('ui.toolCallCard.input'))).toBeNull();
  });

  it('opens to the arguments and the result as JSON code blocks', async () => {
    const user = userEvent.setup();
    render(<ToolCallCard name="search" status="done" durationMs={1_240} input='{"q":"swallows"}' output='{"n":2}' />);
    const header = screen.getByRole('button', { expanded: false });
    expect(header).toHaveTextContent(t('ui.toolCallCard.status.done'));
    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(t('ui.toolCallCard.input'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.toolCallCard.output'))).toBeInTheDocument();
    const regions = screen.getAllByRole('region', { name: t('ui.codeBlock.region', { language: 'json' }) });
    expect(regions).toHaveLength(2);
    expect(within(nth(regions, 1)).getByText(/"n": 2/)).toBeInTheDocument();
  });

  it('shows a failure in words and renders a custom result in place of the raw output', () => {
    render(
      <ToolCallCard name="send" status="error" input="{}" output="raw" defaultOpen>
        <p>rendered result</p>
      </ToolCallCard>,
    );
    expect(screen.getByRole('button', { expanded: true })).toHaveTextContent(t('ui.toolCallCard.status.error'));
    expect(screen.getByText('rendered result')).toBeInTheDocument();
    expect(screen.queryByText('raw')).toBeNull();
  });
});
