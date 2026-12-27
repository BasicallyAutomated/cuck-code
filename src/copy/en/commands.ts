/**
 * Slash commands (packages/ui/src/commands/definitions.ts): the title and description of each, in both naming
 * styles. The key of a command's text is `commands.<id>.title` / `.description` plus the style (`.cuck`,
 * `.standard`); the aliases themselves are data in the definitions. Both styles are required for every command.
 */
export const commands = {
  help: {
    show: {
      title: { cuck: 'Show the commands', standard: 'Show the commands' },
      description: {
        cuck: 'List every command and the keys that go with them',
        standard: 'List every command and the keys that go with them',
      },
    },
  },
  session: {
    clear: {
      title: { cuck: 'Clear the conversation', standard: 'Clear the conversation' },
      description: {
        cuck: 'Start fresh in this chat: nothing before is remembered; earlier messages stay folded away',
        standard: 'Start fresh in this chat: nothing before is remembered; earlier messages stay folded away',
      },
    },
    compact: {
      title: { cuck: 'Squeeze the conversation', standard: 'Compact the conversation' },
      description: {
        cuck: 'Summarise the older turns now; say what to keep after it: [focus]',
        standard: 'Summarise the older turns now; say what to keep after it: [focus]',
      },
    },
    new: {
      title: { cuck: 'Invite a new session', standard: 'Start a new session' },
      description: {
        cuck: 'Start over with a fresh session in this project',
        standard: 'Start over with a fresh session in this project',
      },
    },
    resume: {
      title: { cuck: 'Call back an earlier session', standard: 'Resume an earlier session' },
      description: {
        cuck: 'List this project’s sessions, or pick one up where it stopped',
        standard: 'List this project’s sessions, or pick one up where it stopped',
      },
    },
    watch: {
      title: { cuck: 'Watch mode', standard: 'Live view' },
      description: {
        cuck: 'Watch a running session work, live',
        standard: 'Watch a running session work, live',
      },
    },
  },
  model: {
    select: {
      title: { cuck: 'Pick your bull', standard: 'Choose a model' },
      description: {
        cuck: 'List the models, or switch to the one you name',
        standard: 'List the models, or switch to the one you name',
      },
    },
    effort: {
      title: { cuck: 'Set the stamina', standard: 'Set the effort' },
      description: {
        cuck: 'Show how hard the model thinks, or set it (low, medium, high, max)',
        standard: 'Show how hard the model thinks, or set it (low, medium, high, max)',
      },
    },
  },
  mode: {
    select: {
      title: { cuck: 'Set the house rules', standard: 'Set the permission mode' },
      description: {
        cuck: 'Show the permission mode, or switch it (ask, acceptEdits, plan, bypass)',
        standard: 'Show the permission mode, or switch it (ask, acceptEdits, plan, bypass)',
      },
    },
  },
  run: {
    stop: {
      title: { cuck: 'Safeword', standard: 'Stop everything' },
      description: {
        cuck: 'Stop the running turn and everything it started, right now',
        standard: 'Stop the running turn and everything it started, right now',
      },
    },
  },
  checkpoint: {
    manage: {
      title: { cuck: 'Aftercare', standard: 'Checkpoints' },
      description: {
        cuck: 'List checkpoints, save one, or go back to one',
        standard: 'List checkpoints, save one, or go back to one',
      },
    },
  },
  memory: {
    remember: {
      title: { cuck: 'Pillow talk', standard: 'Remember this' },
      description: {
        cuck: 'Keep what you type next as a memory for later sessions',
        standard: 'Keep what you type next as a memory for later sessions',
      },
    },
  },
  agents: {
    list: {
      title: { cuck: 'The Boys', standard: 'Subagents' },
      description: {
        cuck: 'Show the helpers the Bull has sent off',
        standard: 'Show the subagents the agent has started',
      },
    },
  },
  machines: {
    list: {
      title: { cuck: 'The Neighbourhood', standard: 'Machines' },
      description: {
        cuck: 'Show the worker machines and how busy each is',
        standard: 'Show the worker machines and how busy each is',
      },
    },
  },
  review: {
    run: {
      title: { cuck: 'Call the Chaperone', standard: 'Review the changes' },
      description: {
        cuck: 'Have the Chaperone look over the changes so far',
        standard: 'Have the reviewer look over the changes so far',
      },
    },
  },
  project: {
    init: {
      title: { cuck: 'First date with the project', standard: 'Get to know the project' },
      description: {
        cuck: 'Read the project and propose its brief, module map, glossary and commands (add refresh to update them)',
        standard:
          'Read the project and propose its brief, module map, glossary and commands (add refresh to update them)',
      },
    },
  },
  plan: {
    start: {
      title: { cuck: 'Make a plan together', standard: 'Plan before changing anything' },
      description: {
        cuck: 'Switch to plan mode: read, ask and write a plan; nothing changes until you approve it',
        standard: 'Switch to plan mode: read, ask and write a plan; nothing changes until you approve it',
      },
    },
    close: {
      title: { cuck: 'Afterglow: close the plan', standard: 'Close the plan' },
      description: {
        cuck: 'Close the plan when it is done or you are moving on (also /plan done); its open steps stay on it as left open',
        standard:
          'Close the plan when it is done or you are moving on (also /plan done); its open steps stay on it as left open',
      },
    },
  },
  loop: {
    run: {
      title: { cuck: 'Keep going until it holds', standard: 'Repeat until it holds' },
      description: {
        cuck: 'Repeat a prompt until a condition holds or a count is reached: [N times] [until <condition>:] <prompt> (at most 25 runs)',
        standard:
          'Repeat a prompt until a condition holds or a count is reached: [N times] [until <condition>:] <prompt> (at most 25 runs)',
      },
    },
  },
  prompt: {
    insert: {
      title: { cuck: 'Use a pickup line', standard: 'Insert a saved prompt' },
      description: {
        cuck: 'Put one of your saved prompts in the message field: /prompt [title]',
        standard: 'Put one of your saved prompts in the message field: /prompt [title]',
      },
    },
  },
  auth: {
    login: {
      title: { cuck: 'Sign in', standard: 'Sign in' },
      description: { cuck: 'Sign in on this device', standard: 'Sign in on this device' },
    },
  },
  directory: {
    add: {
      title: { cuck: 'Bring another folder', standard: 'Add a folder' },
      description: {
        cuck: 'List the folders in this session, or bring one more along',
        standard: 'List the folders in this session, or add another one the agent may work in',
      },
    },
    change: {
      title: { cuck: 'Change the room', standard: 'Change the working directory' },
      description: {
        cuck: 'Show the working directory, or move into a folder inside the session’s folders',
        standard: 'Show the working directory, or move into a folder inside the session’s folders',
      },
    },
  },
  style: {
    select: {
      title: { cuck: 'Pick a costume', standard: 'Choose an output style' },
      description: {
        cuck: 'List the output styles, or switch to one (your own live in the output-styles folder)',
        standard: 'List the output styles, or switch to one (your own live in the output-styles folder)',
      },
    },
  },
  side: {
    ask: {
      title: { cuck: 'Whisper a side question', standard: 'Ask a side question' },
      description: {
        cuck: 'Ask something on the side; it never joins the main conversation',
        standard: 'Ask something on the side while the work goes on; it never joins the main conversation',
      },
    },
  },
  feedback: {
    send: {
      title: { cuck: 'Leave feedback', standard: 'Write feedback' },
      description: {
        cuck: 'Save feedback to a file on this machine that you can send on',
        standard: 'Save feedback to a file on this machine that you can send on; nothing is sent from here',
      },
    },
  },
  release: {
    notes: {
      title: { cuck: 'What’s new', standard: 'Release notes' },
      description: {
        cuck: 'Show what changed in the latest releases',
        standard: 'Show what changed in the latest releases',
      },
    },
  },
  config: {
    edit: {
      title: { cuck: 'Settings', standard: 'Settings' },
      description: {
        cuck: 'List the settings, or change one',
        standard: 'List the settings, or change one',
      },
    },
  },
  app: {
    exit: {
      title: { cuck: 'Leave', standard: 'Exit' },
      description: { cuck: 'Leave the session', standard: 'Leave the session' },
    },
  },
} as const;
