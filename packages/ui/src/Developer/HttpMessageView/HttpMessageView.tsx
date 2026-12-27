/**
 * HttpMessageView — one HTTP message as sent (the props' JSDoc in ../../types.ts says when to use it): its start line
 * (method and URL, or the status), its headers as a term/value list in monospace, and its body in a CodeBlock
 * (pretty-printed JSON when it parses).
 */
import { t } from '../../adapters/strings.ts';
import type { HttpMessageViewProps } from '../../types.ts';
import { CodeBlock } from '../../CodeBlock/CodeBlock.tsx';
import { MethodBadge } from '../MethodBadge/MethodBadge.tsx';
import styles from './HttpMessageView.module.css';

/** The body as shown: JSON pretty-printed, anything else as it came. */
function readable(body: string): { readonly text: string; readonly json: boolean } {
  try {
    return { text: JSON.stringify(JSON.parse(body), null, 2), json: true };
  } catch {
    return { text: body, json: false };
  }
}

export function HttpMessageView(props: HttpMessageViewProps) {
  const body = readable(props.body);
  const ok = props.kind === 'response' && props.status >= 200 && props.status < 300;
  return (
    <div className={styles['http-message-view']} data-ui="http-message-view">
      <div className={styles['start']}>
        {props.kind === 'request' ? (
          <>
            <MethodBadge method={props.method} />
            <code className={styles['url']}>{props.url}</code>
          </>
        ) : (
          <span className={styles['status']} data-ok={ok ? '' : undefined}>
            {t('ui.httpMessageView.status', { status: props.status })}
          </span>
        )}
      </div>
      <dl className={styles['headers']} aria-label={t('ui.httpMessageView.headers')}>
        {props.headers.map((header, index) => (
          <div key={`${header.name}:${String(index)}`} className={styles['header']}>
            <dt>{header.name}</dt>
            <dd>{header.value}</dd>
          </div>
        ))}
      </dl>
      {props.body === '' ? (
        <p className={styles['empty']}>{t('ui.httpMessageView.noBody')}</p>
      ) : (
        <CodeBlock code={body.text} {...(body.json ? { language: 'json' } : {})} collapsedLines={18}>
          {body.text}
        </CodeBlock>
      )}
    </div>
  );
}
