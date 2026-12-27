# The coding sandbox's image (A1.13): what a project's terminal, git and tests run in. The runner starts it from its
# fixed template (runner/src/template.ts: read-only root, no capabilities, no network, ONE bind at /work), so this
# image only has to carry the tools: a shell (bash, busybox for the rest), git and Node 24 (the sample project's
# tests run with `node --test`, TypeScript by type stripping). Pin the result by digest in the runner's config.
#
#   docker build -t cc-sandbox-node:24 server/features/code/sandbox
FROM node:24-alpine
RUN apk add --no-cache bash git \
 && git --version && node --version \
 && rm -rf /var/cache/apk/*
