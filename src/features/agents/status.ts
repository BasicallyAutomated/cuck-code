/**
 * Glue between the agents API and the library's status parts: each server status → a StatusSpec (tone + catalog
 * words), plural counts, and the error code's catalog text. No visuals here; the library draws them.
 */
import type {
  ApiErrorBody,
  ConnectorStatus,
  KnowledgeBaseIndexSummary,
  KnowledgeDocument,
  KnowledgeDocumentStatus,
} from '../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../app/shell/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import type { StatusSpec, Tone } from '@cuckcode/ui';

type PluralKey =
  | 'agents.assistants.toolCount'
  | 'agents.assistants.knowledgeCount'
  | 'agents.spaces.fileCount'
  | 'agents.spaces.chatCount'
  | 'agents.knowledge.documentCount'
  | 'agents.knowledge.indexedFiles'
  | 'agents.knowledge.skippedFiles'
  | 'agents.knowledge.chunks'
  | 'agents.connectors.toolCount';

/** "{count} tools" in the catalog's plural form. */
export function counted(key: PluralKey, count: number): CopyText {
  const form = pluralForm(count);
  return form === 'one'
    ? t(`${key}.one`, { count: formatCount(count) })
    : t(`${key}.other`, { count: formatCount(count) });
}

/** The catalog text for an error's code (never its message). */
export const errorText = (error: ApiErrorBody): CopyText => t(`errors.code.${error.code}`);

const CONNECTOR_TONE: Readonly<Record<ConnectorStatus, Tone>> = {
  connected: 'success',
  needs_auth: 'warning',
  error: 'danger',
  disabled: 'neutral',
};

export const connectorStatus = (status: ConnectorStatus): StatusSpec => ({
  tone: CONNECTOR_TONE[status],
  label: t(`agents.connectors.status.${status}`),
});

const DOCUMENT_TONE: Readonly<Record<KnowledgeDocumentStatus, Tone>> = {
  queued: 'neutral',
  indexing: 'accent',
  ready: 'success',
  failed: 'danger',
};

/** A document's indexing status: progress while it waits (indeterminate) or indexes. */
export function documentStatus(document: KnowledgeDocument): StatusSpec {
  const base = { tone: DOCUMENT_TONE[document.status], label: t(`agents.knowledge.status.${document.status}`) };
  if (document.status === 'queued') return { ...base, progress: null };
  if (document.status === 'indexing') return { ...base, progress: document.progress };
  return base;
}

/** A knowledge base's line while some of its documents are not ready yet. */
export function readiness(ready: number, total: number): StatusSpec | undefined {
  if (total === 0 || ready === total) return undefined;
  return {
    tone: 'accent',
    label: t('agents.knowledge.readyCount', { ready: formatCount(ready), total: formatCount(total) }),
  };
}

/**
 * A project index's line: its progress while a pass reads files (indexed of indexed + still to read), waiting before
 * one starts, or the failure. Idle shows nothing: the card's count is the index.
 */
export function indexStatus(index: KnowledgeBaseIndexSummary): StatusSpec | undefined {
  if (index.status === 'queued') return { tone: 'neutral', label: t('agents.knowledge.index.queued'), progress: null };
  if (index.status === 'failed') return { tone: 'danger', label: t('agents.knowledge.index.failed') };
  if (index.status !== 'indexing') return undefined;
  const total = index.filesIndexed + index.filesPending;
  return {
    tone: 'accent',
    label: t('agents.knowledge.index.indexing', {
      done: formatCount(index.filesIndexed),
      total: formatCount(total),
    }),
    progress: total === 0 ? null : index.filesIndexed / total,
  };
}

/** The host of an address (the whole address when it does not parse). */
export const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
