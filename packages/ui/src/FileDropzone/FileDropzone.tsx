/**
 * FileDropzone — a labelled drop area with a "Choose files" Button that opens the platform picker (a hidden,
 * unfocusable file input). Dropped or picked files are checked against `accept` and `maxSize`: the accepted ones
 * go to `onFiles` (UI only: nothing uploads here), the refused ones become the field's error, and the outcome is
 * announced. The Button is the keyboard and screen-reader path (and the field's focus target, its `id`); dropping
 * is the pointer shortcut. While files are dragged over it the area takes the accent edge.
 */
import { useEffect, useRef, useState } from 'react';
import { useEffectEvent } from '../lib/use-effect-event.ts';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import type { FileDropzoneProps } from '../types.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { Button } from '../Button/Button.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { formatCount, pluralForm } from '../lib/count.ts';
import { FieldBase, FieldInput } from '../primitives/FieldBase.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './FileDropzone.module.css';
import { acceptsFile, formatBytes } from './files.ts';

const DRAG_EVENTS = ['dragenter', 'dragover', 'dragleave', 'drop'] as const;

interface Sorted {
  readonly accepted: readonly File[];
  readonly reasons: readonly CopyText[];
}

function sortFiles(files: readonly File[], accept: readonly string[] | undefined, maxSize: number | undefined): Sorted {
  const accepted: File[] = [];
  const reasons: CopyText[] = [];
  for (const file of files) {
    if (!acceptsFile(file, accept)) reasons.push(t('ui.fileDropzone.rejectedType', { name: file.name }));
    else if (maxSize !== undefined && file.size > maxSize) {
      reasons.push(t('ui.fileDropzone.rejectedSize', { name: file.name, max: formatBytes(maxSize) }));
    } else accepted.push(file);
  }
  return { accepted, reasons };
}

export function FileDropzone({
  label,
  description,
  error,
  disabled = false,
  required,
  id,
  onFiles,
  accept,
  maxSize,
  multiple = true,
}: FileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const zoneRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [refusal, setRefusal] = useState<CopyText | undefined>(undefined);
  const announce = useAnnounce();

  const receive = (list: FileList | null): void => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const { accepted, reasons } = sortFiles(multiple ? files : files.slice(0, 1), accept, maxSize);
    const [first] = reasons;
    const rejection =
      first === undefined
        ? undefined
        : reasons.length === 1
          ? first
          : t(`ui.fileDropzone.rejected.${pluralForm(reasons.length)}`, { count: formatCount(reasons.length) });
    setRefusal(rejection);
    if (accepted.length > 0) {
      onFiles(accepted);
      announce(t(`ui.fileDropzone.accepted.${pluralForm(accepted.length)}`, { count: formatCount(accepted.length) }));
    }
    if (rejection !== undefined) announce(rejection, 'assertive');
  };

  // Drop-target wiring, outside JSX: the zone is a labelled group, and native drag events are its pointer
  // shortcut only (the Choose files button is the path every user has).
  const onDragEvent = useEffectEvent((event: DragEvent) => {
    const zone = zoneRef.current;
    if (zone === null || disabled || event.dataTransfer?.types.includes('Files') !== true) return;
    if (event.type === 'dragleave') {
      // Moving onto a child fires a leave on the area; only leaving the area itself ends the drag-over look.
      if (!(event.relatedTarget instanceof Node && zone.contains(event.relatedTarget))) setDragging(false);
      return;
    }
    // Accepting the drag (preventDefault) is what makes the area a drop target.
    event.preventDefault();
    if (event.type === 'drop') {
      setDragging(false);
      receive(event.dataTransfer.files);
    } else {
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
  });

  useEffect(() => {
    const zone = zoneRef.current;
    if (zone === null) return undefined;
    const handle = (event: DragEvent): void => {
      onDragEvent(event);
    };
    for (const type of DRAG_EVENTS) zone.addEventListener(type, handle);
    return () => {
      for (const type of DRAG_EVENTS) zone.removeEventListener(type, handle);
    };
  }, []);

  return (
    <FieldBase
      data-ui="file-dropzone"
      labelFor="group"
      label={label}
      description={description}
      error={error ?? refusal}
      disabled={disabled}
      required={required}
      id={id}
    >
      {({ id: buttonId, 'aria-labelledby': labelledBy, 'aria-describedby': describedBy, 'aria-invalid': invalid }) => (
        <div
          ref={zoneRef}
          role="group"
          aria-labelledby={labelledBy}
          className={styles['zone']}
          data-dragging={dragging ? '' : undefined}
          data-invalid={invalid ? '' : undefined}
          data-disabled={disabled ? '' : undefined}
        >
          <span className={styles['icon']}>
            <Icon name="upload" size="lg" />
          </span>
          <span className={styles['prompt']}>{t('ui.fileDropzone.prompt')}</span>
          <Button
            id={buttonId}
            variant="secondary"
            size="sm"
            disabled={disabled}
            {...(describedBy === undefined ? {} : { 'aria-describedby': describedBy })}
            onClick={() => {
              inputRef.current?.click();
            }}
          >
            {t('ui.fileDropzone.browse')}
          </Button>
          <FieldInput
            ref={inputRef}
            id={`${buttonId}-input`}
            type="file"
            tabIndex={-1}
            aria-hidden="true"
            multiple={multiple}
            accept={accept?.join(',')}
            disabled={disabled}
            className={hidden['visually-hidden']}
            onChange={(event) => {
              receive(event.target.files);
              // Cleared, so picking the same file again is a change too.
              event.target.value = '';
            }}
          />
        </div>
      )}
    </FieldBase>
  );
}
