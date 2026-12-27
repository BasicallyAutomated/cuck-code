# The always-on instance: `serve` (L.16), the engine and the web UI in one container, linux/amd64.
#
# It only runs the engine and the page. Builds and tests run on the machines a person picks through the agents, so
# the image carries no build toolchain: Node, the engine tree, the web build and the CLI bundle, plus the three tools
# the engine itself shells out to: git (a new project is `git init`; checkpoints, lanes, blame), ssh/scp (SSH
# targets and the machines the agents reach) and the CA roots git and ssh need for https remotes. And Claude Code
# (pinned, integrity-checked): the sessions of a project with a Claude account run on it as that account. And Codex
# (pinned, integrity-checked): a chat on the Codex harness runs on it as a ChatGPT plan or an OpenAI key.
#
# Build context: the repository root.
#   docker build --platform linux/amd64 -f docker/serve/Dockerfile -t serve:local .
# Contract (env, volume, ports, health): docker/serve/README.md.
#
# Local mode is set here, explicitly (entrypoint.sh): the engine's own data folder is /data, its secret goes to a
# 0600 file (no keychain in a container), the page listens on every address. Release defaults are not touched.

ARG NODE_VERSION=24.21.0

# ---- build: web bundle, CLI bundle, engine tree --------------------------------------------------------------
FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS build
ENV CI=true
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm exec vite build --mode tauri \
 && node packages/cli/build.ts \
 && node scripts/native/engine-bundle.ts --target x86_64-unknown-linux-gnu --tree-only \
 && node -e "const b=require('./packages/cli/dist/package.json').bin;const n=typeof b==='string'?require('./packages/cli/dist/package.json').name:Object.keys(b)[0];require('fs').writeFileSync('/tmp/env-prefix',n.toUpperCase().replaceAll('-','_'))"

# ---- Claude Code: the official, unmodified `claude` binary, pinned (docs/w0/A0.7) ---------------------------------
# A project with a Claude account runs its sessions on it as that account (server/features/sessions/on-claude-code.ts).
# The npm package @anthropic-ai/claude-code is a wrapper whose postinstall copies this platform package's native
# binary over a stub; the image takes the platform package itself, pinned by version AND the registry's sha512
# integrity (checked before anything is unpacked), and runs no install script. Bumping it: a version at least two
# weeks old, its `npm view @anthropic-ai/claude-code-linux-x64@<v> dist.integrity`, both ARGs, and the test
# tests/node/serve-image-tools.test.ts. Claude Code is Anthropic's software under Anthropic's terms (its LICENSE.md is
# kept beside it); this image only carries it.
FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS claude
ARG CLAUDE_CODE_VERSION=2.1.339
ARG CLAUDE_CODE_INTEGRITY=sha512-V+/kQ/O2EDKDbrEJVRHUyHnKUyLAwlFxWWC4ROH8a8B/vnXaZGp37/+QBB35Kijg/Jg+8J+2K/Rqur+xxFv3Qw==
WORKDIR /tmp/claude
RUN npm pack --silent "@anthropic-ai/claude-code-linux-x64@${CLAUDE_CODE_VERSION}" >/dev/null \
 && tgz="anthropic-ai-claude-code-linux-x64-${CLAUDE_CODE_VERSION}.tgz" \
 && actual=$(node -e 'const c=require("node:crypto"),f=require("node:fs");process.stdout.write("sha512-"+c.createHash("sha512").update(f.readFileSync(process.argv[1])).digest("base64"))' "$tgz") \
 && if [ "$actual" != "$CLAUDE_CODE_INTEGRITY" ]; then echo "claude-code integrity mismatch: $actual" >&2; exit 1; fi \
 && mkdir -p /opt/claude-code \
 && tar -xzf "$tgz" -C /opt/claude-code --strip-components=1 package/claude package/LICENSE.md package/README.md \
 && chmod 0555 /opt/claude-code/claude \
 && /opt/claude-code/claude --version

# ---- Codex: OpenAI's official, unmodified `codex` binary, pinned ---------------------------------------------------
# A chat on the Codex harness runs on it (server/features/engines/codex.ts: its app-server). The npm package
# @openai/codex is a Node wrapper that execs a native binary from its per-platform build, published as the version
# `<v>-linux-x64` of the same package; the image takes that build itself, pinned by version AND the registry's sha512
# integrity (checked before anything is unpacked), runs no install script, and keeps the build's own layout (the
# binary, its resources and the tools it puts on its PATH, beside each other: Codex finds them from where it runs).
# Its voice add-on (GStreamer libraries, LGPL among them) is left out: the app-server never speaks. Bumping it: a
# version at least two weeks old, its `npm view @openai/codex@<v>-linux-x64 dist.integrity`, both ARGs, and
# tests/node/serve-image-tools.test.ts. Codex is OpenAI's software under Apache-2.0 (its package.json, kept beside it).
FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS codex
ARG CODEX_VERSION=0.169.0
ARG CODEX_INTEGRITY=sha512-o05NyAOCDygSPRo1yinzxvkRSdmsZyBD9E7mbpmjRanSfM8lypqWtQgEo4XfNkwhuCR2aFu8mlGOsQGFXVbVww==
WORKDIR /tmp/codex
RUN npm pack --silent "@openai/codex@${CODEX_VERSION}-linux-x64" >/dev/null \
 && tgz="openai-codex-${CODEX_VERSION}-linux-x64.tgz" \
 && actual=$(node -e 'const c=require("node:crypto"),f=require("node:fs");process.stdout.write("sha512-"+c.createHash("sha512").update(f.readFileSync(process.argv[1])).digest("base64"))' "$tgz") \
 && if [ "$actual" != "$CODEX_INTEGRITY" ]; then echo "codex integrity mismatch: $actual" >&2; exit 1; fi \
 && mkdir -p /opt/codex \
 && tar -xzf "$tgz" -C /opt/codex --strip-components=3 --exclude='*/codex-resources/voice' \
      package/vendor/x86_64-unknown-linux-musl \
 && tar -xzf "$tgz" -C /opt/codex --strip-components=1 package/README.md package/package.json \
 && chmod 0555 /opt/codex/bin/codex \
 && /opt/codex/bin/codex --version

# ---- runtime ----------------------------------------------------------------------------------------------------
FROM --platform=linux/amd64 node:${NODE_VERSION}-bookworm-slim AS runtime
# bubblewrap: the agent's command sandbox (server/features/sessions/local-sandbox.ts; the container must allow user
# namespaces: docs/design/deploy/apphost). chromium + fonts: `screenshot_page` sees the page the agent builds, here.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git openssh-client ca-certificates bubblewrap \
      chromium fonts-liberation fonts-dejavu-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/* \
 && git --version && ssh -V && command -v script && bwrap --version && chromium --version
RUN groupadd --gid 10001 app && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin app \
 && mkdir /data && chown 10001:10001 /data
WORKDIR /app
COPY --from=build /src/src-tauri/target/engine/tree/ /app/engine/
COPY --from=build /src/dist/tauri/ /app/web/
COPY --from=build /src/packages/cli/dist/cli.js /app/cli/cli.js
COPY --from=build /tmp/env-prefix /app/env-prefix
COPY docker/serve/entrypoint.sh docker/serve/register.ts docker/serve/healthcheck.ts /app/
RUN chmod 0555 /app/entrypoint.sh
# git as the engine and its agents call it: /usr/bin/git, except that when the projects root is on a network share that
# shows every file as another owner (an NFS export that squashes all access), the repositories under its roots (the
# projects root and the worktrees root) are trusted, and nothing outside them (README, Projects on another disk). On
# local disk it runs git unchanged.
COPY docker/serve/git-shim.sh /usr/local/bin/git
RUN chmod 0555 /usr/local/bin/git && [ "$(command -v git)" = /usr/local/bin/git ] && git --version
# Claude Code (the `claude` stage above), on PATH as `claude` (CLAUDE_CODE_BINARY's default).
COPY --from=claude /opt/claude-code/ /opt/claude-code/
RUN ln -s /opt/claude-code/claude /usr/local/bin/claude && [ "$(command -v claude)" = /usr/local/bin/claude ]
# Codex (the `codex` stage above), on PATH as `codex` (CODEX_BINARY's default).
COPY --from=codex /opt/codex/ /opt/codex/
RUN ln -s /opt/codex/bin/codex /usr/local/bin/codex && [ "$(command -v codex)" = /usr/local/bin/codex ]

USER 10001:10001
# The server's user runs it (the start-up probe logs the version; Settings › Claude Code accounts shows it).
RUN HOME=/tmp DISABLE_AUTOUPDATER=1 claude --version
RUN HOME=/tmp CODEX_HOME=/tmp/codex-probe codex --version
# The build id (`cc-<12 hex of the commit>`), baked by the self-update build (packaging/self-update/bin/build): the
# app reads it to name the version it runs on a self-update card, and `/__lan/build` reports it to the deploy
# runner's version check. A hand build leaves it empty, and such an image cannot update itself (it does not know
# which commit it is). It comes after every layer that installs or copies anything, so a new id alone rebuilds only
# metadata.
ARG CUCK_BUILD_ID=
ENV CUCK_BUILD_ID=${CUCK_BUILD_ID}
ENV NODE_ENV=production \
    # A 3 GB container: V8's old space stays well under it, the rest is the engine's buffers and the OS.
    NODE_OPTIONS="--max-old-space-size=2048" \
    SERVE_DATA_DIR=/data \
    SERVE_BIND=0.0.0.0 \
    LAN_PORT=47800
VOLUME /data
EXPOSE 47800 47801 47802
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "/app/healthcheck.ts"]
ENTRYPOINT ["/app/entrypoint.sh"]
