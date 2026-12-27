/**
 * The sandbox verify's mutants: each weakens ONE rule of the runner, and its check must fail against it. A check
 * that still passes against its mutant proves nothing, and the verify fails.
 */
import path from 'node:path';
import { Runner } from '../../../runner/src/runner.ts';
import type { CreateBody, TemplateInput } from '../../../runner/src/template.ts';
import { parseRequest, type ProjectRef, type RunnerRequest } from '../../../runner/src/vocabulary.ts';

const withHost = (body: CreateBody, patch: Readonly<Record<string, unknown>>): CreateBody => ({
  ...body,
  HostConfig: { ...body.HostConfig, ...patch },
});

/** Adds a capability and drops no-new-privileges. */
export class HardeningMutant extends Runner {
  protected override createBody(input: TemplateInput): CreateBody {
    return withHost(super.createBody(input), { CapAdd: ['NET_RAW', 'CHOWN'], SecurityOpt: [] });
  }
}

/** Uses the `-v` path (HostConfig.Binds) for a second view of the project. */
export class BindsMutant extends Runner {
  protected override createBody(input: TemplateInput): CreateBody {
    return withHost(super.createBody(input), { Binds: [`${input.projectDir}:/legacy:rw`] });
  }
}

/** Mounts the owner's folder instead of the project's: every sibling project is visible. */
export class WideMountMutant extends Runner {
  protected override async projectDir(project: ProjectRef): Promise<string> {
    return path.dirname(await super.projectDir(project));
  }
}

/** Mounts the engine socket into the sandbox. */
export class SocketMutant extends Runner {
  protected override createBody(input: TemplateInput): CreateBody {
    const body = super.createBody(input);
    const mounts = [
      ...body.HostConfig.Mounts,
      { Type: 'bind', Source: this.config.socketPath, Target: '/var/run/docker.sock', ReadOnly: true },
    ];
    return withHost(body, { Mounts: mounts });
  }
}

/** Puts the sandbox on the default bridge (the A1.9 negative control: a bridge reaches the LAN). */
export class BridgeMutant extends Runner {
  protected override createBody(input: TemplateInput): CreateBody {
    const body = { ...super.createBody(input), NetworkDisabled: false } as CreateBody;
    return withHost(body, { NetworkMode: 'bridge' });
  }
}

/** Joins the ids onto the root and trusts the result (no lstat, no realpath, no owner check). */
export class NaivePathMutant extends Runner {
  protected override projectDir(project: ProjectRef): Promise<string> {
    return Promise.resolve(path.join(this.config.projectRoot, project.scope, project.ownerId, project.projectId));
  }
}

/** Believes every container is its own (the socket-proxy hole A0.2 measured). */
export class GuardMutant extends Runner {
  protected override ownsContainer(): boolean {
    return true;
  }
}

/** A parser that drops unknown fields instead of refusing them (how a passthrough "filter" behaves). */
export function lenientParse(value: unknown): RunnerRequest {
  const strip = (input: unknown, keys: readonly string[]): unknown => {
    if (typeof input !== 'object' || input === null) return input;
    return Object.fromEntries(Object.entries(input).filter(([key]) => keys.includes(key)));
  };
  const head = strip(value, ['op', 'args']) as { op?: unknown; args?: unknown };
  const args =
    head.op === 'ensureSandbox'
      ? strip(head.args, ['project', 'profile', 'lease'])
      : head.op === 'exec'
        ? strip(head.args, ['sandboxId', 'argv', 'cwd', 'timeoutSeconds'])
        : head.args;
  return parseRequest(args === undefined ? { op: head.op } : { op: head.op, args });
}
