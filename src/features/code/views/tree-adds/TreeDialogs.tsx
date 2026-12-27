/**
 * The file tree's two dialogs: Upload (a FileDropzone: Choose files or a drop, into a folder named in the title, the
 * size limit said) and the conflict choice (the names already there, and Replace, Keep both or Skip for all of them;
 * closing it sends nothing). Visuals from packages/ui/src.
 */
import type { CodeUploadConflictChoice } from '../../../../api/contract/index.ts';
import { formatCount, formatList } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Button, Dialog, FileDropzone, Inline, Stack, Text, formatBytes } from '@cuckcode/ui';
import type { UploadConflict } from './use-tree-uploads.ts';
import { useUploadMaxBytes } from '../upload-limits/use-upload-limit.ts';

/** How many taken names the conflict dialog lists before "and N more". */
const LISTED = 5;

const folderWords = (t: ReturnType<typeof useCopy>, folder: string): string =>
  folder === '.' ? t('code.explorer.root') : folder;

export function UploadDialog({
  folder,
  onFiles,
  onClose,
}: {
  readonly folder: string;
  readonly onFiles: (files: readonly File[]) => void;
  readonly onClose: () => void;
}) {
  const t = useCopy();
  // The one upload limit (Settings › Uploads and imports): said when there is one, "any size" when there is none.
  const maxBytes = useUploadMaxBytes();
  const limited = maxBytes !== null && maxBytes > 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.explorer.upload.title', { folder: folderWords(t, folder) })}
      description={
        limited
          ? t('code.explorer.upload.description', { limit: formatBytes(maxBytes) })
          : t('code.explorer.upload.descriptionAnySize')
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('code.explorer.upload.close')}
        </Button>
      }
    >
      <FileDropzone
        label={t('code.explorer.upload.files')}
        {...(limited ? { maxSize: maxBytes } : {})}
        onFiles={(files) => {
          if (files.length > 0) onFiles(files);
        }}
      />
    </Dialog>
  );
}

export function ConflictDialog({
  conflict,
  onChoose,
}: {
  readonly conflict: UploadConflict;
  /** The choice for every taken name; null: closed, nothing sent. */
  readonly onChoose: (choice: CodeUploadConflictChoice | null) => void;
}) {
  const t = useCopy();
  const shown = conflict.names.slice(0, LISTED);
  const more = conflict.names.length - shown.length;
  const names = formatList(
    more > 0 ? [...shown, t('code.explorer.conflict.more', { count: formatCount(more) })] : shown,
  );
  const one = conflict.names.length === 1;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onChoose(null);
      }}
      title={one ? t('code.explorer.conflict.titleOne') : t('code.explorer.conflict.titleOther')}
      description={t('code.explorer.conflict.description', { folder: folderWords(t, conflict.folder) })}
      footer={
        <Inline gap="2" justify="end" wrap>
          <Button
            variant="secondary"
            onClick={() => {
              onChoose('skip');
            }}
          >
            {t('code.explorer.conflict.skip')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              onChoose('keepBoth');
            }}
          >
            {t('code.explorer.conflict.keepBoth')}
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onChoose('replace');
            }}
          >
            {t('code.explorer.conflict.replace')}
          </Button>
        </Inline>
      }
    >
      <Stack gap="2">
        <Text weight="medium">{names}</Text>
        <Text tone="muted">{t('code.explorer.conflict.explain')}</Text>
      </Stack>
    </Dialog>
  );
}
