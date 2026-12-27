/**
 * Backlog phone-layout-deadspace: on a 360 × 740 phone the Code workspace's views (Session, Files with a file open,
 * Preview, More, and a view with only a line to say) each fill what the header and the views' tab row leave: the
 * content's box reaches the bottom of the workspace, so there is no dead strip under it. Real stylesheets
 * (phone.module.css, code.module.css, the chat kit's PhoneSession), the workspace's own wrapper, short content.
 */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { PhoneSession, type PhoneView } from '@cuckcode/chat-ui';
import code from '../../../src/features/code/code.module.css';
import styles from '../../../src/features/code/views/phone/phone.module.css';

afterEach(async () => {
  await cleanup();
});

function Screen({ first }: { readonly first: PhoneView }) {
  const [view, setView] = useState<PhoneView>(first);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', blockSize: '100dvh' }}>
      <header style={{ flex: 'none', blockSize: '3.5rem' }}>Header</header>
      <div className={code['workspace']} data-testid="workspace">
        <PhoneSession
          view={view}
          onViewChange={setView}
          views={[
            {
              value: 'session',
              panel: (
                <div className={code['agent-section']} data-testid="content">
                  <p>Session</p>
                </div>
              ),
            },
            {
              value: 'files',
              panel: (
                <div className={styles['files']} data-testid="content">
                  <button type="button">Back</button>
                  <div className={styles['viewer']} data-testid="viewer">
                    <pre style={{ overflow: 'auto' }}>{'one line\n'}</pre>
                  </div>
                </div>
              ),
            },
            {
              value: 'preview',
              panel: (
                <div className={styles['viewer']} data-testid="content">
                  <div>Preview</div>
                </div>
              ),
            },
            {
              value: 'more',
              panel: (
                <div className={styles['more']} data-testid="content">
                  <p>The plan</p>
                </div>
              ),
            },
            {
              value: 'terminal',
              panel: (
                <div className={styles['center']} data-testid="content">
                  <p>Nothing here</p>
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

const VIEWS = ['session', 'files', 'preview', 'more', 'terminal'] as const;

describe.each(VIEWS)('the phone workspace at 360 × 740, the %s view', (first) => {
  it('fills the space between the header and the bottom of the workspace', async () => {
    await page.viewport(360, 740);
    await render(<Screen first={first} />);
    const get = (id: string): DOMRect => {
      const element = document.querySelector(`[data-testid="${id}"]`);
      if (element === null) throw new Error(`no ${id}`);
      return element.getBoundingClientRect();
    };
    const panel = document.querySelector('[role="tabpanel"]')?.getBoundingClientRect();
    if (panel === undefined) throw new Error('no tabpanel');
    const content = get('content');
    const gap = panel.bottom - content.bottom;
    expect(panel.height).toBeGreaterThan(300);
    expect(content.top - panel.top).toBeLessThan(2);
    expect(gap, `dead space under the content: ${JSON.stringify({ panel, content })}`).toBeLessThan(2);
    if (first === 'files') expect(get('viewer').bottom).toBeGreaterThan(panel.bottom - 2);
  });
});
