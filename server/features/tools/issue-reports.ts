/**
 * `report_issue`'s host side (2026-12-03): an agent's report of buggy, odd or unexpected behaviour is posted in
 * the coordination room, where agents already report bugs by convention and where the person reads it (the Code
 * tab's room view, its organisation scope): the organisation's room when the project has one, else the project's;
 * a `need`, addressed to the project room's lead chat when a person named one (the lead reads room posts at its next
 * step). It is posted as the reporting agent, in the room's own rows, so it meets the room's rules (length, chatter
 * guard). Each report is in the server log too. A report that could not be posted answers `recorded: false`.
 */
import type { IssueReport, IssueSink } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { projectRoomsFor, roomServiceOver } from '../coordination/room-app.ts';
import { MAX_ROOM_TEXT, orgRoom, type RoomRef } from '../coordination/room.ts';
import { CoordinationError } from '../coordination/types.ts';
import { agentNameOf } from '../lanes/session-tools.ts';

/** The post's text: one header line, then the report's fields. */
export function issueText(issue: IssueReport, lead: string | null): string {
  const lines = [
    `${lead === null ? '' : `@${lead} `}Issue report (${issue.severity})${issue.area === null ? '' : ` in ${issue.area}`}:`,
    issue.what.trim(),
    ...(issue.expected === null ? [] : [`Expected: ${issue.expected.trim()}`]),
    ...(issue.workaround === null ? [] : [`Workaround: ${issue.workaround.trim()}`]),
  ];
  return lines.join('\n').slice(0, MAX_ROOM_TEXT);
}

export function issueReportSink(services: AppServices, principal: Principal): IssueSink {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  return {
    async report(issue, options) {
      services.log.info(
        { sessionId: options.sessionId, projectId: options.projectId, severity: issue.severity, area: issue.area },
        `agent issue report: ${issue.what.slice(0, 300)}`,
      );
      try {
        return await withTenant(services.db, tenant, async (db) => {
          let project: RoomRef | null = null;
          let org: RoomRef | null = principal.org === null ? null : orgRoom(principal.org.id);
          try {
            const rooms = await projectRoomsFor(db, services, principal, options.projectId);
            project = rooms.project;
            org = rooms.org;
          } catch (error) {
            // A chat with no project (or one gone): the organisation's room, if any.
            if (!(error instanceof HttpError) || error.code !== 'not_found') throw error;
          }
          const room = org ?? project;
          if (room === null) return { recorded: false, why: 'unavailable' } as const;
          const service = roomServiceOver(services, db);
          const lead = project === null ? null : await service.lead(project);
          const actor = {
            kind: 'agent' as const,
            sessionId: options.sessionId,
            name: agentNameOf({ id: options.sessionId, title: options.sessionTitle }),
            personId: principal.userId,
          };
          try {
            const post = await service.post(room, actor, { kind: 'need', text: issueText(issue, lead?.name ?? null) });
            return { recorded: true, id: post.id, where: `the ${room.scope} room` } as const;
          } catch (error) {
            // Answered inside the transaction, so the chatter guard's notice in the room is kept.
            if (error instanceof CoordinationError && error.code === 'chatter')
              return { recorded: false, why: 'limit' } as const;
            throw error;
          }
        });
      } catch (error) {
        services.log.warn({ err: error, sessionId: options.sessionId }, 'report_issue: the report was not posted');
        return { recorded: false, why: 'unavailable' };
      }
    },
  };
}
