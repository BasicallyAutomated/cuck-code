/** Where a projectless chat opens (`/code?chat=<session id>`). */
import { paths } from '../../../../app/route-paths.ts';
import { CODE_CHAT_PARAM } from '../../params.ts';

export const chatPath = (sessionId: string): string =>
  `${paths.route('code')}?${CODE_CHAT_PARAM}=${encodeURIComponent(sessionId)}`;
