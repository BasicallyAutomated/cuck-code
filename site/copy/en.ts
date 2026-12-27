/**
 * The site's copy catalog (English). Same rules as the app's catalog (docs/design-bible/02-voice-and-copy.md):
 * sentence case, the typographic apostrophe `’`, the ellipsis character `…`, no exclamation marks, no emoji, and
 * the product's name only as `{appName}` (filled from brand/brand.config.ts). site/tests/copy.test.ts checks the
 * mechanical rules.
 *
 * The app's catalog is not reused: the site speaks to people who do not have the app yet, and its strings would
 * bloat the app's bundle. Keep the voice the same.
 */
export const siteCopy = {
  meta: {
    /** A page's <title>: the page, an en dash, the app's name. */
    pageTitle: '{page} – {appName}',
    homeTitle: '{appName} – {tagline}',
    tagline: 'Watch AI write your code',
  },
  skipLink: 'Skip to content',
  nav: {
    label: 'Main',
    home: '{appName} home',
    features: 'Features',
    pricing: 'Pricing',
    docs: 'Docs',
    download: 'Download',
  },
  theme: {
    toDark: 'Switch to the dark theme',
    toLight: 'Switch to the light theme',
  },
  hero: {
    title: 'Agents write, run and test your code while you watch',
    primary: 'Download {appName}',
    secondary: 'Read the docs',
  },
  features: {
    title: 'Everything you need, nothing in the way',
    lede: 'Run {appName} on your own folder with no account, or as a server for your team. Open source, with no telemetry.',
    items: {
      code: {
        title: 'Code with agents',
        body: 'Agents edit, run and test your project in your own folder or a sandbox, and every change shows as it happens.',
      },
      approvals: {
        title: 'Stay in control',
        body: 'Every write asks first until you say otherwise. The network starts off, and no one holds Bypass by default.',
      },
      fleet: {
        title: 'Use every machine you have',
        body: 'Pair your other computers as workers, and long jobs run where there is room.',
      },
      chat: {
        title: 'Chat with an assistant',
        body: 'Ask, draft and think out loud. Replies stream in as they’re written, with code, tables and maths.',
      },
      canvas: {
        title: 'Write beside the conversation',
        body: 'Longer pieces open in a canvas next to the chat, so you can edit them while you talk.',
      },
      documents: {
        title: 'Keep your documents',
        body: 'Notes, specs and summaries in plain Markdown, saved as you type, with every version kept.',
      },
      calendar: {
        title: 'See your week',
        body: 'Your events by day, week or month, ready to plan around.',
      },
      files: {
        title: 'Find your files',
        body: 'Upload, sort into folders and preview what you share in conversations.',
      },
      images: {
        title: 'Make pictures',
        body: 'Describe an image and refine it until it’s right.',
      },
      apps: {
        title: 'Build small apps',
        body: 'Turn a conversation into a tool you can open again: forms, tables and charts.',
      },
      agents: {
        title: 'Shape your assistants',
        body: 'Saved prompts, custom assistants, memory and connected tools, each under your control.',
      },
      projects: {
        title: 'Work as a team',
        body: 'Projects, boards and tasks that your team and your assistants share.',
      },
      dashboard: {
        title: 'Start from an overview',
        body: 'A dashboard of what matters today, arranged the way you like.',
      },
      directory: {
        title: 'Know who’s who',
        body: 'Everyone you work with, with their presence and how to reach them.',
      },
      export: {
        title: 'Take your work with you',
        body: 'Export conversations and documents as Markdown, JSON, HTML or PDF.',
      },
    },
  },
  screenshots: {
    title: 'See it in action',
    lede: 'Light or dark, on a phone or a wide screen.',
    label: 'Screenshots',
    placeholder: 'Screenshot coming soon',
    items: {
      chat: {
        caption: 'Conversations',
        alt: 'A conversation in {appName}, with code, a table and a reply streaming in.',
      },
      dashboard: { caption: 'Dashboard', alt: 'The {appName} dashboard: charts, tiles and a list of recent activity.' },
      editor: { caption: 'Documents', alt: 'A Markdown document in the {appName} editor, with its preview.' },
      collaboration: { caption: 'Projects', alt: 'A {appName} project board with tasks in columns.' },
    },
  },
  pricing: {
    title: 'Plans for every pace',
    lede: 'Start free. Change or cancel your plan at any time.',
    free: 'Free',
    perMonth: '{price} a month',
    perYear: 'or {price} a year',
    recommended: 'Recommended',
    choose: 'Choose {plan}',
  },
  faq: {
    title: 'Questions and answers',
    items: [
      {
        question: 'Is there a free plan?',
        answer: 'Yes. The free plan has everything you need to try {appName}, with monthly limits.',
      },
      {
        question: 'Which platforms does {appName} run on?',
        answer: 'Windows, macOS and Linux as a desktop app, and any modern browser on the web.',
      },
      {
        question: 'Can I take my data with me?',
        answer: 'Yes. Export any conversation as Markdown, JSON or PDF, and any document as Markdown, HTML or PDF.',
      },
      {
        question: 'Is it accessible?',
        answer: 'It works with a keyboard alone, with screen readers, at 200% text size and in both themes.',
      },
    ],
  },
  download: {
    title: 'Get {appName}',
    lede: 'Install it on your computer, or open it in your browser.',
    platforms: {
      windows: 'Download for Windows',
      macos: 'Download for macOS',
      linuxDeb: 'Download for Linux (.deb)',
      linuxRpm: 'Download for Linux (.rpm)',
      web: 'Open in your browser',
    },
  },
  footer: {
    label: 'Footer',
    legal: 'Legal',
    product: 'Product',
    links: {
      terms: 'Terms of service',
      privacy: 'Privacy policy',
      cookies: 'Cookie policy',
      licences: 'Open-source licences',
    },
  },
  docs: {
    title: 'Documentation',
    lede: 'Guides for people using {appName}, the API reference and the command-line tools.',
    navLabel: 'Documentation',
    onThisPage: 'On this page',
    groups: {
      guides: 'Guides',
      api: 'API reference',
      tools: 'Tools',
    },
    search: {
      title: 'Search',
      label: 'Search the docs',
      placeholder: 'Search the docs…',
      submit: 'Search',
      results: 'Search results',
      count: { one: '{count} result', other: '{count} results' },
      none: 'Nothing matches “{query}”. Try another word.',
      empty: 'Type a word to search every page.',
      noScript: 'Search needs JavaScript. Browse the pages in the menu instead.',
    },
    source: 'View the source of this page',
    tableLabel: 'Scrollable table',
    api: {
      title: 'API reference',
      lede: 'Every endpoint of the {appName} API, grouped by area. The contract is generated from the app’s code.',
      operations: { one: '{count} endpoint', other: '{count} endpoints' },
      parameters: 'Parameters',
      requestBody: 'Request body',
      response: 'Response',
      streams: 'Streams events',
      property: 'Property',
      type: 'Type',
      required: 'Required',
      yes: 'Yes',
      no: 'No',
      noProperties: 'No properties.',
    },
  },
  notFound: {
    title: 'Page not found',
    body: 'The page you’re looking for isn’t here. It may have moved.',
    home: 'Go to the home page',
  },
} as const;

export type SiteCopy = typeof siteCopy;
