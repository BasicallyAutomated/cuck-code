# The self-update proof's app image (scripts/verify/self-update.ts): the REAL app (the engine, its sessions, its
# deploys feature, the LAN page with the routes the deploy runner's health gate reads), run from this tree's source
# as its D.7 proof child runs it (server/features/deploys/testing/local-self-child.ts --real), without the web build,
# the CLI bundle or Claude Code: none of them is part of updating itself, and a build of each version takes a minute
# on the capped builder instead of twenty. The proof's own versions differ from one another only by what the verify
# commits on top of this tree (a flavor file, migrations): ./entry.ts reads them.
# Build context: the repository root (the proof repository's commit, from bin/build).
FROM node:24.21.0-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV CI=true
WORKDIR /app
RUN corepack enable
# The dependencies first, from the manifests only: unchanged between the proof's versions, so this layer is cached.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/agent-runtime/package.json packages/agent-runtime/
COPY packages/chat-ui/package.json packages/chat-ui/
COPY packages/cli/package.json packages/cli/
COPY packages/memory/package.json packages/memory/
COPY packages/model-routing/package.json packages/model-routing/
COPY packages/react-virtuoso/package.json packages/react-virtuoso/
COPY packages/sdk/package.json packages/sdk/
COPY packages/tool-host/package.json packages/tool-host/
COPY packages/ui/package.json packages/ui/
COPY server/package.json server/
COPY site/package.json site/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
RUN mkdir -p /data && chown 10001:10001 /data
USER 10001:10001
# Last, so a new build id alone rebuilds only metadata (as docker/serve/Dockerfile).
ARG CUCK_BUILD_ID=
ENV CUCK_BUILD_ID=${CUCK_BUILD_ID}
ENV NODE_ENV=production
CMD ["node", "scripts/verify/lib/self-update-proof/entry.ts"]
