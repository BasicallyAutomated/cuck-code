/**
 * Copy owned by the /lab page and its own modules (Traces, Experiments, Evals, Compare, Platform). Module names live
 * in ./lab.manifest.ts (start-up: the palette and other hosts show them); traces, experiments and suites are server
 * data, so only the page's own words are here.
 */
export const lab = {
  /** Lab › Models › Evaluations and Learned routing (A4b.10). */
  evaluations: {
    title: 'Evaluations',
    description:
      'Standard coding and automation tasks, each with a check, run when you ask: for the models that joined or moved in the chains or the ladder, or for every model. Saving a chain never runs them by itself. A model that scores below the trusted score is held: the router leaves it out until you accept it.',
    regionLabel: 'Model evaluations',
    errorTitle: 'Couldn’t load the evaluations',
    empty: {
      title: 'No evaluation has run yet',
      description: 'The suite runs when you evaluate the models that moved in the chains or the ladder, or run it.',
    },
    modelTitle: '{model} ({id})',
    suite: 'Suite {version}: {count} tasks',
    runAll: 'Run now',
    runQueued: 'The evaluations are queued',
    pending: {
      title: 'Models not evaluated in their new place: {count}',
      models: 'Moved since their last evaluation: {models}',
      estimate:
        'Evaluating them runs the suite with your accounts’ keys: up to {calls} model calls ({perModel} for each model). Saving a chain never runs it by itself.',
      autoRun: 'This server also runs it by itself when a chain or the ladder is saved.',
      run: 'Evaluate these models',
      queued: 'The models that moved are queued for evaluation',
    },
    runFailed: 'The evaluations weren’t queued',
    accept: 'Accept',
    accepted: 'Trusted again: the router may use it',
    acceptFailed: 'The model wasn’t accepted',
    status: {
      trusted: 'Trusted',
      held: 'Held',
    },
    acceptedByPerson: 'Accepted by a person',
    heldNote: 'Not routed until a person accepts it',
    score: 'Scored {score}',
    baseline: 'Trusted score {score}',
    floor: 'No trusted model in its tier: needs {score}',
    runs: 'Recent runs',
    runState: {
      running: 'Running',
      done: 'Done',
      failed: 'Failed',
    },
    trigger: {
      chainChanged: 'A chain changed',
      ladderChanged: 'The ladder changed',
      catalogueChanged: 'The model or the suite changed',
      newModel: 'A new model',
      manual: 'Run by a person',
    },
    failedTasks: 'Failed: {tasks}',
    passed: '{passed} of {total} tasks passed',
    learned: {
      title: 'Learned routing',
      description:
        'How each ladder entry has done on each kind of task. A verifier passing or a person accepting the work is a success; a failed verifier or an undo is a failure. A kind with no tasks has no rate yet.',
      regionLabel: 'Learned routing',
      errorTitle: 'Couldn’t load learned routing',
      empty: {
        title: 'No outcomes yet',
        description: 'Rates appear once tasks on the ladder have been checked, accepted or undone.',
      },
      kindOn: '{kind} tasks on {model}',
      rate: '{rate} of {tasks} tasks',
      cost: '{cost} spent',
      unpriced: '{count} without a price',
      starts: 'Where the next task starts',
      startsAt: '{kind}: starts at {entry}',
      noStart: '{kind}: not enough evidence yet, the router decides',
      bar: 'An entry starts a kind of task once it reaches {threshold} over at least {count} tasks.',
      held: 'Held models, left off the ladder: {models}',
    },
  },
  errorTitle: 'Couldn’t load the Lab',
  /** Each snapshot module's data region (named apart from its page). */
  regions: {
    traces: 'Trace data',
    experiments: 'Experiment list',
    evals: 'Test suites',
  },
  /** The Traces module with no traces and no figures yet. */
  empty: {
    title: 'Nothing in the Lab yet',
    description: 'Traces, experiments and test suites will settle here once there is something to look into.',
  },
  summary: 'Updated {time}',
  /** Every module placed somewhere else (config/workbench.ts). */
  none: {
    title: 'Nothing in the Lab',
    description: 'The AI tools of this app live in other places.',
  },
  /** Capability `workbench.access`: the role lacks the `lab.access` permission. */
  denied: {
    title: 'The Lab isn’t open to you',
    description: 'The Lab isn’t available in this app right now.',
  },
  accessErrorTitle: 'Couldn’t check your access to the Lab',
  /** The compact layout's back control from a section to the section list. */
  back: 'All Lab sections',
  investigate: {
    tracesTitle: 'Recent traces',
    tracesDescription: 'Every request the assistant handled, newest first.',
    tracesTable: 'Trace list',
    search: {
      label: 'Search traces',
      placeholder: 'Search requests or models',
    },
    statusFilter: 'Status',
    filter: {
      all: 'All',
      ok: 'OK',
      slow: 'Slow',
      error: 'Errors',
    },
    shown: {
      one: '{count} trace',
      other: '{count} traces',
    },
    columns: {
      request: 'Request',
      model: 'Model',
      status: 'Status',
      latency: 'Latency',
      tokens: 'Tokens',
      started: 'Started',
    },
    status: {
      ok: 'OK',
      slow: 'Slow',
      error: 'Error',
    },
    noMatch: {
      title: 'No traces match',
      description: 'Try another search or status.',
    },
  },
  manage: {
    status: {
      draft: 'Draft',
      running: 'Running',
      paused: 'Paused',
      complete: 'Complete',
    },
    serving: 'Serving traffic',
    rollout: 'Rollout',
    owner: 'Owner',
    updated: 'Updated',
    saveFailed: 'The experiment wasn’t updated',
    empty: {
      title: 'No experiments yet',
      description: 'Experiments you set up will be listed here.',
    },
  },
  test: {
    cases: {
      one: '{count} case',
      other: '{count} cases',
    },
    run: 'Run suite',
    neverRun: 'Not run yet',
    lastRun: 'Last run {time} · took {duration}',
    passing: 'Passing',
    results: {
      passed: '{count} passed',
      failed: '{count} failed',
      skipped: '{count} skipped',
    },
    showResults: 'Show results',
    hideResults: 'Hide results',
    caseStatus: {
      passed: 'Passed',
      failed: 'Failed',
      skipped: 'Skipped',
    },
    /** Announced when a run finishes. */
    finished: '{suite} finished: {passed} passed, {failed} failed',
    runFailed: 'The suite couldn’t run',
    empty: {
      title: 'No test suites yet',
      description: 'Suites of test cases you add will be listed here.',
    },
  },
  /** The Compare view (capability `lab.compare`): one prompt, two or three models side by side. */
  compare: {
    description: 'Ask once and read two or three models’ answers side by side. Nothing here is saved to your history.',
    formLabel: 'Comparison',
    prompt: {
      label: 'Prompt',
      placeholder: 'Ask something to compare the answers…',
      required: 'Enter a prompt to compare',
    },
    models: {
      label: 'Models',
      description: 'Choose two or three.',
      /** A model's checkbox: its name (server data). */
      option: '{model}',
      unavailable: '{model} (unavailable)',
      count: 'Choose two or three models',
      regionLabel: 'Models to compare',
      errorTitle: 'Couldn’t load the models',
      empty: {
        title: 'No models to compare',
        description: 'Models you can use will be listed here.',
      },
    },
    run: 'Compare',
    stopAll: 'Stop all',
    reset: 'New comparison',
    resultsLabel: 'Answers side by side',
    stop: 'Stop {model}',
    columnActions: 'Actions for {model}',
    status: {
      starting: 'Starting',
      streaming: 'Writing',
      done: 'Done',
      stopped: 'Stopped',
      error: 'Failed',
    },
    waiting: 'Waiting for the first words…',
    stoppedEmpty: 'Stopped before it answered.',
    tokens: {
      one: '{count} token',
      other: '{count} tokens',
    },
    took: 'Took {duration}',
    /** Announced once, when every column has finished. */
    finished: 'Comparison finished',
  },
} as const;
