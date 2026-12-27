/**
 * Guard for messages arriving on the api.worker → markdown.worker delta port (also read on the main
 * thread in degraded mode). Anything that is not a well-formed DeltaPortMessage is rejected, so a buggy
 * or hostile sender cannot crash the receiver or smuggle in unexpected shapes. No parser imports here: the
 * main thread uses this module too.
 */
import type { MessageStatus } from '../../api/contract/index.ts';
import type { DeltaPortMessage } from './protocol.ts';

const STATUSES: ReadonlySet<string> = new Set<MessageStatus>(['complete', 'streaming', 'stopped', 'error']);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

export function parseDeltaMessage(value: unknown): DeltaPortMessage | undefined {
  if (!isRecord(value)) return undefined;
  const { type, docId } = value;
  if (typeof docId !== 'string' || docId === '') return undefined;
  switch (type) {
    case 'stream.open': {
      const { initialText } = value;
      return typeof initialText === 'string' ? { type, docId, initialText } : undefined;
    }
    case 'stream.append': {
      const { seq, delta } = value;
      return typeof seq === 'number' && Number.isSafeInteger(seq) && typeof delta === 'string'
        ? { type, docId, seq, delta }
        : undefined;
    }
    case 'stream.end': {
      const { status, content } = value;
      return typeof status === 'string' && STATUSES.has(status) && typeof content === 'string'
        ? { type, docId, status: status as MessageStatus, content }
        : undefined;
    }
    default:
      return undefined;
  }
}
