/**
 * The server's configuration: environment variables, validated once at start-up by one zod schema. A bad or missing
 * value stops the process with every problem listed (fail fast): the server never runs half-configured.
 *
 * Every variable is documented here (the `describe` text) and listed in server/.env.example; docs/backend/README.md ›
 * Configuration explains the groups. Add a variable: a field below (with a default when it can have one), a line in
 * .env.example, and read it from `config` (never from `process.env` elsewhere).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as z from 'zod';
import { parseQualityArm } from '@cuckcode/agent-runtime/quality';
import { appFolderOf, projectFolderFromName } from '../../src/lib/kebab.ts';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no', 'on', 'off'])
  .transform((value) => ['true', '1', 'yes', 'on'].includes(value));
const seconds = z.coerce.number().int().positive();
/** 99 GiB: the default upload and import cap (2026-12-10). */
const GIB_99 = 99 * 1024 ** 3;
const list = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== ''),
  )
  .pipe(z.array(z.string()));
const version = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

export const CONFIG_SCHEMA = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development').describe('Run mode.'),
  HOST: z
    .string()
    .default('127.0.0.1')
    .describe(
      'Interface to listen on: loopback only (L.15; the LAN page and the worker gateway have their own binds).',
    ),
  PORT: z.coerce.number().int().min(0).max(65_535).default(8787).describe('TCP port (0 = any free port).'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info')
    .describe('Structured (JSON) log level.'),
  LOG_FILE: z
    .string()
    .optional()
    .describe('Append the JSON log to this file instead of stdout (the local engine: <app folder>/logs/engine.log).'),
  TRUST_PROXY: bool
    .default(false)
    .describe('Behind a reverse proxy: take the client IP from X-Forwarded-For (rate limits, sessions).'),
  CORS_ORIGINS: list
    .default([])
    .describe('Browser origins allowed to call the API cross-origin (the web app in dev: http://localhost:5173).'),
  APP_URL: z
    .url()
    .default('http://localhost:5173')
    .describe('Where the web app is served (links in emails, the device sign-in page).'),

  DATABASE_URL: z
    .string()
    .regex(/^sqlite:/, 'sqlite:<file> (or sqlite::memory:)')
    .describe('The SQLite database: `sqlite:<file>` on a local disk (or `sqlite::memory:`).'),
  LOCAL_TOKEN: z
    .string()
    .min(32, 'at least 32 characters')
    .optional()
    .describe(
      'Local mode: the per-launch secret every request must carry (Authorization: Bearer). Required when local mode listens on a port.',
    ),
  LOCAL_VAULT_DIR: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Local mode (L.2): the app folder whose vault holds the app secret every key derives from (default: the database’s folder). Unused when SERVER_SECRET is set.',
    ),
  LOCAL_VAULT_STORE: z
    .enum(['auto', 'file'])
    .default('auto')
    .describe(
      'Local mode (L.2): where a NEW app secret goes. auto: the OS keychain when there is one (a desktop), else the 0600 file; file: always the file (a headless box that has a keychain it should not use).',
    ),
  LOCAL_SANDBOX: z
    .enum(['on', 'off'])
    .default('on')
    .describe(
      "Local mode: the agent's commands run in a sandbox (bubblewrap on Linux: no network, everything read-only but the project folder and a private /tmp). on (default); off: they run directly on this machine, with its settings and network.",
    ),
  CUCK_LOCAL_MODEL_SLOTS: z
    .string()
    .default('')
    .describe(
      'How many sessions may run a turn at once on each model of a server of your own, as "model=places" pairs (comma separated, e.g. "openai/qwen3.8-27b=1"). A turn that finds every place taken waits, so two sessions never evict each other\'s cache on one slot. A model not named is not limited.',
    ),
  CLAUDE_CODE_BINARY: z
    .string()
    .min(1)
    .default('claude')
    .describe(
      'The official, unmodified Claude Code binary the sessions of a project with a Claude account run (a name on PATH or a path). The serve image ships a pinned one; on a person’s own machine it is their own `claude`.',
    ),
  OPENCODE_BINARY: z
    .string()
    .min(1)
    .default('opencode')
    .describe(
      'The OpenCode binary a chat on the OpenCode harness runs (`opencode serve`; a name on PATH or a path). It runs on the person’s API-key or local-model accounts only, never a subscription.',
    ),
  OPENCODE_DATA_DIR: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Where OpenCode keeps its own projects and chats on this machine (its XDG data folder, holding opencode.db), read by Import › Import from other harness. Unset: $XDG_DATA_HOME/opencode, else ~/.local/share/opencode.',
    ),
  CODEX_BINARY: z
    .string()
    .min(1)
    .default('codex')
    .describe(
      'The official, unmodified Codex CLI binary the Codex harness runs (a name on PATH or a path). The serve image ships a pinned one; on a person’s own machine it is their own `codex`.',
    ),
  CODEX_DATA_DIR: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Where Codex keeps its own sessions and config on this machine (its CODEX_HOME, holding sessions/ and config.toml), read by Import › Import from other harness. Unset: $CODEX_HOME, else ~/.codex. Never a Codex account folder of this app.',
    ),
  LAN_PORT: z.coerce
    .number()
    .int()
    .min(0)
    .max(65_535)
    .default(47_800)
    .describe('Local mode (A1.20): the port the optional LAN page listens on (0 = any free port).'),
  LAN_PREVIEW_PORT: z.coerce
    .number()
    .int()
    .min(0)
    .max(65_535)
    .default(47_801)
    .describe('Local mode (L.17): the port of the LAN page’s own preview origin (0 = any free port).'),
  LAN_WEB_ROOT: z.string().min(1).optional().describe('Local mode (A1.20): the web build the LAN page serves.'),
  LAN_STATE_FILE: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Local mode (A1.20): where the LAN page keeps its on/off choice and password hash (default: beside the database).',
    ),
  LAN_BIND: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Local mode (A1.20): the address the LAN page binds to (default: this machine’s private network address).',
    ),
  LAN_TLS_CERT: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Local mode (L.17): a PEM certificate of your own for the LAN page (with LAN_TLS_KEY); default: the app’s own pinned certificate.',
    ),
  LAN_TLS_KEY: z.string().min(1).optional().describe('Local mode (L.17): the PEM private key of LAN_TLS_CERT.'),
  WORKER_GATEWAY_PORT: z.coerce
    .number()
    .int()
    .min(0)
    .max(65_535)
    .default(47_802)
    .describe('Local mode (L.18): the port of the worker gateway, where paired workers dial in over TLS (0 = any).'),
  WORKER_GATEWAY_BIND: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Local mode (L.18): the address the worker gateway binds to (default: LAN_BIND, else the LAN page’s interface).',
    ),
  SWARM_PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65_535)
    .default(47_803)
    .describe('Local mode (L.23): the UDP port the LAN swarm’s beacons use (the same on every instance).'),
  SWARM_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe('Local mode (L.23): what other instances on the network call this one (default: the machine’s name).'),
  SWARM_SANDBOX_CONFIG: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Local mode (L.23): a runner configuration (as `worker run --sandbox-config`) for peers’ sandboxed sessions here.',
    ),
  MIGRATE_ON_START: bool.default(true).describe('Apply pending migrations when the server starts.'),

  SERVER_SECRET: z
    .string()
    .min(32, 'at least 32 characters')
    .optional()
    .describe(
      'The app secret every key derives from (codes, links, sealed values): read from the vault (LOCAL_VAULT_DIR) unless set; a random one per process with no vault (tests).',
    ),
  AUTH_REAUTH_WINDOW: seconds
    .default(600)
    .describe('Sensitive actions pass without asking again this long after a sign-in or re-authentication.'),
  CUCK_BUILD_ID: z
    .preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^cc-[0-9a-f]{12}$/)
        .optional(),
    )
    .describe(
      "This build's id, `cc-<12 hex of its commit>`, for a build with no server/BUILD_ID file (the image's own id, " +
        'which wins; a different value here refuses to start). The deploy desk updates this deployment from it (D.7), and the LAN page answers it at ' +
        "/__lan/build for the deploy runner's version check. Unset or empty: a hand build, which cannot update itself.",
    ),
  APP_NAME: z
    .string()
    .min(1)
    .default('App')
    .describe('The product name (it gives the default APP_FOLDER and PROJECT_FOLDER).'),
  APP_FOLDER: z
    .string()
    .regex(/^\.[\p{L}\p{N}][\p{L}\p{N}._-]*$/u, 'one dot-folder name, such as .acmecode')
    .optional()
    .describe(
      "The folder in each project that holds the agent's own rules (rules/*.md) and written tools (tools/) " +
        "(default: a dot and APP_NAME in lower case without separators, `.acmecode` for 'Acme Code').",
    ),
  PROJECT_FOLDER: z
    .string()
    .regex(/^\.[\p{L}\p{N}][\p{L}\p{N}._-]*$/u, 'one dot-folder name, such as .acme-code')
    .optional()
    .describe(
      "The folder in each project that holds the app's project data: plans, the knowledge /init writes, lane trees " +
        "and the sync bundles of a worker. (default: a dot and APP_NAME in kebab-case, `.acme-code` for 'Acme Code'). " +
        "Workers use their own brand's folder (`projectFolderOf` in brand/derive.ts): set this to the same name. A " +
        "deployment of the default brand sets it to that brand's folder so the projects it already holds keep working.",
    ),

  PROJECT_FOLDER_MOVE: z
    .enum(['apply', 'dry-run', 'rollback', 'off'])
    .default('apply')
    .describe(
      'The one-time move of projects to readable folders (L.14, server/features/project-folders/move.ts), run at ' +
        'each start before the engine listens: apply (move what is still in the old layout), dry-run (write the ' +
        'plan to <PROJECTS_ROOT>/.folder-moves and move nothing), rollback (undo the newest move from its journal, ' +
        'and move nothing while set) or off.',
    ),

  RATE_LIMIT_PER_MINUTE: z.coerce
    .number()
    .int()
    .min(0)
    .default(600)
    .describe(
      'Requests per client IP per minute across the API (0 = off). Through the LAN page each browser counts on its ' +
        'own (server/core/http/client-ip.ts); the hub link has its own bucket, 10× this (app-link).',
    ),

  JOBS_ENABLED: bool.default(true).describe('Run the background job worker in this process.'),
  JOBS_CONCURRENCY: z.coerce.number().int().positive().default(4).describe('Jobs run at once by this process.'),
  JOBS_POLL_MS: z.coerce.number().int().positive().default(1000).describe('How often an idle worker looks for jobs.'),

  PUBLIC_URL: z
    .url()
    .optional()
    .describe('Where clients reach this server (signed download links). Default: http://localhost:PORT.'),
  STORAGE_DRIVER: z
    .enum(['local', 's3'])
    .default('local')
    .describe('Where uploaded files live: `local` (a directory) or `s3` (any S3-compatible API).'),
  STORAGE_LOCAL_DIR: z.string().min(1).default('data/storage').describe('The local driver’s directory.'),
  PROJECTS_ROOT: z
    .string()
    .min(1)
    .default('data/projects')
    .describe(
      'Where coding projects’ folders live (server/<id>, org/<org>/<id>, person/<person>/<id>); nothing outside it is ever read or written (A1.5).',
    ),
  WORKTREES_ROOT: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Where the hub makes its working trees (D2): `<WORKTREES_ROOT>/<projectId>/<branch, / as _>`, each a `git worktree add` ' +
        'of the project’s canonical repository under PROJECTS_ROOT, which keeps the main branch. A local disk, never the ' +
        'share PROJECTS_ROOT may be on. Default: `worktrees` beside the database file (the app folder), or ' +
        '`data/worktrees` with a database in memory.',
    ),
  STORAGE_ORG_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Default limit on an organisation’s project bytes (unset: none). A server admin can set one per organisation.',
    ),
  STORAGE_PERSON_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Default limit on a person’s personal project bytes (unset: none). A server admin can set one per person.',
    ),
  S3_ENDPOINT: z.url().optional().describe('The S3 API endpoint (https://s3.eu-west-1.amazonaws.com, a SeaweedFS…).'),
  S3_REGION: z.string().min(1).default('us-east-1').describe('The bucket’s region (signing).'),
  S3_BUCKET: z.string().min(1).optional().describe('The bucket uploads go to (it must exist).'),
  S3_ACCESS_KEY_ID: z.string().min(1).optional().describe('The S3 access key.'),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional().describe('The S3 secret key.'),
  S3_FORCE_PATH_STYLE: bool
    .default(true)
    .describe('Address the bucket as a path (endpoint/bucket/key): what most S3-compatible stores need.'),
  UPLOAD_CHUNK_BYTES: z.coerce
    .number()
    .int()
    .min(65_536)
    .default(5_242_880)
    .describe('Bytes per upload chunk the server asks for (S3 needs 5 MiB or more).'),
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(0)
    .default(GIB_99)
    .describe(
      'Largest file accepted (0 = no limit). Default 99 GiB (2026-12-10: no small cap on a project upload).',
    ),
  STORAGE_QUOTA_BYTES: z.coerce
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('Bytes each organisation may store, uploads in progress included (0 = no limit, the default).'),
  IMPORT_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(0)
    .default(GIB_99)
    .describe('Most bytes one imported project may hold (0 = no limit). Default 99 GiB.'),
  IMPORT_MAX_FILES: z.coerce
    .number()
    .int()
    .min(0)
    .default(2_000_000)
    .describe('Most files one imported project may hold (0 = no limit).'),
  IMPORT_DEADLINE_SECONDS: seconds
    .default(86_400)
    .describe('How long one import may run before it stops (default a day, for very large projects).'),
  UPLOAD_EXPIRY_SECONDS: seconds
    .default(86_400)
    .describe('An unfinished upload, or a finished one nothing uses, is deleted after this long.'),
  DOWNLOAD_URL_TTL: seconds.default(3600).describe('How long a signed download link works (seconds).'),

  LLM_MODELS: list
    .default([])
    .describe(
      'Optional: models to pin at the top of the picker, `provider/model`, in order. Every model a configured key can use is listed after them (asked of each vendor, LLM_CATALOGUE_REFRESH_HOURS); with no key and no pin, fake/echo (the test model).',
    ),
  LLM_CATALOGUE_REFRESH_HOURS: z.coerce
    .number()
    .min(0)
    .default(6)
    .describe(
      'How often the engine asks each configured vendor which models its key can use (at start, then when older than this). 0: never ask; the shipped catalogue and LLM_MODELS only.',
    ),
  EVALUATIONS_AUTO_RUN: bool
    .default(false)
    .describe(
      'Run the evaluation suite by itself, with real keys, for every model whose place changed when a person saves a chain or the ladder (A4b.10). Off (default): nothing runs until a person presses Evaluate these models; Restore the default never runs it either way.',
    ),
  LLM_DEFAULT_MODEL: z
    .string()
    .min(1)
    .optional()
    .describe('The model used when a request names none (default: the first).'),
  LLM_FALLBACK_MODELS: list
    .default([])
    .describe('Tried in order when the chosen model fails before answering (an outage, a rate limit).'),
  LLM_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(60_000)
    .describe('How long a model may take to start answering before the next one in the chain is tried.'),
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(4096).describe('Longest reply, in tokens.'),
  LLM_SYSTEM_PROMPT: z.string().optional().describe('Instructions every conversation starts with.'),
  ASSISTANT_NAME: z.string().min(1).default('Assistant').describe('The assistant’s name in conversations.'),
  OPENAI_API_KEY: z.string().min(1).optional().describe('OpenAI (provider `openai`).'),
  OPENAI_BASE_URL: z.url().default('https://api.openai.com/v1').describe('OpenAI’s API base.'),
  OPENAI_COMPATIBLE_BASE_URL: z
    .url()
    .optional()
    .describe(
      'Any OpenAI-compatible server (provider `local`: vLLM, LM Studio, llama.cpp), e.g. http://127.0.0.1:1234/v1.',
    ),
  OPENAI_COMPATIBLE_API_KEY: z.string().min(1).optional().describe('Its key, when it wants one.'),
  ANTHROPIC_API_KEY: z.string().min(1).optional().describe('Anthropic (provider `anthropic`).'),
  ANTHROPIC_BASE_URL: z.url().default('https://api.anthropic.com').describe('Anthropic’s API base.'),
  FIREWORKS_API_KEY: z.string().min(1).optional().describe('Fireworks AI (provider `fireworks`, OpenAI-compatible).'),
  FIREWORKS_BASE_URL: z.url().default('https://api.fireworks.ai/inference/v1').describe('Fireworks’ API base.'),
  VOYAGE_API_KEY: z
    .string()
    .min(1)
    .optional()
    .describe('Voyage AI: a knowledge reranker (rerank-2.5) when no Fireworks key is held (A5.40).'),
  COHERE_API_KEY: z
    .string()
    .min(1)
    .optional()
    .describe('Cohere: a knowledge reranker (rerank-v5.0-pro) when neither Fireworks nor Voyage is.'),
  MEMORY_EMBEDDINGS_VECTOR_ID: z
    .string()
    .min(1)
    .optional()
    .describe(
      'The id knowledge vectors are recorded under, when this embedder gives the same vectors as another server for the same model (set only after measuring: e.g. a local Qwen3 Embedding 8B kept under Fireworks’ id, so nothing re-embeds).',
    ),
  KNOWLEDGE_RERANK_PROVIDER: z
    .enum(['fireworks', 'voyage', 'cohere', 'openai-compatible', 'none'])
    .optional()
    .describe(
      'Which reranker orders knowledge search results (default: the Fireworks account the app holds, else FIREWORKS_API_KEY, VOYAGE_API_KEY, COHERE_API_KEY; `none` turns it off).',
    ),
  KNOWLEDGE_RERANK_MODEL: z.string().min(1).optional().describe('The reranker model, when not the provider’s default.'),
  KNOWLEDGE_RERANK_CANDIDATES: z.coerce
    .number()
    .int()
    .min(10)
    .max(150)
    .optional()
    .describe(
      'How many fused candidates a knowledge search sends to the reranker (default 50); fewer for a slow local reranker.',
    ),
  KNOWLEDGE_RERANK_DEADLINE_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(15_000)
    .optional()
    .describe(
      'How long a knowledge search waits for the reranker, in ms (default 2500); past it the fused order stands.',
    ),
  KNOWLEDGE_RERANK_URL: z
    .url()
    .optional()
    .describe('The reranker API base (`…/v1`, `/rerank` appended); required for `openai-compatible` (vLLM, TEI).'),
  KNOWLEDGE_RERANK_KEY: z
    .string()
    .min(1)
    .optional()
    .describe('The reranker key, when not the provider’s own key above.'),
  KNOWLEDGE_RERANK_DAILY_USD: z.coerce
    .number()
    .min(0)
    .default(25)
    .describe(
      'Knowledge reranking spend per organisation per UTC day (a search costs about $0.005–0.01); past it, results keep their search order and the Knowledge panel says so.',
    ),
  KNOWLEDGE_EMBED_DAILY_USD: z.coerce
    .number()
    .min(0)
    .default(25)
    .describe(
      'Knowledge embedding spend per organisation per UTC day (AutoHUB whole is about $4); past it, new vectors wait until midnight UTC and search uses words for them.',
    ),
  KNOWLEDGE_EMBED_APPROVE_OVER_USD: z.coerce
    .number()
    .min(0)
    .default(5)
    .describe('A project’s first full embedding estimated above this waits for a person’s OK (words never wait).'),
  CREDENTIAL_KEY: z
    .string()
    .min(32, 'at least 32 characters')
    .optional()
    .describe(
      'Seals stored credentials (AI accounts, project secrets, the hub link; AES-256-GCM, via HKDF). Default: derived from SERVER_SECRET (local mode: from the app secret).',
    ),
  GOOGLE_API_KEY: z.string().min(1).optional().describe('Google Gemini (provider `google`).'),
  GOOGLE_BASE_URL: z.url().default('https://generativelanguage.googleapis.com').describe('The Gemini API base.'),
  OLLAMA_BASE_URL: z.url().default('http://127.0.0.1:11434').describe('Ollama (provider `ollama`).'),
  LLM_FAKE_DELAY_MS: z.coerce
    .number()
    .int()
    .min(0)
    .default(20)
    .describe('The fake provider’s pause between words (tests, demos).'),
  CHAT_TEMPORARY_TTL: seconds
    .default(86_400)
    .describe('A temporary (incognito) chat is deleted this long after its last message.'),

  REALTIME_REPLAY_SECONDS: seconds
    .default(3600)
    .describe('How long realtime events are kept for a reconnecting client to replay (older: it refetches).'),
  REALTIME_MAX_CONNECTIONS_PER_USER: z.coerce
    .number()
    .int()
    .positive()
    .default(20)
    .describe('Open realtime connections one account may hold (tabs and devices); more are refused.'),
  REALTIME_ACTIONS_PER_SECOND: z.coerce
    .number()
    .int()
    .positive()
    .default(30)
    .describe('Frames per second one realtime connection may send (bursts to twice that); a flood closes it.'),
  REALTIME_MAX_FRAME_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .default(262_144)
    .describe('Largest frame a client may send over the realtime connection.'),
  REALTIME_CONNECTS_PER_MINUTE: z.coerce
    .number()
    .int()
    .min(0)
    .default(60)
    .describe('New realtime connections per client IP per minute (0 = off).'),
  HELP_CONTENT_DIR: z
    .string()
    .min(1)
    .optional()
    .describe('Help articles: a folder of markdown files (default: help/ in the repository).'),
  HELP_CHANGELOG_FILE: z
    .string()
    .min(1)
    .optional()
    .describe('Release notes: a CHANGELOG.md file (default: the repository’s).'),
  AUDIT_EXPORT_MAX_EVENTS: z.coerce
    .number()
    .int()
    .positive()
    .default(50_000)
    .describe('Most audit events one export may hold; a larger one is refused (narrow the filters).'),

  FLAG_RULES: z
    .string()
    .transform((value, ctx) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'not JSON' });
        return z.NEVER;
      }
    })
    .pipe(
      z.record(
        z.string().min(1),
        z.union([
          z.boolean(),
          z.strictObject({
            default: z.boolean().optional(),
            rollout: z.number().int().min(0).max(100).optional(),
            users: z.array(z.string()).optional(),
            orgs: z.array(z.string()).optional(),
          }),
        ]),
      ),
    )
    .default({})
    .describe(
      'Remote feature flags (GET /v1/flags) as JSON: name → true/false, or { default, rollout (0–100 % of users), ' +
        'users, orgs (ids that get it on) }. Flags not listed keep config/flags.ts defaults.',
    ),

  STATUS_STATE: z.enum(['ok', 'degraded', 'maintenance']).default('ok').describe('GET /v1/status `state`.'),
  STATUS_URL: z
    .url({ protocol: /^https$/ })
    .optional()
    .describe('A public status page (https).'),
  MIN_CLIENT_VERSION: version.optional().describe('Oldest app version served on every platform (x.y.z).'),
  LATEST_CLIENT_VERSION: version.optional().describe('Newest released app version (x.y.z).'),

  RUNNER_SECRETS: z
    .string()
    .transform((value, ctx) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'not JSON' });
        return z.NEVER;
      }
    })
    .pipe(z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/), z.string().min(32)))
    .default({})
    .describe(
      'Sandbox runners allowed to dial in (runner/README.md), as JSON: runner id → its shared secret (32+ ' +
        'characters, the same string as the runner’s CC_RUNNER_SECRET_FILE). Empty: no runner can connect.',
    ),
  FLEET_HUB_RUNNER_ID: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
    .optional()
    .describe('The runner on the server’s own host: its sandboxes count against the hub host’s reservation.'),
  CODE_RUNNER_ID: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/)
    .optional()
    .describe(
      'The runner whose sandboxes run coding projects’ terminals, git and tests (server mode; default ' +
        'FLEET_HUB_RUNNER_ID). Unset and no hub runner: those endpoints answer unavailable.',
    ),
  CODE_SANDBOX_PROFILE: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .default('code')
    .describe('The runner profile (its image and caps, runner.json) coding projects’ sandboxes start from.'),
  CODE_PUSH_REMOTES: list
    .default([])
    .describe(
      'Outside git remotes (exact https URLs, comma-separated) a task branch may be pushed to. Empty: no push ' +
        'anywhere; there is never a default remote.',
    ),
  IMPORT_SERVER_ROOTS: list
    .default([])
    .describe(
      'Folders on this server a server admin may import projects from (comma-separated absolute paths; empty: ' +
        'importing from a server path is off). A path is resolved for real (symlinks followed) and must stay inside one.',
    ),
  MERGE_CHECKS_ROOT: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Where the gate keeps its merge-check records (A3.31): scripts/t2.sh’s T3_ROOT, holding ' +
        '<commit>/t2-plan/full/explain.json per gated merge. Unset: the fleet board says merge checks are not recorded.',
    ),
  SHUTDOWN_GRACE_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(10_000)
    .describe('On SIGTERM: how long in-flight requests and jobs may take before the process exits anyway.'),
  CUCK_QUALITY_ARM: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      try {
        parseQualityArm(value);
      } catch (error) {
        ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'not a quality arm' });
      }
    })
    .describe(
      "A benchmark run's quality arm (docs/architecture/quality-program.md): a standard arm's name (baseline, defaults, allOn) or JSON {name, switches, knowledgeMode}; it wins over every project's own quality switches, and no setting is touched. Unset: the projects' switches.",
    ),
  VALIDATE_RESPONSES: bool
    .optional()
    .describe('Check every answer against the contract schema (default: on outside production).'),
  STRICT_DB_HOLDS: bool
    .default(false)
    .describe(
      'A write transaction (or read snapshot) held over 2 s is rolled back and fails instead of only being logged (on in the server tests: core/db/connection-guard.ts).',
    ),
});

type Env = z.infer<typeof CONFIG_SCHEMA>;

export interface ServerConfig extends Omit<
  Env,
  'SERVER_SECRET' | 'VALIDATE_RESPONSES' | 'APP_FOLDER' | 'PROJECT_FOLDER' | 'WORKTREES_ROOT'
> {
  readonly SERVER_SECRET: string;
  /** APP_FOLDER, or the one APP_NAME gives (`appFolderOf`). */
  readonly APP_FOLDER: string;
  /** PROJECT_FOLDER, or the one APP_NAME gives (`projectFolderFromName`): the project data folder. */
  readonly PROJECT_FOLDER: string;
  /** WORKTREES_ROOT, or `worktreesRootOf` the database (`<app folder>/worktrees`). */
  readonly WORKTREES_ROOT: string;
  readonly VALIDATE_RESPONSES: boolean;
  /** True when SERVER_SECRET was generated for this process (sessions' codes do not survive a restart). */
  readonly secretIsEphemeral: boolean;
}

/** Secrets from the docs and examples (server/docker-compose.yml's fallback): refused in production. */
const PLACEHOLDER_SECRET = /change-?me/i;

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`invalid server configuration:\n  ${problems.join('\n  ')}`);
    this.problems = problems;
  }
}

/**
 * The build id baked into the image (D.7): one line `cc-<12 hex>` in `server/BUILD_ID`, written by the image's build
 * (docker/serve/Dockerfile) and never committed. It wins over CUCK_BUILD_ID, which only a build without the file (a
 * test, a hand run) reads: an id passed through compose could hide or fake the image's own, and the deploy runner's
 * version check would then pass on the wrong image or fail on the right one.
 */
export const BUILD_ID_FILE = new URL('../BUILD_ID', import.meta.url);

function bakedBuildId(file: URL | string): string | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
  if (!/^cc-[0-9a-f]{12}$/.test(text)) throw new ConfigError([`server/BUILD_ID: not a build id (cc-<12 hex>)`]);
  return text;
}

/** Reads and validates the configuration from `env` (process.env by default); throws ConfigError listing every problem. */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: { readonly buildIdFile?: URL | string } = {},
): ServerConfig {
  const known = Object.fromEntries(
    Object.keys(CONFIG_SCHEMA.shape)
      .map((key) => [key, env[key]] as const)
      .filter(([, value]) => value !== undefined && value !== ''),
  );
  const parsed = CONFIG_SCHEMA.safeParse(known);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  const values = parsed.data;
  const production = values.NODE_ENV === 'production';
  // The engine reads its app secret from the vault at start (core/secrets/app-secret.ts `withLocalAppSecret`). A
  // documented placeholder (and anything like it) is public: an engine handed one stops here.
  if (production && PLACEHOLDER_SECRET.test(values.SERVER_SECRET ?? '')) {
    throw new ConfigError([
      'SERVER_SECRET: a documented placeholder; set 32+ random characters (`openssl rand -base64 48`)',
    ]);
  }
  if (values.STORAGE_DRIVER === 's3') {
    const missing = (['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const).filter(
      (key) => values[key] === undefined,
    );
    if (missing.length > 0) throw new ConfigError(missing.map((key) => `${key}: required with STORAGE_DRIVER=s3`));
    if (values.UPLOAD_CHUNK_BYTES < 5_242_880) {
      throw new ConfigError(['UPLOAD_CHUNK_BYTES: S3 needs chunks of 5242880 bytes (5 MiB) or more']);
    }
  }
  const baked = bakedBuildId(options.buildIdFile ?? BUILD_ID_FILE);
  if (baked !== null && values.CUCK_BUILD_ID !== undefined && values.CUCK_BUILD_ID !== baked)
    throw new ConfigError([
      `CUCK_BUILD_ID: ${values.CUCK_BUILD_ID} differs from this image's own id (${baked}, server/BUILD_ID); do not set it`,
    ]);
  return {
    ...values,
    CUCK_BUILD_ID: baked ?? values.CUCK_BUILD_ID,
    SERVER_SECRET: values.SERVER_SECRET ?? randomBytes(32).toString('base64url'),
    secretIsEphemeral: values.SERVER_SECRET === undefined,
    APP_FOLDER: values.APP_FOLDER ?? appFolderOf(values.APP_NAME),
    PROJECT_FOLDER: values.PROJECT_FOLDER ?? projectFolderFromName(values.APP_NAME),
    WORKTREES_ROOT: values.WORKTREES_ROOT ?? worktreesRootOf(values.DATABASE_URL),
    VALIDATE_RESPONSES: values.VALIDATE_RESPONSES ?? !production,
  };
}

/**
 * The hub's default working-tree root (D2): `worktrees` beside the database file, which is on a local disk (the app
 * folder), or `data/worktrees` for a database in memory.
 */
export function worktreesRootOf(databaseUrl: string): string {
  const file = databaseUrl.slice('sqlite:'.length);
  if (file === '' || file.startsWith(':memory:')) return path.join('data', 'worktrees');
  return path.join(path.dirname(path.resolve(file)), 'worktrees');
}

/** The database file the configuration names, as the storage port opens it (core/db/port.ts). */
export function databaseTarget(config: Pick<ServerConfig, 'DATABASE_URL'>): { readonly url: string } {
  return { url: config.DATABASE_URL.slice('sqlite:'.length) };
}
