#!/usr/bin/env bash
# Pull-based deploy for a single Corvus host (run by corvus-deploy.timer).
#
# Each run: fetch origin/main; if it moved and its CI checks passed, back up the database,
# fast-forward, install, build, restart corvus.service, and health-check it. A failed health
# check rolls back to the previous commit (restoring the database if a migration ran) and the
# bad commit is remembered so it is not retried until main moves again. A commit whose CI
# failed or was cancelled is re-checked each run, so a re-run that passes still deploys it.
# A deploy or rollback cut short (reboot, kill) is finished by the next run.
#
# Environment (all optional):
#   CORVUS_REPO      checkout to deploy           (default: the repo this script lives in)
#   CORVUS_DATA_DIR  data directory               (default: ~/.local/share/corvus)
#   CORVUS_PORT      port corvus.service binds    (default: 4321)
#   CORVUS_BRANCH    branch to follow             (default: main)
#   CORVUS_HEALTH_WAIT  seconds to wait for the restarted service to answer (default: 30)
#   CORVUS_BUSY_WAIT seconds to wait for active work before deploying anyway (default: 1800)
#   GH_TOKEN         GitHub token, only to lift the anonymous API rate limit
#   FORCE=1          deploy even if origin/main is already deployed, CI hasn't passed, or Corvus is busy
set -euo pipefail

script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=${CORVUS_REPO:-$(cd "$script_dir/../.." && pwd)}
data_dir=${CORVUS_DATA_DIR:-$HOME/.local/share/corvus}
port=${CORVUS_PORT:-4321}
branch=${CORVUS_BRANCH:-main}
health_wait=${CORVUS_HEALTH_WAIT:-30}
busy_wait=${CORVUS_BUSY_WAIT:-1800}
service=corvus.service
state_dir=$data_dir/deploy
backups_dir=$data_dir/backups
# Written before the fast-forward and removed once the deploy or its rollback has run, so a run
# that finds it knows the last one was cut short.
deploying_file=$state_dir/deploying
waiting_file=$state_dir/waiting
keep_backups=5

log() { printf '%s\n' "$*"; }
die() { log "error: $*"; exit 1; }

# Tools come from mise (node, pnpm, uv); agent CLIs live in ~/.local/bin.
export PATH=$HOME/.local/bin:$PATH MISE_EXEC_AUTO_INSTALL=false
if command -v mise >/dev/null; then eval "$(mise env -C "$repo" -s bash)"; fi
for tool in git node pnpm curl; do command -v "$tool" >/dev/null || die "$tool not found"; done

mkdir -p "$state_dir" "$backups_dir"
exec 9>"$state_dir/lock"
flock -n 9 || { log "another deploy is running"; exit 0; }

cd "$repo"
git fetch --quiet origin "$branch"
current=$(git rev-parse HEAD)
target=$(git rev-parse "origin/$branch")

resuming=
version_before=
backup=
if [[ -f $deploying_file ]]; then
  while IFS='=' read -r key value; do
    case $key in
      previous) current=$value ;;
      target) target=$value ;;
      version_before) version_before=$value ;;
      backup) backup=$value ;;
    esac
  done <"$deploying_file"
  [[ $current =~ ^[0-9a-f]{40}$ && $target =~ ^[0-9a-f]{40}$ && $version_before =~ ^[0-9]+$ ]] ||
    die "can't read $deploying_file; check the checkout and the service, then remove it"
  resuming=1
fi
short=${target:0:7}

if [[ -z $resuming ]]; then
  if [[ $current == "$target" && ${FORCE:-} != 1 ]]; then
    rm -f "$waiting_file"
    exit 0
  fi
  if [[ -f $state_dir/failed && $(<"$state_dir/failed") == "$target" && ${FORCE:-} != 1 ]]; then
    exit 0 # this commit failed to deploy; wait for main to move
  fi
fi
[[ -z $(git status --porcelain --untracked-files=no) ]] || die "checkout has local changes"
git merge-base --is-ancestor "$current" "$target" || die "$short is not a fast-forward of ${current:0:7}"

# --- CI gate --------------------------------------------------------------------------------
gh_repo=$(git remote get-url origin | sed -E 's#^(https://github.com/|git@github.com:)##; s#\.git$##')

ci_status() {
  local auth=() body headers code rate=
  [[ -n ${GH_TOKEN:-} ]] && auth=(-H "Authorization: Bearer $GH_TOKEN")
  body=$(mktemp "${TMPDIR:-/tmp}/corvus-ci-body.XXXXXX")
  headers=$(mktemp "${TMPDIR:-/tmp}/corvus-ci-headers.XXXXXX")
  # shellcheck disable=SC2064 # expand the temp paths now so cleanup removes these exact files
  trap "rm -f '$body' '$headers'" RETURN
  # No -f: on an HTTP error curl still exits 0 and reports the status via -w, so the body is
  # never piped into the JSON parser.
  if ! code=$(curl -s --max-time 20 "${auth[@]}" -H 'Accept: application/vnd.github+json' \
    -D "$headers" -o "$body" -w '%{http_code}' \
    "https://api.github.com/repos/$gh_repo/commits/$1/check-runs?per_page=100"); then
    log "could not read CI status for ${1:0:7}: GitHub API request failed (curl transport error); retrying later" >&2
    return 1
  fi
  if [[ $code != 2* ]]; then
    if [[ $code == 429 ]] ||
      { [[ $code == 403 ]] && { grep -qi '^x-ratelimit-remaining:[[:space:]]*0' "$headers" || grep -qi 'rate limit' "$body"; }; }; then
      rate=' (rate limit exceeded)'
    fi
    log "could not read CI status for ${1:0:7}: GitHub API returned HTTP $code$rate; retrying later" >&2
    return 1
  fi
  node -e '
      let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
        // The API lists only the latest attempt of each check, so a re-run replaces the old result.
        const runs = JSON.parse(s).check_runs ?? []
        // CI is the required workflow (its job is "check"); others (pdf-extract) are path-filtered.
        if (!runs.some((r) => r.name === "check")) return console.log("pending")
        if (runs.some((r) => r.status !== "completed")) return console.log("pending")
        const ok = ["success", "skipped", "neutral"]
        const bad = runs.filter((r) => !ok.includes(r.conclusion))
        if (bad.length === 0) return console.log("success")
        // A cancelled or timed-out run (e.g. a slow runner) says nothing about the code.
        const aborted = ["cancelled", "timed_out"]
        console.log(bad.every((r) => aborted.includes(r.conclusion)) ? "cancelled" : "failure")
      })' <"$body"
}

# A red or cancelled commit is re-checked every run (a re-run may pass), but logged only once.
ci_failed_file=$state_dir/ci-failed
ci_token_hint_file=$state_dir/ci-token-hint
if [[ -z $resuming && ${FORCE:-} != 1 ]]; then
  if [[ -z ${GH_TOKEN:-} && ! -f $ci_token_hint_file ]]; then
    log "GitHub API is rate-limited without a token; set GH_TOKEN in ~/.config/corvus/deploy.env (chmod 600) to lift the limit"
    : >"$ci_token_hint_file"
  fi
  status=$(ci_status "$target") || exit 0
  case $status in
    pending) log "CI still running on $short; waiting"; exit 0 ;;
    failure | cancelled)
      if [[ ! -f $ci_failed_file || $(<"$ci_failed_file") != "$target $status" ]]; then
        if [[ $status == failure ]]; then
          log "CI failed on $short; not deploying unless a re-run passes"
        else
          log "CI was cancelled or timed out on $short; waiting for a re-run"
        fi
        echo "$target $status" >"$ci_failed_file"
      fi
      exit 0
      ;;
  esac
fi
rm -f "$ci_failed_file"

# --- Busy gate ------------------------------------------------------------------------------
# Returns a summary of running work (empty when idle or when the endpoint is unavailable).
busy_reason() {
  local body
  body=$(curl -fsS --max-time 5 "http://127.0.0.1:$port/api/activity" 2>/dev/null) || return 0
  printf '%s' "$body" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const a = JSON.parse(s)
        if (!a || !a.busy) return
        const parts = []
        if (typeof a.turns === "number" && a.turns > 0) {
          parts.push(a.turns + " chat " + (a.turns === 1 ? "turn" : "turns"))
        }
        if (a.podcast) parts.push("podcast generation")
        if (a.ingest) parts.push("PDF extraction")
        console.log(parts.length > 0 ? parts.join(", ") : "active work")
      } catch {}
    })'
}

if [[ -z $resuming && ${FORCE:-} != 1 ]]; then
  [[ $busy_wait =~ ^[0-9]+$ ]] || die "CORVUS_BUSY_WAIT must be a non-negative integer"
  reason=$(busy_reason)
  if [[ -n $reason ]]; then
    now=$(date +%s)
    since=$now
    if [[ -f $waiting_file && $(<"$waiting_file") =~ ^[0-9]+$ ]]; then
      since=$(<"$waiting_file")
    else
      echo "$now" >"$waiting_file"
    fi
    waited=$((now - since))
    if ((waited < busy_wait)); then
      log "waiting to deploy $short: $reason running (waited ${waited}s / ${busy_wait}s)"
      exit 0
    fi
    log "wait limit (${busy_wait}s) reached for $short with $reason running; deploying anyway"
  fi
fi
rm -f "$waiting_file"

# --- Deploy ---------------------------------------------------------------------------------
db=$data_dir/corvus.db

user_version() {
  [[ -f $db ]] || { echo 0; return; }
  node -e '
    const { DatabaseSync } = require("node:sqlite")
    const db = new DatabaseSync(process.argv[1], { readOnly: true })
    console.log(db.prepare("PRAGMA user_version").get().user_version)' "$db"
}

backup_db() {
  [[ -f $db ]] || return 0
  local out
  out=$backups_dir/deploy-before-$short-$(date +%Y%m%d-%H%M%S).db
  node -e '
    const { DatabaseSync } = require("node:sqlite")
    const db = new DatabaseSync(process.argv[1], { readOnly: true })
    db.prepare("VACUUM INTO ?").run(process.argv[2])' "$db" "$out"
  # Keep only the newest deploy backups (manual backups are left alone).
  # shellcheck disable=SC2012 # our own file names, no odd characters
  ls -1t "$backups_dir"/deploy-before-*.db 2>/dev/null | tail -n +$((keep_backups + 1)) | xargs -r rm --
  echo "$out"
}

# Chained with && because set -e does not apply inside a function called from an `if`.
build() {
  pnpm install --frozen-lockfile --prefer-offline &&
    pnpm build &&
    if command -v uv >/dev/null; then (cd tools/pdf-extract && uv sync --frozen --quiet); fi
}

healthy() {
  for _ in $(seq 1 "$health_wait"); do
    curl -fsS --max-time 2 "http://127.0.0.1:$port/api/settings" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

# Puts the pre-deploy copy back with the rolled-back checkout's own CLI, which checks the copy
# and keeps the database it replaces in backups/. Older code refuses a newer schema, so if this
# fails the service stays down instead of running on the wrong data.
restore_db() {
  log "schema changed during the failed deploy; restoring $backup"
  CORVUS_DATA_DIR=$data_dir node apps/server/src/cli.ts db restore "$backup" --yes && return 0
  log "could not restore $backup; the database was left as the failed deploy left it"
  return 1
}

roll_back() {
  log "deploy of $short failed; rolling back to ${current:0:7}"
  echo "$target" >"$state_dir/failed"
  systemctl --user stop "$service" || true
  git reset --hard --quiet "$current"
  local ok=1
  if ! build; then
    ok=
  elif [[ -n $backup && $(user_version) != "$version_before" ]] && ! restore_db; then
    ok=
  fi
  [[ -n $ok ]] && systemctl --user start "$service" && healthy || ok=
  rm -f "$deploying_file"
  [[ -n $ok ]] || die "rollback to ${current:0:7} is unhealthy too"
  die "rolled back to ${current:0:7}; see journalctl --user -u $service"
}

if [[ -n $resuming ]]; then
  if [[ -f $state_dir/failed && $(<"$state_dir/failed") == "$target" ]]; then
    log "finishing the rollback of $short that was cut short"
    roll_back
  fi
  log "finishing the deploy of $short that was cut short"
else
  log "deploying $short: $(git log -1 --format=%s "$target")"
  version_before=$(user_version)
  backup=$(backup_db)
  [[ -n $backup ]] && log "backed up database to $backup"
  printf 'previous=%s\ntarget=%s\nversion_before=%s\nbackup=%s\n' \
    "$current" "$target" "$version_before" "$backup" >"$deploying_file.tmp"
  mv -f "$deploying_file.tmp" "$deploying_file"
fi

if git merge --ff-only --quiet "$target" && build && systemctl --user restart "$service" && healthy; then
  rm -f "$state_dir/failed"
  echo "$target" >"$state_dir/deployed"
  rm -f "$deploying_file"
  log "deployed $short (schema v$version_before -> v$(user_version))"
  exit 0
fi
roll_back
