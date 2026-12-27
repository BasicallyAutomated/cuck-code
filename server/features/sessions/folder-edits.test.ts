import { describe, expect, it } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { noteFolderEdits, writerOf } from './folder-edits.ts';

const services = { now: () => new Date('2026-12-07T10:00:00Z') } as unknown as AppServices;

describe('folder edits: who wrote a file', () => {
  it('records the session and the model it ran on with each write, and answers the last writer', () => {
    noteFolderEdits(services, 'p-model', { id: 's-a', title: 'Alpha', modelId: 'claude-haiku-5-5' }, [
      { absolute: '/folder/a.txt', shown: 'a.txt' },
    ]);
    expect(writerOf(services, 'p-model', '/folder/a.txt')).toEqual({
      sessionId: 's-a',
      title: 'Alpha',
      modelId: 'claude-haiku-5-5',
      at: new Date('2026-12-07T10:00:00Z').getTime(),
    });
  });

  it('a write whose model is not known is recorded with a null model, and a file never written has no writer', () => {
    noteFolderEdits(services, 'p-null', { id: 's-b', title: 'Beta' }, [{ absolute: '/folder/b.txt', shown: 'b.txt' }]);
    expect(writerOf(services, 'p-null', '/folder/b.txt')?.modelId).toBeNull();
    expect(writerOf(services, 'p-null', '/folder/never.txt')).toBeUndefined();
  });
});
