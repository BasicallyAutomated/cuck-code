/**
 * RichTextLinkEditor — add, change, open or remove a link at the selection (props and when to use it: ../../types.ts).
 * A non-modal Popover surface at `anchor`: the address field takes focus on open, Enter applies (the field is in a
 * Form), Escape and a press outside close it. The caller puts the caret back in the text (`finalFocus` is left to
 * it), so closing never drops focus on the page.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import { useRef, useState } from 'react';
import { useCopy } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type { RichTextLinkEditorProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Form } from '../../Form/Form.tsx';
import { PopoverSurface } from '../../Popover/Popover.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { normalizeLinkHref } from './link.ts';
import styles from './RichTextLinkEditor.module.css';

export function RichTextLinkEditor({
  open,
  anchor,
  href,
  onApply,
  onRemove,
  onOpen,
  onClose,
}: RichTextLinkEditorProps) {
  const t = useCopy();
  return (
    <BasePopover.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {open ? (
        <LinkForm
          // A new open starts from the link's address again.
          key={href}
          anchor={anchor}
          href={href}
          onApply={onApply}
          {...(onRemove === undefined ? {} : { onRemove })}
          {...(onOpen === undefined ? {} : { onOpen })}
          title={t('ui.richText.link.title')}
        />
      ) : null}
    </BasePopover.Root>
  );
}

interface LinkFormProps extends Pick<RichTextLinkEditorProps, 'anchor' | 'href' | 'onApply' | 'onRemove' | 'onOpen'> {
  readonly title: CopyText;
}

function LinkForm({ anchor, href, onApply, onRemove, onOpen, title }: LinkFormProps) {
  const t = useCopy();
  const [value, setValue] = useState(href);
  const [error, setError] = useState<CopyText | undefined>(undefined);
  const field = useRef<HTMLInputElement>(null);
  const apply = (): void => {
    const next = normalizeLinkHref(value);
    if (next === null) {
      setError(t('ui.richText.link.invalid'));
      field.current?.focus();
      return;
    }
    onApply(next);
  };
  const openable = normalizeLinkHref(value);
  return (
    <PopoverSurface
      title={title}
      anchor={anchor}
      initialFocus={field}
      finalFocus={false}
      data-ui="rich-text-link-editor"
    >
      <Form onSubmit={apply}>
        <div className={styles['link-editor']}>
          <TextField
            ref={field}
            label={t('ui.richText.link.address')}
            type="url"
            value={value}
            autoComplete="off"
            {...(error === undefined ? {} : { error })}
            onChange={(next) => {
              setValue(next);
              if (error !== undefined) setError(undefined);
            }}
          />
          <div className={styles['actions']}>
            <Button type="submit" variant="primary" size="sm">
              {t('ui.richText.link.apply')}
            </Button>
            {onOpen !== undefined && openable !== null && href !== '' ? (
              <Button
                variant="ghost"
                size="sm"
                icon="externalLink"
                onClick={() => {
                  onOpen(openable);
                }}
              >
                {t('ui.richText.link.open')}
              </Button>
            ) : null}
            {onRemove !== undefined && href !== '' ? (
              <Button variant="ghost" size="sm" icon="unlink" onClick={onRemove}>
                {t('ui.richText.link.remove')}
              </Button>
            ) : null}
          </div>
        </div>
      </Form>
    </PopoverSurface>
  );
}
