/**
 * The shape of what the signed-in person may look after here (./account-access.ts computes it). Its own module with no
 * runtime imports, so the feature manifest and the settings section types can name it without pulling the services,
 * the markdown client and the UI library into every project that reads a manifest (the e2e project has no JSX).
 */
import type { MyOrganization } from '../../../api/contract/index.ts';

export interface AccountAccess {
  /** The engine answered who the app acts as (a person with an account). */
  readonly signedIn: boolean;
  /** One of this app's admins. */
  readonly appAdmin: boolean;
  /**
   * The shared organization this device acts in, when the person may manage its members (its owner or admin there,
   * or one of this app's admins); null otherwise (a personal one, or a member or guest there).
   */
  readonly manages: MyOrganization | null;
  /**
   * Accounts phase 5: one of this app's machines is assigned to them (GET /v1/machines lists one besides the machine
   * the app runs on, ./admins-only.ts › holdsMachines), which offers them the Machines tab with only theirs. Asked only
   * of someone signed in who is not an admin (an admin is offered every machine): absent for an admin, for someone
   * with none, and while unknown.
   */
  readonly hasMachines?: true;
  /**
   * Accounts phase 5: none is assigned to them now (GET /v1/machines answered), but one was on this device before
   * (./machines-held.ts): the Machines page's address says they have none now rather than "not found". Absent for an
   * admin, for someone with machines, for someone who never had one here, and while unknown.
   */
  readonly hadMachines?: true;
}
