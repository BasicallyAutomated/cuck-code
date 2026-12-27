# Change fragments

One file per user-visible change, added with the change itself:

```sh
pnpm change minor "Search finds messages in threads too."
```

`pnpm release:version` turns every fragment here into the next CHANGELOG.md section, bumps the version by the
largest `bump` (`major` for breaking changes, `minor` for features, `patch` for fixes) and deletes the fragments.
`pnpm release:status` shows what is pending. The recipe: docs/recipes/cut-a-release.md.
