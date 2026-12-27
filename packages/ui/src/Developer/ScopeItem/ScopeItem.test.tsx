import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ScopeItem } from './ScopeItem.tsx';

afterEach(cleanup);

describe('ScopeItem', () => {
  it('says what it allows, why, its machine name, and calls out a sensitive one', () => {
    render(
      <ul>
        <ScopeItem
          scope={{
            id: 'm',
            title: t('platform.scopes.messagesRead.title'),
            description: t('platform.scopes.messagesRead.description'),
            sensitive: true,
            code: 'messages:read',
          }}
        />
        <ScopeItem scope={{ id: 'p', title: t('platform.scopes.profileRead.title') }} />
      </ul>,
    );
    const [sensitive, plain] = screen.getAllByRole('listitem');
    expect(sensitive).toHaveTextContent(t('platform.scopes.messagesRead.title'));
    expect(sensitive).toHaveTextContent(t('platform.scopes.messagesRead.description'));
    expect(sensitive).toHaveTextContent('messages:read');
    expect(sensitive).toHaveTextContent(t('ui.scopeItem.sensitive'));
    expect(plain).not.toHaveTextContent(t('ui.scopeItem.sensitive'));
  });
});
