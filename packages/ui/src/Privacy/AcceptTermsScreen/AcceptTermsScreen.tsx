/**
 * AcceptTermsScreen — the blocking "updated terms" screen (props and when to use it: ../../types.ts): a
 * BlockingScreen whose extra content is the updated documents (a RowList: each with its version and effective date,
 * and Read, described by its title), with Accept and continue as the primary action and an optional quieter one.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { AcceptTermsDocument, AcceptTermsScreenProps } from '../../types.ts';
import { BlockingScreen } from '../../BlockingScreen/BlockingScreen.tsx';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { ListRow } from '../../ListRow/ListRow.tsx';
import { RowList } from '../../RowList/RowList.tsx';
import { formatLegalDate } from '../format.ts';

function DocumentRow({ document }: { readonly document: AcceptTermsDocument }) {
  const titleId = useId();
  return (
    <ListRow
      title={document.title}
      titleId={titleId}
      description={t('ui.acceptTerms.version', {
        version: document.version,
        date: formatLegalDate(document.effective),
      })}
      trailing={
        <Button size="sm" aria-haspopup="dialog" aria-describedby={titleId} onClick={document.onRead}>
          {t('ui.acceptTerms.read')}
        </Button>
      }
    />
  );
}

export function AcceptTermsScreen({
  title,
  description,
  documents,
  onAccept,
  accepting = false,
  error,
  secondaryAction,
  presentation = 'screen',
}: AcceptTermsScreenProps) {
  return (
    <div data-ui="accept-terms-screen">
      <BlockingScreen
        title={title}
        description={description}
        presentation={presentation}
        action={{ label: t('ui.acceptTerms.accept'), onClick: onAccept, loading: accepting }}
        {...(secondaryAction === undefined ? {} : { secondaryAction })}
      >
        <RowList label={t('ui.acceptTerms.documents')}>
          {documents.map((document) => (
            <DocumentRow key={document.id} document={document} />
          ))}
        </RowList>
        {error === undefined ? null : <Callout tone="danger">{error}</Callout>}
      </BlockingScreen>
    </div>
  );
}
