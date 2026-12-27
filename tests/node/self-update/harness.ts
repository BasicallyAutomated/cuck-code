/**
 * The self-update scripts' test harness (packaging/self-update): a scratch folder per test with a fake `docker`
 * (its images, its compose service and its builder kept as files, every call logged), a pass-through `systemd-run`
 * (logged, so a test sees what ran in the build slice) and a `cp` that can be made to fail, ahead of the real tools
 * on PATH. Git, flock, sha256sum, tar and the shell are the real ones: what the scripts do to files and repositories
 * is real, only Docker and systemd are stood in for.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../../..');
export const PKG = path.join(ROOT, 'packaging/self-update');
export const BIN = path.join(PKG, 'bin');

const realCp = execFileSync('sh', ['-c', 'command -v cp'], { encoding: 'utf8' }).trim();

const FAKE_DOCKER = String.raw`#!/bin/sh
st="$FAKE_STATE"
printf '%s\n' "$*" >>"$st/docker.log"
key() { printf '%s' "$1" | tr '/:' '__'; }
find_image() {
  d="$st/images/$(key "$1")"
  if [ ! -d "$d" ]; then
    for x in "$st"/images/*; do
      [ -f "$x/id" ] || continue
      if [ "$(cat "$x/id")" = "$1" ]; then d="$x"; break; fi
    done
  fi
  [ -d "$d" ] && printf '%s' "$d"
}
new_image() { # ref label buildid [id]
  d="$st/images/$(key "$1")"
  mkdir -p "$d"
  seq=$(( $(cat "$st/seq" 2>/dev/null || echo 0) + 1 ))
  echo "$seq" >"$st/seq"
  echo "$seq" >"$d/seq"
  printf '%s' "\${1%:*}" >"$d/repo"
  printf '%s' "\${1##*:}" >"$d/tag"
  printf '%s' "$2" >"$d/label"
  printf '%s' "$3" >"$d/buildid"
  printf '%s' "\${4:-sha256:$(printf '%s%s' "$1" "$seq" | sha256sum | cut -c1-64)}" >"$d/id"
}
case "$1" in
  __add) new_image "$2" "$3" "$4" ;;
  image)
    case "$2" in
      inspect)
        if [ "$3" = -f ] || [ "$3" = --format ]; then fmt="$4"; ref="$5"; else fmt=""; ref="$3"; fi
        d="$(find_image "$ref")" || true
        [ -n "$d" ] || { echo "Error: No such image: $ref" >&2; exit 1; }
        case "$fmt" in
          *org.cuckcode.commit*) cat "$d/label"; echo ;;
          *.Id*) cat "$d/id"; echo ;;
          *RepoDigests*) echo "node@sha256:0000" ;;
          *) echo '[]' ;;
        esac ;;
      ls)
        for d in "$st"/images/*; do
          [ -f "$d/repo" ] && [ "$(cat "$d/repo")" = "$3" ] || continue
          printf '%s %s %s\n' "$(cat "$d/seq")" "$(cat "$d/tag")" "$(cut -c8-19 "$d/id")"
        done | sort -rn | cut -d' ' -f2- ;;
      rm) d="$(find_image "$3")" && rm -r "$d" ;;
    esac ;;
  tag)
    s="$(find_image "$2")" || { echo "No such image: $2" >&2; exit 1; }
    new_image "$3" "$(cat "$s/label")" "$(cat "$s/buildid")" "$(cat "$s/id")" ;;
  run)
    img=""; prev=""
    for a in "$@"; do if [ "$prev" = node ]; then img="$a"; break; fi; prev="$a"; done
    d="$(find_image "$img")" || exit 125
    cat "$d/buildid" ;;
  buildx)
    case "$2" in
      build)
        [ -z "\${FAKE_BUILD_FAIL:-}" ] || { echo "ERROR: failed to solve" >&2; exit 1; }
        tag=""; bid=""; label=""; prev=""
        for a in "$@"; do
          case "$prev" in
            -t) tag="$a" ;;
            --build-arg) case "$a" in CUCK_BUILD_ID=*) bid="\${a#CUCK_BUILD_ID=}" ;; esac ;;
            --label) case "$a" in org.cuckcode.commit=*) label="\${a#org.cuckcode.commit=}" ;; esac ;;
          esac
          prev="$a"; ctx="$a"
        done
        [ -f "$ctx/docker/serve/Dockerfile" ] || { echo "no Dockerfile in the context" >&2; exit 1; }
        ls -A "$ctx" >"$st/last-context"
        new_image "$tag" "$label" "\${FAKE_BAKED:-$bid}" ;;
      prune) ;;
      inspect) [ -f "$st/builder" ] ;;
      create) touch "$st/builder" ;;
      rm) rm -f "$st/builder" ;;
    esac ;;
  inspect)
    case "$3" in
      *.Image*) cat "$st/container.image" ;;
      *HostConfig.Memory*) cat "$st/builder.caps" ;;
      *HostConfig.CpuShares*) echo "\${FAKE_CPU_SHARES:-128}" ;;
      *State.Running*) echo true ;;
    esac ;;
  compose)
    shift
    [ "$1" = -p ] && shift 2
    while [ "$1" = -f ]; do shift 2; done
    case "$1" in
      ps)
        # --status running: nothing while the service is stopped or down.
        case " $* " in
          *" --status running "*)
            case "$(cat "$st/service" 2>/dev/null)" in stopped | down) ;; *) cat "$st/container" 2>/dev/null || true ;; esac ;;
          *) cat "$st/container" 2>/dev/null || true ;;
        esac ;;
      stop) [ -z "\${FAKE_STOP_FAIL:-}" ] || exit 1; echo stopped >"$st/service" ;;
      start | up) echo running >"$st/service" ;;
      down) echo down >"$st/service" ;;
    esac ;;
  info) echo "\${FAKE_CGROUP_DRIVER:-cgroupfs}" ;;
  load) cat >/dev/null ;;
  pull) for ref in "$@"; do :; done; new_image "$ref" "" "" ;;
esac
`;

const FAKE_SYSTEMD_RUN = String.raw`#!/bin/sh
printf '%s\n' "$*" >>"$FAKE_STATE/systemd-run.log"
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done
shift
exec "$@"
`;

const fakeCp = (real: string): string => `#!/bin/sh
if [ -n "\${FAKE_CP_FAIL:-}" ]; then echo "cp: failing on purpose" >&2; exit 1; fi
exec ${real} "$@"
`;

const FAKE_SYSTEMCTL = String.raw`#!/bin/sh
printf '%s\n' "$*" >>"$FAKE_STATE/systemctl.log"
`;

export interface Sandbox {
  readonly dir: string;
  readonly state: string;
  readonly env: Record<string, string>;
  /** The fake docker's call log, one call per line. */
  dockerLog(): string[];
  systemdRunLog(): string[];
  /** The fake compose service's state: running, stopped, or '' before any call. */
  service(): string;
  /** An image the fake docker holds (as `docker tag` or a build would leave it). */
  addImage(ref: string, label: string, buildId?: string): void;
  run(script: string, args: readonly string[], env?: Record<string, string>): Ran;
  cleanup(): void;
}

export interface Ran {
  readonly status: number | null;
  readonly out: string;
}

const PATH_TAIL = process.env['PATH'] ?? '/usr/bin:/bin';

export function sandbox(): Sandbox {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ccsu-'));
  const fakes = path.join(dir, 'fakes');
  const state = path.join(dir, 'state');
  mkdirSync(fakes);
  mkdirSync(path.join(state, 'images'), { recursive: true });
  const write = (name: string, text: string): void => {
    writeFileSync(path.join(fakes, name), text);
    chmodSync(path.join(fakes, name), 0o755);
  };
  write('docker', FAKE_DOCKER.replaceAll('\\${', '${'));
  write('systemd-run', FAKE_SYSTEMD_RUN);
  write('systemctl', FAKE_SYSTEMCTL);
  write('cp', fakeCp(realCp));
  const env: Record<string, string> = {
    PATH: `${fakes}:${PATH_TAIL}`,
    HOME: dir,
    FAKE_STATE: state,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    LC_ALL: 'C',
  };
  const lines = (file: string): string[] => {
    try {
      return readFileSync(path.join(state, file), 'utf8')
        .split('\n')
        .filter((l) => l !== '');
    } catch {
      return [];
    }
  };
  return {
    dir,
    state,
    env,
    dockerLog: () => lines('docker.log'),
    systemdRunLog: () => lines('systemd-run.log'),
    service: () => {
      try {
        return readFileSync(path.join(state, 'service'), 'utf8').trim();
      } catch {
        return '';
      }
    },
    addImage(ref, label, buildId = '') {
      const result = spawnSync(path.join(fakes, 'docker'), ['__add', ref, label, buildId], { env, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(`addImage: ${result.stderr}`);
    },
    run(script, args, extra = {}) {
      const result = spawnSync(script, [...args], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 60_000 });
      return { status: result.status, out: `${result.stdout}${result.stderr}` };
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A git repository like the canonical one: main with two commits (each with the serve Dockerfile), a side branch. */
export function canonicalRepo(
  dir: string,
  env: Record<string, string>,
): { repo: string; first: string; head: string; side: string } {
  const repo = path.join(dir, 'Canonical Repo');
  mkdirSync(path.join(repo, 'docker/serve'), { recursive: true });
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', repo, '-c', 'user.email=t@localhost', '-c', 'user.name=t', ...args], {
      env,
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'docker/serve/Dockerfile'), 'FROM scratch\n');
  writeFileSync(path.join(repo, 'README.md'), 'one\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
  const first = git('rev-parse', 'HEAD');
  writeFileSync(path.join(repo, 'README.md'), 'two\n');
  git('commit', '-q', '-am', 'two');
  const head = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'side');
  writeFileSync(path.join(repo, 'README.md'), 'side\n');
  git('commit', '-q', '-am', 'side');
  const side = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  return { repo, first, head, side };
}

/** A site file (packaging/self-update/site.env.example's keys) for a sandbox. */
export function siteFile(box: Sandbox, values: Record<string, string>): string {
  const file = path.join(box.dir, 'site.env');
  const defaults: Record<string, string> = {
    CCSU_TARGET_ID: 'cuckcode',
    CCSU_IMAGE: 'cuckcode-serve',
    CCSU_COMPOSE_PROJECT: 'cuckcode',
    CCSU_COMPOSE_DIR: box.dir,
    CCSU_COMPOSE_FILES: 'compose.yml',
    CCSU_STATE_DIR: path.join(box.dir, 'var'),
    CCSU_JOURNAL: path.join(box.dir, 'var/journal.db'),
    CCSU_LOCK: path.join(box.dir, 'var/target.lock'),
    CCSU_BUILD_LOCK: path.join(box.dir, 'var/build.lock'),
    CCSU_DATA_DIR: path.join(box.dir, 'data'),
    CCSU_NODE: process.execPath,
    CCSU_DATA_OWNER: `${String(process.getuid?.() ?? 0)}:${String(process.getgid?.() ?? 0)}`,
    CCSU_STOP_TIMEOUT: '5',
    // The test machine's own free space is not what these tests are about.
    CCSU_SNAPSHOT_RESERVE_KB: '0',
  };
  const all = { ...defaults, ...values };
  writeFileSync(
    file,
    `# test site\n${Object.entries(all)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n')}\n`,
  );
  return file;
}

export const versionOf = (sha: string): string => `cc-${sha.slice(0, 12)}`;
