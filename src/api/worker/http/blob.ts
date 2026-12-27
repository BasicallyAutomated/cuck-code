/**
 * A route for an endpoint that answers bytes of known types (pictures, video, captions): asks for exactly those in
 * `Accept`, refuses an answer of any other type (the UI makes a same-origin blob: URL of it, so its type must be one
 * the app expects), and types the Blob with the checked essence. Only the path params are logged (ids).
 */
import type { EndpointId, RequestParts } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import type { CallContext } from '../backend.ts';
import { mimeEssence } from '../mime.ts';
import type { HttpContext } from './types.ts';

const HEADER = { contentType: 'content-type' } as const;

export function typedBlobRoute(endpoint: EndpointId, types: readonly string[], refusal: string) {
  const accepted: ReadonlySet<string> = new Set(types);
  const accept = types.join(', ');
  return (http: HttpContext, params: RequestParts, ctx: CallContext): Promise<Blob> =>
    http.logged(endpoint, params.path ?? null, ctx, async (signal) => {
      const response = await http.request(endpoint, params, signal, { accept });
      const type = mimeEssence(response.headers.get(HEADER.contentType));
      if (!accepted.has(type)) throw new ApiFailure(http.detail('unknown', refusal, response));
      let blob: Blob;
      try {
        blob = await response.blob();
      } catch (error) {
        throw http.networkFailure(error, signal);
      }
      return blob.type === type ? blob : blob.slice(0, blob.size, type);
    });
}

/**
 * A route for an endpoint that answers a file's bytes of any type (the Code tab's viewers): the answer keeps the type
 * the server gave. The Blob is only ever turned into a same-origin blob: URL and drawn by a viewer chosen from the
 * file's NAME, never run, so no type is refused here (the server sends `nosniff` and `sandbox` besides).
 */
export function anyBlobRoute(endpoint: EndpointId) {
  return (http: HttpContext, params: RequestParts, ctx: CallContext): Promise<Blob> =>
    http.logged(endpoint, params.path ?? null, ctx, async (signal) => {
      const response = await http.request(endpoint, params, signal, { accept: '*/*' });
      try {
        return await response.blob();
      } catch (error) {
        throw http.networkFailure(error, signal);
      }
    });
}
