/** /fleet and /fleet/:machineId route module (react-router object-form lazy: the router loads `Component`). */
import { useParams } from 'react-router';
import { FleetPage } from './FleetPage.tsx';
import { MACHINE_PARAM } from './params.ts';

export function Component() {
  return <FleetPage openId={useParams()[MACHINE_PARAM] ?? null} />;
}
