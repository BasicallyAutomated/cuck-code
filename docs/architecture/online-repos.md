# Online repositories

A project's repositories on GitHub, GitLab or any https Git host: the Online tab in the Code tab's side bar. A person
sees what is new there, merges it into their own version and pushes their work back. Nothing is merged or pushed by
itself.

The case it is built for: a person keeps their own version of an app. The project knows two repositories, the original
(read only) and their own copy (with an access token). A new version comes out: **Check for changes**, **Merge**,
**Push** to the copy.

| Part                                    | What                                                                 |
| --------------------------------------- | -------------------------------------------------------------------- |
| `src/api/contract/online-repos.ts`      | list, add, check, merge, push, remove                                |
| `server/features/online-repos/`         | the connections (one table) and what is done with one                |
| `src/features/code/views/online-repos/` | the panel                                                            |
| `server/features/git/push.ts`           | the way out it shares with pushing: `checkRemote` and `remoteCall`   |
| `server/features/code/app-source.ts`    | "New project › the app's own source", connected to the published one |

## Rules

- **The way out.** https only, a public address, git pinned to the address that was checked, no redirect. The
  credential is one of the project's secrets, by name; its value goes through the environment to one git call and is
  scrubbed from what git prints. It is never in an address or in the repository's configuration.
- **Checking changes no file.** It fetches one branch to `refs/remotes/online-<id>/<branch>`. How far apart the two are,
  the new commits and the files that would conflict (`git merge-tree`) are read from the project's own repository.
- **A merge is all or nothing.** It happens only when git can do it without a conflict and no uncommitted change is in
  its way. Otherwise it answers the files and has changed nothing. The commits are already in the project, so a session
  can do that merge with no network: the panel's button asks the open chat to, with the ref and the files.
- **Nothing of the repository runs** (hooks, filters, drivers): its commits came from somewhere else.
- **A push never forces.** When the other side has commits the project lacks, it is refused and says to merge first.
- The merge commit carries the person's display name and no address of theirs: it may go to a public host.

Proof: `server/features/online-repos/online-repos.test.ts` runs the whole story against git's own HTTP server.
