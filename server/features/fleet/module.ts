/**
 * The fleet module: the machines the app runs work on, their reservations and admission queues, and the board
 * (src/api/contract/fleet.ts; DESIGN.md § Resource reservations and the live fleet board).
 *
 *   ./admission.ts  the reservation check, the pressure check and the queue (one serialized pump per machine)
 *   ./scheduler.ts  the multi-machine scheduler (a job goes to whichever machine fits first)
 *   ./schedule.ts   reservations that vary by time of day (business time)
 *   ./ladder.ts     the pressure ladder: stop admissions, freeze the newest low-priority job, then stop it
 *   ./learned.ts    learned requests (the last run's peak plus a margin)
 *   ./history.ts    the 24-hour sparkline, the event list, the sampling tiers
 *   ./core.ts, ./service.ts, ./clock.ts, ./machine.ts, ./controls.ts   the machines and the board's cards
 *   ./resources.ts  the resource report (`get_fleet_resources`) and who may see which machine
 *   ./placement.ts  the agent runtime's PlacementPort over the scheduler
 *   ./host.ts       the hub host's own /proc numbers
 *   ./repo.ts, ./schedules-repo.ts   fleet_machines, fleet_schedules, fleet_learned_requests (system scope)
 *
 * The app's one person sees the board and sets reservations: every machine there is the app's (L.8; the server
 * mode's FLEET_ADMIN_EMAILS gate is archived with it, L.11). Other modules reach the service through
 * `fleetOf(services)` (sandboxes admits through it).
 *
 * Removing it: delete this folder and its line in server/features/index.ts (the sandboxes module needs it).
 */
import {
  fleetDataSchema,
  fleetMachineSchema,
  setFleetPausedRequestSchema,
  setFleetReservationRequestSchema,
  setFleetScheduleRequestSchema,
} from '../../../src/api/worker/http/fleet.ts';
import {
  addFleetNoteRequestSchema,
  editFleetNoteRequestSchema,
  fleetMachineNoteSchema,
  fleetNoteHistorySchema,
  setFleetSlotsRequestSchema,
} from '../../../src/api/worker/http/fleet-ops.ts';
import {
  fleetPolicyChangeRequestSchema,
  fleetPolicyDataSchema,
  fleetPolicyDryRunSchema,
} from '../../../src/api/worker/http/fleet-policy.ts';
import { forbidden, HttpError } from '../../core/errors.ts';
import { isServerAdmin } from '../../core/auth/principal.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import type { FleetPolicyTables } from './policy-repo.ts';
import type { FleetTables } from './repo.ts';
import { scheduleProblem, type ReservationSchedule } from './schedule.ts';
import type { FleetScheduleTables } from './schedules-repo.ts';
import { FleetService } from './service.ts';
import { leaseLiveness } from '../machines/leases.ts';
import { orphanStore, type OrphanTables } from '../machines/orphans.ts';
import type { MachinesTables } from '../machines/repo.ts';
import { fileFleetAlert } from './alerts.ts';
import { addMergeCheckRoutes } from './merge-checks.ts';
import type { FleetNotesTables, NoteAuthor } from './notes.ts';
import type { FleetSlotsTables } from './slots-repo.ts';
import { FleetRunHistory, RUN_HISTORY_MS } from './run-history.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

/** The signed-in person as a note's author (a person's note is never AI-written). */
function personAuthor(ctx: HandlerContext): NoteAuthor {
  const user = signedIn(ctx);
  return { id: user.userId, name: user.email, ai: false };
}

/** Why the fleet board is refused to a person who is not an admin. */
export const FLEET_ADMINS_ONLY = 'The fleet board is for this app’s admins; your machines are in Machines.';

const services = new WeakMap<AppServices, FleetService>();

/** The fleet of this app (undefined before the server is ready). */
export const fleetOf = (app: AppServices): FleetService | undefined => services.get(app);

/**
 * The fleet, for one of this app's admins (accounts phase 5: the board names and steers every machine, this one
 * included, and a person who is not an admin sees only the machines assigned to them, in Machines): 403 to anyone else.
 */
function requireFleet(ctx: HandlerContext, app: AppServices): FleetService {
  if (!isServerAdmin(signedIn(ctx))) throw forbidden(FLEET_ADMINS_ONLY);
  const fleet = services.get(app);
  if (fleet === undefined) throw new HttpError('unavailable', 'The fleet board is not ready yet.');
  return fleet;
}

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('fleet', [['fleet_learned_requests', 'project_id']]);

export const fleetModule = defineModule({
  id: 'fleet',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    // The gate's merge checks, as it recorded them (A3.31; ./merge-checks.ts).
    addMergeCheckRoutes(routes, app);
    // Every route in the system scope (`db: 'system'`): the service reads its server-wide tables on the app's handle,
    // never the request's. A tenant transaction around it would hold SQLite's one writer while the service waits for
    // it (local mode, L.8), and it was never used on the old hosted database either.
    routes.add('getFleet', { db: 'system', response: fleetDataSchema }, async ({ ctx }) =>
      requireFleet(ctx, app).board(),
    );
    routes.add(
      'setFleetReservation',
      { db: 'system', body: setFleetReservationRequestSchema, response: fleetMachineSchema },
      async ({ path, body, ctx }) =>
        requireFleet(ctx, app).setReservation(path.machineId, body.reservation, signedIn(ctx).userId),
    );
    routes.add(
      'setFleetSchedule',
      { db: 'system', body: setFleetScheduleRequestSchema, response: fleetMachineSchema },
      async ({ path, body, ctx }) => {
        const fleet = requireFleet(ctx, app);
        const schedule = body.schedule as ReservationSchedule | null;
        const problem = schedule === null ? null : scheduleProblem(schedule);
        if (problem !== null) throw new HttpError('validation', problem);
        return fleet.setSchedule(path.machineId, schedule, signedIn(ctx).userId);
      },
    );
    routes.add(
      'setFleetPaused',
      { db: 'system', body: setFleetPausedRequestSchema, response: fleetMachineSchema },
      ({ path, body, ctx }) => Promise.resolve(requireFleet(ctx, app).setPaused(path.machineId, body.paused)),
    );
    routes.add('getFleetPolicy', { db: 'system', response: fleetPolicyDataSchema }, ({ ctx }) =>
      Promise.resolve(requireFleet(ctx, app).policyBoard()),
    );
    routes.add(
      'previewFleetPolicy',
      { db: 'system', body: fleetPolicyChangeRequestSchema, response: fleetPolicyDryRunSchema },
      ({ body, ctx }) => Promise.resolve(requireFleet(ctx, app).previewPolicy(body)),
    );
    routes.add(
      'setFleetPolicy',
      { db: 'system', body: fleetPolicyChangeRequestSchema, response: fleetPolicyDataSchema },
      async ({ body, ctx }) => requireFleet(ctx, app).setPolicy(body, signedIn(ctx).userId),
    );
    routes.add('stopFleetJob', { db: 'system', response: fleetMachineSchema }, async ({ path, ctx }) =>
      requireFleet(ctx, app).stopJob(path.machineId, path.jobId, 'person'),
    );
    routes.add(
      'addFleetNote',
      { db: 'system', body: addFleetNoteRequestSchema, response: fleetMachineNoteSchema },
      async ({ path, body, ctx }) => requireFleet(ctx, app).addNote(path.machineId, body.body, personAuthor(ctx)),
    );
    routes.add(
      'editFleetNote',
      { db: 'system', body: editFleetNoteRequestSchema, response: fleetMachineNoteSchema },
      async ({ path, body, ctx }) =>
        requireFleet(ctx, app).editNote(path.machineId, path.noteId, body.body, personAuthor(ctx), body.revision),
    );
    routes.add('removeFleetNote', { db: 'system', response: fleetMachineSchema }, async ({ path, ctx }) =>
      requireFleet(ctx, app).removeNote(path.machineId, path.noteId),
    );
    routes.add('getFleetNoteHistory', { db: 'system', response: fleetNoteHistorySchema }, async ({ path, ctx }) =>
      requireFleet(ctx, app).noteHistory(path.machineId, path.noteId),
    );
    routes.add(
      'setFleetSlots',
      { db: 'system', body: setFleetSlotsRequestSchema, response: fleetMachineSchema },
      async ({ path, body, ctx }) => requireFleet(ctx, app).setSlots(path.machineId, body.slots, signedIn(ctx).userId),
    );
  },
  http(fastify, app) {
    // System scope: the fleet's table is server-wide (no tenant), behind the admin check above.
    const fleet = new FleetService({
      db: app.db.$extendTables<FleetTables & FleetScheduleTables>(),
      policyDb: app.db.$extendTables<FleetPolicyTables>(),
      notesDb: app.db.$extendTables<FleetNotesTables>(),
      slotsDb: app.db.$extendTables<FleetSlotsTables>(),
      now: app.now,
      // Orphans (A3.27): a machine lease's heartbeat says whether a job's owner is alive. A restart keeps the orphans
      // and what happened to them (the machines module's table; both dialects since L.8).
      liveness: leaseLiveness(app.db.$extendTables<MachinesTables>(), app.now),
      orphanStore: orphanStore(app.db.$extendTables<OrphanTables>()),
      // Alarms and inversions (A3.26, A3.28) reach the waiting job's person; the board shows them either way.
      onAlert: (alert) => {
        void fileFleetAlert(app, alert).catch(() => false);
      },
    });
    // The job history the cost report's machine time comes from (./run-history.ts; was the quotas observer's), in
    // the cost reports' own table: only where they run.
    const history = new FleetRunHistory({
      db: app.db,
      now: app.now,
      source: {
        running: () =>
          fleet.machines().map((machine) => ({ machineId: machine.id, jobs: machine.admission.snapshot().running })),
      },
    });
    let tick: NodeJS.Timeout | undefined;
    fastify.addHook('onReady', async () => {
      await fleet.start();
      services.set(app, fleet);
      if (moduleRuns(app, 'cost-reports')) {
        tick = setInterval(() => {
          history.observe().catch((error: unknown) => {
            app.log.warn({ err: error }, 'fleet: could not record the job history');
          });
        }, RUN_HISTORY_MS);
        tick.unref();
      }
    });
    fastify.addHook('preClose', () => {
      clearInterval(tick);
      services.delete(app);
      fleet.close();
      return Promise.resolve();
    });
  },
});
