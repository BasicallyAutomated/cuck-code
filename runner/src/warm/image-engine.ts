/**
 * The image half of the engine API the warm starts need (A3.18): inspect, list by label, commit a build container,
 * remove. A separate client over the same socket as ../engine.ts (which holds only container calls), so the
 * sandbox's own client keeps its small surface. Everything here acts on images this runner labelled
 * (`cc.runner` + `cc.warm.key`), except `available`, which only reads.
 */
import { request } from 'node:http';

export interface ImageSummary {
  readonly Id: string;
  readonly Created: number;
  readonly Labels: Readonly<Record<string, string>> | null;
  readonly RepoTags: readonly string[] | null;
}

export interface ImageInspect {
  readonly Id: string;
  readonly Created: string;
  readonly Config: { readonly Labels: Readonly<Record<string, string>> | null; readonly Env: readonly string[] | null };
}

export interface CommitSpec {
  readonly repo: string;
  readonly tag: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly env: readonly string[];
}

export interface ImageEngine {
  inspect(ref: string): Promise<ImageInspect | null>;
  list(labelFilter: string): Promise<readonly ImageSummary[]>;
  commit(containerId: string, spec: CommitSpec): Promise<string>;
  remove(id: string): Promise<void>;
  /** Unpacks a tar archive at `path` inside a container (the build's manifests; never a sandbox). */
  putArchive(containerId: string, path: string, tar: Buffer): Promise<void>;
}

export class ImageEngineError extends Error {
  override readonly name = 'ImageEngineError';
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function socketImages(socketPath: string): ImageEngine {
  const call = (
    method: string,
    path: string,
    body?: unknown,
    raw?: { readonly type: string; readonly data: Buffer },
  ): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const payload = raw?.data ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
      const type = raw?.type ?? 'application/json';
      const req = request(
        {
          socketPath,
          method,
          path,
          headers: payload === undefined ? {} : { 'content-type': type, 'content-length': payload.length },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') });
          });
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  const fail = (answer: { status: number; text: string }): never => {
    let message = answer.text.slice(0, 300);
    try {
      message = (JSON.parse(answer.text) as { message?: string }).message ?? message;
    } catch {
      // not JSON: the raw text
    }
    throw new ImageEngineError(answer.status, message);
  };
  return {
    async inspect(ref) {
      const answer = await call('GET', `/images/${encodeURIComponent(ref)}/json`);
      if (answer.status === 404) return null;
      if (answer.status >= 400) fail(answer);
      return JSON.parse(answer.text) as ImageInspect;
    },
    async list(labelFilter) {
      const filters = encodeURIComponent(JSON.stringify({ label: [labelFilter] }));
      const answer = await call('GET', `/images/json?filters=${filters}`);
      if (answer.status >= 400) fail(answer);
      return JSON.parse(answer.text) as ImageSummary[];
    },
    async commit(containerId, spec) {
      const query = new URLSearchParams({ container: containerId, repo: spec.repo, tag: spec.tag, pause: 'true' });
      const answer = await call('POST', `/commit?${query.toString()}`, { Labels: spec.labels, Env: spec.env });
      if (answer.status >= 400) fail(answer);
      return (JSON.parse(answer.text) as { Id: string }).Id;
    },
    async remove(id) {
      const answer = await call('DELETE', `/images/${encodeURIComponent(id)}?noprune=false`);
      if (answer.status >= 400 && answer.status !== 404 && answer.status !== 409) fail(answer);
    },
    async putArchive(containerId, path, tar) {
      const query = new URLSearchParams({ path });
      const answer = await call(
        'PUT',
        `/containers/${encodeURIComponent(containerId)}/archive?${query.toString()}`,
        undefined,
        {
          type: 'application/x-tar',
          data: tar,
        },
      );
      if (answer.status >= 400) fail(answer);
    },
  };
}
