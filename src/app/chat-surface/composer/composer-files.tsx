/**
 * A chat's files in its composer (the Chat tab's, and a chat on sessions: one chat step 15) (`CAPABILITIES.chat.attachments`), as the one ChatComposer's slots: the Add menu
 * (`leading`: Files from this device and, on touch devices, Take a photo; a plan without files in chat keeps Add, named
 * so, and opens the plans instead), and above the field (`above`) the drop area while files are dragged over the
 * composer (`zoneRef`) and the picked files as AttachmentChips (progress, Retry, Remove). They upload at once; the send
 * waits until they have (`ready`). Off, or while editing: nothing drawn, nothing fetched.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Attachment } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { AttachmentChip, FileDropzone, Menu, useAnnounce, type MenuItemSpec } from '@cuckcode/ui';
import { pickFiles } from '@cuckcode/chat-ui';
import { ATTACHMENT_ACCEPT, ATTACHMENT_MAX_BYTES, formatMegabytes, useDraftFiles } from './use-attachments.ts';
import styles from './composer-files.module.css';

export interface ComposerFiles {
  /** The composer's whole area: files dragged over it open the drop area. */
  readonly zoneRef: RefObject<HTMLDivElement | null>;
  /** The Add menu (undefined: none). */
  readonly leading: ReactNode | undefined;
  /** The drop area and the files waiting to go. */
  readonly above: ReactNode;
  /** Files go with a message here. */
  readonly on: boolean;
  /** Some files wait to go. */
  readonly some: boolean;
  /** Every file has uploaded. */
  readonly ready: boolean;
  readonly attachments: readonly Attachment[];
  readonly clear: () => void;
}

export function useComposerFiles({
  conversationId,
  touch,
  editing,
  onAttachLocked,
  focus,
}: {
  readonly conversationId: string | undefined;
  readonly touch: boolean;
  readonly editing: boolean;
  readonly onAttachLocked: (() => void) | undefined;
  /** Puts the focus back in the field. */
  readonly focus: () => void;
}): ComposerFiles {
  const t = useCopy();
  const announce = useAnnounce();
  const draftFiles = useDraftFiles(conversationId);
  const [dropOpen, setDropOpen] = useState(false);
  const zoneRef = useRef<HTMLDivElement>(null);
  const attachButton = CAPABILITIES.chat.attachments && !editing;
  const on = attachButton && onAttachLocked === undefined;

  // Files dragged over the composer show the drop area, so the drop lands on it.
  useEffect(() => {
    const zone = zoneRef.current;
    if (!on || zone === null) return undefined;
    const onDragEnter = (event: DragEvent): void => {
      if (event.dataTransfer?.types.includes('Files') === true) setDropOpen(true);
    };
    zone.addEventListener('dragenter', onDragEnter);
    return () => {
      zone.removeEventListener('dragenter', onDragEnter);
    };
  }, [on]);

  /** Picked files: the ones over the size limit are named and left out. */
  const addPicked = (picked: readonly File[]): void => {
    for (const file of picked) {
      if (file.size > ATTACHMENT_MAX_BYTES) {
        announce(t('chat.composer.tooLarge', { name: file.name, max: formatMegabytes(ATTACHMENT_MAX_BYTES) }));
      }
    }
    const fits = picked.filter((file) => file.size <= ATTACHMENT_MAX_BYTES);
    if (fits.length > 0) draftFiles.add(fits);
    focus();
  };
  const items: MenuItemSpec[] = !attachButton
    ? []
    : onAttachLocked !== undefined
      ? [{ id: 'files', label: t('chat.attachLocked'), icon: 'attach', onSelect: onAttachLocked }]
      : [
          {
            id: 'files',
            label: t('chat.composer.addFiles'),
            icon: 'attach',
            onSelect: () => {
              void pickFiles({ accept: ATTACHMENT_ACCEPT.join(',') }).then(addPicked);
            },
          },
          ...(touch
            ? [
                {
                  id: 'photo',
                  label: t('chat.composer.addPhoto'),
                  icon: 'camera' as const,
                  onSelect: () => {
                    void pickFiles({ accept: 'image/*', multiple: false, capture: 'environment' }).then(addPicked);
                  },
                },
              ]
            : []),
        ];

  const above = !on ? null : (
    <>
      {dropOpen ? (
        <FileDropzone
          label={t('chat.composer.dropzone.label')}
          description={t('chat.composer.dropzone.description', { max: formatMegabytes(ATTACHMENT_MAX_BYTES) })}
          accept={ATTACHMENT_ACCEPT}
          maxSize={ATTACHMENT_MAX_BYTES}
          onFiles={(picked) => {
            draftFiles.add(picked);
            setDropOpen(false);
            focus();
          }}
        />
      ) : null}
      {draftFiles.files.length === 0 ? null : (
        <ul className={styles['files']} aria-label={t('chat.composer.files')}>
          {draftFiles.files.map((entry) => (
            <li key={entry.key} className={styles['file']}>
              <AttachmentChip
                file={{ name: entry.file.name, mimeType: entry.file.type, sizeBytes: entry.file.size }}
                {...(entry.previewSrc === undefined ? {} : { previewSrc: entry.previewSrc })}
                {...(entry.progress === undefined ? {} : { progress: entry.progress })}
                {...(entry.error === null ? {} : { error: t(`errors.code.${entry.error.code}`) })}
                onRemove={() => {
                  draftFiles.remove(entry.key);
                }}
                {...(entry.error === null
                  ? {}
                  : {
                      onRetry: () => {
                        draftFiles.retry(entry.key);
                      },
                    })}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return {
    zoneRef,
    leading: items.length === 0 ? undefined : <Menu label={t('chat.composer.add')} icon="plus" items={items} />,
    above,
    on,
    some: on && draftFiles.files.length > 0,
    ready: draftFiles.ready,
    attachments: draftFiles.attachments,
    clear: () => {
      draftFiles.clear();
    },
  };
}
