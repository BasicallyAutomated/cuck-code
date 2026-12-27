/**
 * The `runs` folder's input, checked by hand (the runtime depends on no validation library): a run's roles as the
 * model writes them, turned into the host's request. Every refusal names its role and field.
 */
export interface RunRoleRequest {
  readonly name: string;
  readonly machineId: string | null;
  readonly level: 'sandbox' | 'direct';
  readonly workdir: string | null;
  readonly command: string;
  readonly order: number;
  readonly readiness:
    | { readonly kind: 'none' }
    | { readonly kind: 'output'; readonly pattern: string }
    | { readonly kind: 'command'; readonly command: string };
  readonly port: number | null;
  readonly until: 'exit' | 'teardown';
  readonly artifacts: readonly string[];
}

const NAME = /^[a-z][a-z0-9-]{0,30}$/;
const ROLE_KEYS = new Set([
  'name',
  'machine_id',
  'level',
  'workdir',
  'command',
  'order',
  'ready_output',
  'ready_command',
  'port',
  'until',
  'artifacts',
]);

type Parsed =
  { readonly ok: true; readonly roles: readonly RunRoleRequest[] } | { readonly ok: false; readonly message: string };

const str = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value : null;

function parseRole(value: unknown, index: number): RunRoleRequest | string {
  const at = `roles[${String(index)}]`;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${at}: an object`;
  const record = value as Readonly<Record<string, unknown>>;
  const extra = Object.keys(record).find((key) => !ROLE_KEYS.has(key));
  if (extra !== undefined) return `${at}: unknown field ${extra}`;
  const name = record['name'];
  if (typeof name !== 'string' || !NAME.test(name)) return `${at}.name: lowercase letters, digits and dashes`;
  const command = str(record['command'], 4000);
  if (command === null) return `${name}.command: 1 to 4000 characters`;
  const machineId =
    record['machine_id'] === undefined || record['machine_id'] === null ? null : str(record['machine_id'], 100);
  if (machineId === null && record['machine_id'] !== undefined && record['machine_id'] !== null)
    return `${name}.machine_id: a machine id from list_machines`;
  const level = record['level'] ?? (machineId === null ? 'sandbox' : 'direct');
  if (level !== 'sandbox' && level !== 'direct') return `${name}.level: sandbox or direct`;
  const workdir = record['workdir'] === undefined || record['workdir'] === null ? null : str(record['workdir'], 1024);
  const order = record['order'] ?? 0;
  if (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 9) return `${name}.order: 0 to 9`;
  const port = record['port'] ?? null;
  if (port !== null && (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535))
    return `${name}.port: 1024 to 65535`;
  const until = record['until'] ?? 'exit';
  if (until !== 'exit' && until !== 'teardown') return `${name}.until: exit or teardown`;
  const artifacts = record['artifacts'] ?? [];
  if (!Array.isArray(artifacts) || artifacts.length > 20 || !artifacts.every((path) => str(path, 512) !== null))
    return `${name}.artifacts: at most 20 paths`;
  const output = record['ready_output'];
  const probe = record['ready_command'];
  if (output !== undefined && probe !== undefined) return `${name}: ready_output or ready_command, not both`;
  const readiness =
    output !== undefined
      ? str(output, 200) === null
        ? null
        : ({ kind: 'output', pattern: output as string } as const)
      : probe !== undefined
        ? str(probe, 1000) === null
          ? null
          : ({ kind: 'command', command: probe as string } as const)
        : ({ kind: 'none' } as const);
  if (readiness === null) return `${name}: the readiness check is empty or too long`;
  return {
    name,
    machineId,
    level,
    workdir,
    command,
    order,
    readiness,
    port,
    until,
    artifacts: artifacts as string[],
  };
}

export function parseRoles(value: unknown): Parsed {
  if (!Array.isArray(value) || value.length === 0 || value.length > 16)
    return { ok: false, message: 'roles: 1 to 16 roles' };
  const roles: RunRoleRequest[] = [];
  for (const [index, item] of value.entries()) {
    const role = parseRole(item, index);
    if (typeof role === 'string') return { ok: false, message: role };
    roles.push(role);
  }
  return { ok: true, roles };
}
