/**
 * Copy owned by the Build Program workflow template (server/features/workflows/templates/build-program): its starter's
 * three questions, its phases and what its heartbeat reports. A FRAGMENT, not yet in the catalog: nothing in the app
 * shows it until the starters gallery can ask a starter's questions. That screen registers it in this folder's index.ts
 * (and es/, pt/) and loads it with the tab that shows it; the template's own test reads the three files directly.
 */
export const buildProgram = {
  title: 'Build Program',
  description:
    'Build a planned project in parallel lanes, merged in batches behind one gate. It asks for the plan, the repos and the machines.',
  starter: {
    plan: {
      label: 'The plan',
      help: 'What you want built, in your own words. The first sweep turns it into ledger lines, one per deliverable.',
    },
    repos: {
      label: 'The repos',
      help: 'Each repository the program builds. Each gets its own integration branch and its own merge queue.',
    },
    machines: {
      label: 'The machines',
      help: 'The machines it may use. One must hold the integration branch; the rest take lanes and gate shards.',
    },
    problems: {
      no_plan: 'Write the plan first.',
      no_repo: 'Name at least one repo.',
      bad_repo_name: 'A repo name uses letters, digits, dots, dashes and underscores only.',
      no_machine: 'Choose at least one machine.',
      no_integration_machine: 'One machine must hold the integration branch.',
    },
  },
  phase: {
    plan: 'Plan and ledger',
    sweep: 'Sweep',
    lanes: 'Lanes',
    preflight: 'Pre-flight',
    merge: 'Merge queue',
    gate: 'Wave gate',
    close: 'Close',
  },
  heartbeat: {
    resumed: 'Resumed the build program ({why}).',
    flagged: 'The build program needs you: {why}.',
    idle: '{machine} sat idle while {job} waited.',
  },
} as const;
