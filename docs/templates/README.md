# Issue and change templates

Plain Markdown templates for the public repository's issues and change requests. They are host-neutral on purpose:
the public host is chosen at the first release (never GitHub), and each host reads templates from its own folder.
When it is chosen, these files are copied into that folder unchanged; until then they live here.

| Template                                 | Used for                                                        |
| ---------------------------------------- | --------------------------------------------------------------- |
| [bug-report.md](bug-report.md)           | something does not work as the docs say                         |
| [feature-request.md](feature-request.md) | something the app should do and does not                        |
| [change-request.md](change-request.md)   | a change you send (merge request or pull request)               |
| [security.md](security.md)               | the entry that sends a vulnerability to `SECURITY.md`, not here |

A security problem is never an issue: [SECURITY.md](../../SECURITY.md) says how to report it privately.
