/** /settings route module: settings is a dialog now, so the old page address opens it over the home page. */
import { Navigate } from 'react-router';
import { paths } from '../../app/routes.ts';

export function Component() {
  return <Navigate to={paths.settingsDialog()} replace />;
}
