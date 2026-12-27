/**
 * The Starters tab's source over the api (A5.8): the gallery endpoint shaped into ./source.ts's view, and starting a
 * project. A starter the server does not show the caller is `not_found` (`no_starter`); a non-project one or an invalid
 * one is `conflict` naming the reason; anything else rejects.
 */
import type { ApiClient } from '../../../../api/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import type { StartersSource } from './source.ts';

const REASONS = ['not_a_project', 'invalid'] as const;

export function apiStartersSource(api: ApiClient): StartersSource {
  return {
    async gallery(filter) {
      const { starters } = await api.listCodeStarters({
        ...(filter.level === undefined ? {} : { level: filter.level }),
        ...(filter.kind === undefined ? {} : { kind: filter.kind }),
        ...(filter.search.trim() === '' ? {} : { search: filter.search.trim() }),
      });
      return starters.map((starter) => ({
        id: starter.id,
        level: starter.level,
        kind: starter.kind,
        title: starter.title,
        description: starter.description,
        fileCount: starter.paths.length + (starter.hasInstructions ? 1 : 0),
      }));
    },
    async start(starterId, name) {
      try {
        const started = await api.startFromCodeStarter(starterId, { name });
        return { ok: true, projectId: started.projectId, files: started.files.length };
      } catch (error) {
        const body = toApiErrorBody(error);
        if (body.code === 'not_found') return { ok: false, reason: 'no_starter' };
        const reason = REASONS.find((key) => body.message === key);
        if (body.code === 'conflict' && reason !== undefined) return { ok: false, reason };
        throw error;
      }
    },
  };
}
