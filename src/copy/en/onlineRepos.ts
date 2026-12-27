/**
 * Copy owned by the online repositories panel (src/features/code/views/online-repos): the GitHub, GitLab or other Git
 * repositories a project takes new versions from and sends its own work to.
 */
export const onlineRepos = {
  label: 'Online',
  title: 'Online repositories',
  intro:
    'Connect this project to repositories on GitHub, GitLab or any Git host. See what is new there, merge it into your own version, and push your work back. Nothing is merged or pushed until you say so.',
  regionLabel: 'This project’s online repositories',
  errorTitle: 'Couldn’t load the online repositories',
  empty: {
    title: 'No online repositories',
    description:
      'Add the original this project was made from to merge its new versions, or your own copy to push your work to.',
  },
  add: {
    button: 'Add a repository',
    title: 'Add an online repository',
    description: 'A public repository needs only its address. To read a private one, or to push, choose a secret.',
    url: 'Address',
    urlHelp: 'The https address you would clone, such as https://github.com/you/your-app.git',
    name: 'Name',
    nameHelp: 'What this project calls it. Left empty: the end of its address.',
    branch: 'Branch',
    secret: 'Sign in with',
    secretHelp:
      'An access token kept in this project’s secrets. On GitHub: a fine-grained token for this repository with Contents set to read and write.',
    noSecret: 'Nothing (public, read only)',
    option: '{name}',
    noSecrets: 'To push, first add an access token in this project’s secrets.',
    required: 'Fill this in.',
    notHttps: 'Use the address that starts with https://',
    submit: 'Add repository',
    failed: 'Couldn’t add the repository',
  },
  status: {
    unchecked: 'Not checked yet',
    current: 'Up to date',
    incoming: 'New there: {count}',
    outgoing: 'Not pushed: {count}',
    conflicts: 'Conflicts',
    unrelated: 'Not related',
  },
  facts: {
    label: 'About {name}',
    branch: 'Branch {branch}',
    readOnly: 'Read only',
    secret: 'Signs in with {name}',
    checked: 'Checked',
  },
  news: {
    show: 'What’s new',
    hide: 'Hide what’s new',
    more: 'And older commits: {count}',
  },
  actions: {
    check: 'Check for changes',
    merge: 'Merge into {branch}',
    push: 'Push',
    remove: 'Remove {name}',
  },
  conflicts: {
    title: 'You and {name} changed the same lines',
    body: 'Nothing was changed. An agent can do this merge with you: it keeps your version’s changes and asks where both sides matter.',
    more: 'And other files: {count}',
    ask: 'Ask this chat to merge it',
    asked: 'Asked in the open chat',
    request:
      'Merge the new version of {name} into my version. It is already fetched: run `git merge {ref}` (no network needed). It conflicts in: {files}. Keep my own changes and bring in theirs; where both changed the same thing and one must give way, show me the two and ask. Then run the project’s checks and commit the merge.',
  },
  unsaved: {
    title: 'Commit your changes first',
    body: 'The merge changes files that have changes you have not committed: {files}',
  },
  unrelated: {
    title: 'These two share no history',
    body: 'Git can only merge versions that started from the same repository. Start a project from {name}, then bring your changes over.',
  },
  push: {
    title: 'Push to {name}?',
    description: 'Your commits on {branch} go to {url}. Everyone who can read that repository can read them.',
    confirm: 'Push',
    done: 'Pushed to {name}',
    failed: 'Couldn’t push',
  },
  remove: {
    title: 'Remove {name} from this project?',
    description: 'The repository itself and everything already merged from it stay as they are.',
    confirm: 'Remove',
    failed: 'Couldn’t remove the repository',
  },
  merge: {
    done: 'Merged {name}',
    nothing: 'Nothing new to merge',
    failed: 'Couldn’t merge',
  },
  checkFailed: 'Couldn’t check the repository',
} as const;
