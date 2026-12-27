# Security policy

## Reporting a vulnerability

Please report security problems **privately**, through GitHub's form:

**[Report a vulnerability](https://github.com/BasicallyAutomated/cuck-code/security/advisories/new)**

Only you and the maintainers can read what you send there. You need a GitHub account.

Please include:

- what the problem is and what an attacker could do with it;
- the version or commit you tested (`--version`, Settings › About, or the commit id);
- how you run it: the desktop app, the web app, the command line, local mode or a server;
- the steps to reproduce it (a proof of concept if you have one);
- whether you want to be credited, and under what name.

Do not open a public issue, change request or discussion for a vulnerability, and do not test against deployments
you do not own. If your report needs to be encrypted, say so in a first short message: the project's key is
published with its first signed release.

## Disclosure process

We follow coordinated disclosure:

1. **Acknowledgement** within 7 days of your report, with the person handling it.
2. **Triage** within 14 days: we confirm the problem (or explain why we think it is not one), rate its severity
   (CVSS 4.0) and tell you which versions are affected.
3. **Fix**: we develop it privately and may ask you to check it. We aim to release it within 90 days of the report;
   sooner for problems that are critical or already exploited, and later only if we agree it with you.
4. **Release**: a fixed version, then a security advisory naming the affected and fixed versions, the severity, a
   CVE identifier where one applies, and credit if you want it.
5. **Disclosure**: you are free to publish your own write-up once the advisory is out, or at the date we agreed.

If we stop answering for 30 days at any step, you may disclose after telling us your date.

## Safe harbour

Research done in good faith under this policy is welcome. We will not pursue legal action for it, provided you test
only on your own installation, do not access, change or keep other people's data, do not degrade a service other
people use, and give us reasonable time to fix the problem before you disclose it.

## Scope

In scope: everything in this repository: the web app, the desktop app (Tauri), the CLI, the server and its runner,
the tool hosts (`packages/tool-host`, `src-tauri/tool-host`), and the release tooling.

Out of scope:

- third-party dependencies (report those upstream; tell us too if Cuck Code is affected);
- deployments operated by other people;
- problems that need an already-compromised machine or account;
- what a setting does by design once its owner turns it on: Bypass mode running without asking, a network target
  granted write access, a sandbox profile given the network. Report it if such a setting can be turned on without
  the right person, or does more than it says.

## Supported versions

Cuck Code has not had a release yet. Until 1.0, only the latest release receives security fixes.

## Our own safeguards

Every change passes `pnpm check:secrets` and `pnpm check:private-infra` (no secrets, host names, LAN addresses or
personal paths in the tree), and each public release is a scanned snapshot (`docs/release.md`). There is no
telemetry, and the defaults on a new machine are safe: network off, Bypass held by nobody, every write asked for.
