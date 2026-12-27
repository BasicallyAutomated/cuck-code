/**
 * What the editor shows for a file that is not text (or whose preview is its point: a picture, a model): the
 * library's FileViewer over the workspace backend's bytes. Pictures, video, audio, 3D models and game textures have
 * viewers; a PDF and anything else say so, with Download and "Open as text anyway".
 *
 *  - Bytes come from `backend.readBytes` (the server's raw `file-bytes` route; local mode's base64 read, capped), and
 *    a .gltf's other files (its .bin and pictures) from the same call, relative to the .gltf.
 *  - Download hands the bytes to the platform's save (`Platform.saveFile`; absent: no Download).
 *  - "Open as text anyway" on a file the editor holds as text (an SVG, an OBJ) goes back to the editor; on a real
 *    binary file it shows the first part of the bytes as characters, read-only.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { CodeEditor, EmptyState, FileViewer, Skeleton } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import styles from '../../code.module.css';

/** How much of a binary file "Open as text anyway" shows. */
const RAW_TEXT_BYTES = 1_000_000;

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function FilePreview({
  path,
  size,
  onOpenAsText,
}: {
  readonly path: string;
  readonly size: number;
  /** The file is held as text by the editor: where "Open as text anyway" goes. Absent: a binary file. */
  readonly onOpenAsText?: () => void;
}) {
  const t = useCopy();
  const { platform } = useServices();
  const { backend } = useWorkspace();
  const [raw, setRaw] = useState(false);
  const readBytes = backend.readBytes;

  const rawText = useQuery({
    queryKey: ['code-file-raw', backend.projectId, path],
    queryFn: async ({ signal }) => {
      const bytes = await (readBytes?.(path, signal) ?? Promise.reject(new Error('no bytes')));
      return new TextDecoder().decode(await bytes.slice(0, RAW_TEXT_BYTES).arrayBuffer());
    },
    enabled: raw && readBytes !== undefined,
    staleTime: Infinity,
  });

  if (readBytes === undefined) {
    return (
      <div className={styles['center']}>
        <EmptyState icon="file" title={t('code.editor.binary')} />
      </div>
    );
  }
  if (raw) {
    if (rawText.status !== 'success') {
      return (
        <div className={styles['pad']}>
          {rawText.status === 'error' ? t('code.editor.binary') : <Skeleton lines={8} />}
        </div>
      );
    }
    return (
      <div className={styles['editor-body']}>
        <CodeEditor
          label={t('code.editor.label', { path })}
          documentKey={`raw:${path}`}
          value={rawText.data}
          readOnly
        />
      </div>
    );
  }
  const save = platform.saveFile;
  return (
    <FileViewer
      name={path}
      size={size}
      load={(signal) => readBytes(path, signal)}
      loadRelated={(related, signal) => readBytes(related, signal)}
      onOpenAsText={
        onOpenAsText ??
        (() => {
          setRaw(true);
        })
      }
      {...(save === undefined
        ? {}
        : {
            onDownload: (blob: Blob) => {
              void save({ name: nameOf(path), type: blob.type || 'application/octet-stream', data: blob });
            },
          })}
    />
  );
}
