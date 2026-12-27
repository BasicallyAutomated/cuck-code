/** What a file is, in words, from its MIME type ("PDF", "Image"): the kind FileTile and the chat kit show. */
import type { CopyText } from '../strings/copy-text.ts';
import { fileKind, fileKindLabel } from '../Chat/format.ts';

export const fileTypeLabel = (mimeType: string): CopyText => fileKindLabel(fileKind(mimeType));
