/**
 * EndpointDetail — one endpoint documented (the props' JSDoc in ../../types.ts says when to use it): the method and
 * path as its heading, the summary and who may call it, then Parameters, Request body, Response and Examples, each a
 * titled part only when it has something.
 */
import { useId, type ReactNode } from 'react';
import { t } from '../../adapters/strings.ts';
import type { EndpointDetailProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { CodeBlock } from '../../CodeBlock/CodeBlock.tsx';
import { Heading } from '../../Heading/Heading.tsx';
import { MethodBadge } from '../MethodBadge/MethodBadge.tsx';
import { ParamTable } from '../ParamTable/ParamTable.tsx';
import { SchemaView } from '../SchemaView/SchemaView.tsx';
import styles from './EndpointDetail.module.css';

export function EndpointDetail({
  method,
  path,
  summary,
  anonymous = false,
  params,
  requestBody = null,
  response = null,
  examples = [],
  headingLevel = 2,
}: EndpointDetailProps) {
  const id = useId();
  const sub = headingLevel === 2 ? 3 : 4;
  const part = (key: string, title: string, body: ReactNode) => (
    <div className={styles['part']}>
      <Heading level={sub} size="sm" id={`${id}-${key}`}>
        {title}
      </Heading>
      {body}
    </div>
  );
  return (
    <article className={styles['endpoint-detail']} data-ui="endpoint-detail" aria-labelledby={`${id}-title`}>
      <header className={styles['header']}>
        <Heading level={headingLevel} size="lg" id={`${id}-title`}>
          <span className={styles['title']}>
            <MethodBadge method={method} /> <code className={styles['path']}>{path}</code>
          </span>
        </Heading>
        <span className={styles['meta']}>
          {summary === undefined ? null : <span className={styles['summary']}>{summary}</span>}
          <Badge tone={anonymous ? 'neutral' : 'accent'}>
            {anonymous ? t('ui.endpointDetail.anonymous') : t('ui.endpointDetail.signedIn')}
          </Badge>
        </span>
      </header>
      {part(
        'params',
        t('ui.endpointDetail.parameters'),
        <ParamTable
          label={t('ui.endpointDetail.parameters')}
          params={params}
          empty={t('ui.endpointDetail.noParameters')}
        />,
      )}
      {requestBody === null
        ? null
        : part(
            'body',
            t('ui.endpointDetail.requestBody'),
            <SchemaView label={t('ui.endpointDetail.requestBody')} schema={requestBody} />,
          )}
      {response === null
        ? null
        : part(
            'response',
            t('ui.endpointDetail.response'),
            <SchemaView label={t('ui.endpointDetail.response')} schema={response} />,
          )}
      {examples.length === 0
        ? null
        : part(
            'examples',
            t('ui.endpointDetail.examples'),
            examples.map((example) => (
              <div key={example.id} className={styles['example']}>
                <span className={styles['example-label']}>{example.label}</span>
                <CodeBlock
                  code={example.code}
                  {...(example.language === undefined ? {} : { language: example.language })}
                >
                  {example.code}
                </CodeBlock>
              </div>
            )),
          )}
    </article>
  );
}
