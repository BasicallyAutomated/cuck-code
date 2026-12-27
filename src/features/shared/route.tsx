/** /shared and /shared/:token (react-router object-form lazy: the router loads `Component`). */
import { useParams } from 'react-router';
import { TOKEN_PARAM } from './params.ts';
import { SharedPage } from './SharedPage.tsx';

export function Component() {
  const token = useParams()[TOKEN_PARAM];
  return <SharedPage key={token ?? ''} token={token} />;
}
