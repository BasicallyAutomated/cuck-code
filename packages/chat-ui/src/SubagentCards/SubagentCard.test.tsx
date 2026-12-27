import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { formatNames } from '@cuckcode/ui/internal/Chat/format.ts';
import type { CrewMemberView } from '../adapters/session.ts';
import { crewRows } from '../CrewTree/crewTree.ts';
import { SubagentCard } from './SubagentCard.tsx';

afterEach(cleanup);

const member = (patch: Partial<CrewMemberView>): CrewMemberView => ({
  subagentId: 's1',
  parentId: null,
  role: 'coder',
  title: 'Part a',
  mode: 'acceptEdits',
  modelId: 'm',
  modelReason: null,
  status: 'working',
  ...patch,
});

function draw(view: CrewMemberView) {
  const [row] = crewRows([view]);
  if (row === undefined) throw new Error('no row');
  render(<SubagentCard row={row} onAction={() => undefined} onOpen={() => undefined} />);
}

describe('SubagentCard checks (A2b.16)', () => {
  it('names the checks its task runs, the required ones marked, and the task’s risk', () => {
    draw(
      member({
        checks: {
          risk: 'high',
          checks: [
            { kind: 'reviewer', run: true, required: true },
            { kind: 'supervisor', run: true, required: false },
            { kind: 'mutation', run: false, required: false },
          ],
        },
      }),
    );
    const kinds = formatNames([
      t('ui.chat.crew.card.checks.required', { kind: t('ui.chat.crew.card.checks.kind.reviewer') }),
      t('ui.chat.crew.card.checks.kind.supervisor'),
    ]);
    const line = `${t('ui.chat.crew.card.checks.runs', { kinds })} ${t('ui.chat.crew.separator')} ${t('ui.chat.crew.card.checks.risk.high')}`;
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(t('ui.chat.crew.card.checks.kind.mutation'), 'u'))).toBeNull();
  });

  it('says no extra checks when the plan runs none', () => {
    draw(member({ checks: { risk: 'low', checks: [{ kind: 'reviewer', run: false, required: false }] } }));
    expect(
      screen.getByText(
        `${t('ui.chat.crew.card.checks.none')} ${t('ui.chat.crew.separator')} ${t('ui.chat.crew.card.checks.risk.low')}`,
      ),
    ).toBeInTheDocument();
  });

  it('says nothing about checks before its task is planned', () => {
    draw(member({ checks: null }));
    expect(document.querySelector('[data-ui="subagent-checks"]')).toBeNull();
  });
});
