# Change request

<!-- Thank you. CONTRIBUTING.md says what a change has to pass. -->

## What it changes, and why

<!-- One paragraph. Link the issue it closes, if there is one. -->

## How it was tested

<!-- The commands you ran and what they showed (pnpm check:static, pnpm test, the suites your change touches).
A behaviour change comes with a test that fails without it. -->

## Checklist

- [ ] Every commit is signed off (`git commit -s`; `pnpm check:dco --range main..HEAD` passes).
- [ ] `pnpm check:static` and `pnpm test` pass.
- [ ] Strings users see are in the copy catalog; styling goes through brand tokens.
- [ ] No new dependency, or the reason is below (permissive licence, at least 7 days old).
- [ ] No secrets and no private infrastructure (host names, IP addresses, personal paths) in code or docs.
- [ ] Docs updated where the behaviour changed.

## Notes for the reviewer
