/**
 * The editor's "Cite a source" dialog (`citations`): a FormDialog with the source's title and web address. Submit
 * checks both (a title; an address the link editor would accept, `example.com` → `https://example.com`) and hands
 * back the source; the editor inserts the citation where the selection was.
 */
import { useId, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import { FormDialog } from '../../FormDialog/FormDialog.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import type { FormFieldError } from '../../types.ts';
import type { CitationSourceRef } from '../format/citations.ts';
import { normalizeLinkHref } from '../RichTextLinkEditor/link.ts';

export function CitationDialog({
  onSubmit,
  onClose,
}: {
  readonly onSubmit: (source: CitationSourceRef) => void;
  readonly onClose: () => void;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const urlId = `${id}-url`;
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const errorOf = (fieldId: string) => {
    const message = errors.find((error) => error.fieldId === fieldId)?.message;
    return message === undefined ? {} : { error: message };
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('ui.richText.citation.title')}
      description={t('ui.richText.citation.description')}
      submitLabel={t('ui.richText.citation.submit')}
      size="sm"
      errors={errors}
      onSubmit={() => {
        const href = normalizeLinkHref(url);
        const next: FormFieldError[] = [];
        if (title.trim() === '') next.push({ fieldId: titleId, message: t('ui.richText.citation.titleRequired') });
        if (href === null || href.startsWith('#')) {
          next.push({ fieldId: urlId, message: t('ui.richText.citation.invalidUrl') });
        }
        setErrors(next);
        if (next.length === 0 && href !== null) onSubmit({ title: title.trim(), url: href });
      }}
    >
      <TextField
        id={titleId}
        label={t('ui.richText.citation.sourceTitle')}
        value={title}
        onChange={(value) => {
          setTitle(value);
          if (value.trim() !== '') setErrors((current) => current.filter((error) => error.fieldId !== titleId));
        }}
        autoComplete="off"
        {...errorOf(titleId)}
      />
      <TextField
        id={urlId}
        label={t('ui.richText.citation.url')}
        type="url"
        value={url}
        onChange={(value) => {
          setUrl(value);
          setErrors((current) => current.filter((error) => error.fieldId !== urlId));
        }}
        autoComplete="off"
        {...errorOf(urlId)}
      />
    </FormDialog>
  );
}
