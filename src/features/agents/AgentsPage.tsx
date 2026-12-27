import { useSearchParams } from 'react-router';
import { ShellPage } from '../../app/shell/index.ts';
import type { PlacedModule } from '../../app/workbench/placement.ts';
import { APP_WORKBENCH } from '../../app/workbench/hosts.ts';
import { modulesOn, WORKBENCH_VIEW_PARAM } from '../../app/workbench/addresses.ts';
import { WorkbenchViews } from '../../app/workbench/WorkbenchViews.tsx';
import { useCopy } from '../../copy/index.ts';
import { Button } from '@cuckcode/ui';
import { RunsHeaderOwnsNewContext } from './runs-header.ts';
import { useCreateDialog } from './use-create-dialog.ts';
import styles from './agents.module.css';

export interface AgentsPageProps {
  /** Test seam: the placed modules (default: this build's, config/workbench.ts). */
  readonly workbench?: readonly PlacedModule[];
}

/**
 * /agents: everyday agent activity — the modules config/workbench.ts leaves on this page (background runs and spaces
 * by default), one tab each (`?view=`, replaced rather than pushed), then links to the agent modules that live in the
 * Lab (or wherever they were placed). Each module fetches its own data through its StateView; with nothing to show
 * the page says so. While the Runs tab is showing, the header carries its primary action, *New run*.
 */
export function AgentsPage({ workbench = APP_WORKBENCH }: AgentsPageProps) {
  const t = useCopy();
  const [params] = useSearchParams();
  const [, setCreating] = useCreateDialog();
  const here: readonly string[] = modulesOn(workbench, { kind: 'owner', owner: 'agents' }).map(
    (placed) => placed.module.id,
  );
  const requested = params.get(WORKBENCH_VIEW_PARAM);
  const shown = requested !== null && here.includes(requested) ? requested : here[0];
  const runsShown = shown === 'runs';
  return (
    <ShellPage
      title={t('shell.routes.agents')}
      {...(runsShown
        ? {
            actions: (
              <Button
                variant="primary"
                icon="plus"
                onClick={() => {
                  setCreating(true);
                }}
              >
                {t('agents.runs.newRun')}
              </Button>
            ),
          }
        : {})}
    >
      <RunsHeaderOwnsNewContext value={runsShown}>
        <div className={styles['content']}>
          <WorkbenchViews
            owner="agents"
            label={t('agents.viewsLabel')}
            empty={{ icon: 'routeAgents', title: t('agents.none.title'), description: t('agents.none.description') }}
            workbench={workbench}
          />
        </div>
      </RunsHeaderOwnsNewContext>
    </ShellPage>
  );
}
