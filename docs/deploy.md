# Deploy

Corvus runs on one always-on host (a homelab VM) and is reached over Tailscale.
The host deploys itself from GitHub: a systemd timer pulls `main`, and deploys a
commit only once its CI run has passed. Nothing needs inbound access to the host.

## Layout on the host

| What           | Where                                              |
| -------------- | -------------------------------------------------- |
| Checkout       | `~/projects/corvus` (deploy target, keep clean)    |
| Data directory | `~/.local/share/corvus` (`CORVUS_DATA_DIR`)        |
| Study sources  | e.g. `~/study/system-programming`                  |
| Deploy state   | `<data dir>/deploy/` (`deployed`, `failed`, …)     |
| DB backups     | `<data dir>/backups/deploy-before-*.db` (newest 5) |
| Units          | `~/.config/systemd/user/corvus*.{service,timer}`   |

Tools come from mise (`node` 24, `pnpm`, `uv`). Agent CLIs (`claude`, `codex`)
are installed in `~/.local/bin` and logged in once, as the same user.

## How a deploy works

`corvus-deploy.timer` runs [`scripts/deploy/pull-deploy.sh`](../scripts/deploy/pull-deploy.sh)
every two minutes:

1. `git fetch origin main`; stop if nothing moved.
2. Read the commit's check runs from the GitHub API. Wait while CI is running.
   If a check failed, was cancelled, or timed out, skip the commit for now (noted
   once in `deploy/ci-failed`) but re-check it every run, so re-running CI on the
   same commit deploys it once it passes. Unauthenticated API calls are
   rate-limited; the first run without `GH_TOKEN` logs a one-time hint (see
   [GitHub API token](#github-api-token)).
3. Check the loopback-only `GET /api/activity` endpoint. If a chat turn, podcast
   generation, or PDF extraction is running, record the start of the wait in
   `deploy/waiting`, log what is running, and exit so the next timer run tries
   again. Once the wait reaches `CORVUS_BUSY_WAIT` (default 1800 s / 30 min),
   deploy anyway so a stuck job can't block deploys indefinitely. `FORCE=1`
   skips this wait.
4. Back up `corvus.db` with `VACUUM INTO`, and note the deploy (previous commit,
   schema version, backup) in `deploy/deploying`.
5. Fast-forward, `pnpm install --frozen-lockfile`, `pnpm build`, `uv sync`.
6. Restart `corvus.service`, which applies pending migrations on startup.
7. Poll `GET /api/settings` for 30 s (`CORVUS_HEALTH_WAIT`). If it never answers,
   stop the service, reset to the previous commit and rebuild; if the schema
   version changed, put the backup back with `corvus db restore`, which keeps the
   database the failed version used in `backups/` (`…-before-restore.db`); then
   start the service again. The commit is recorded in `deploy/failed` and not
   retried until `main` moves (or `FORCE=1`). If the restore fails, the service
   stays down (older code refuses a newer schema) and the log names the copy.
8. Remove `deploy/deploying`. A run that finds it (the host rebooted or the run
   was killed mid-deploy) finishes that deploy, or its rollback, with the noted
   commit and backup before looking at `main` again.

## GitHub API token

Each CI check reads check runs from the GitHub API. Anonymous requests are
limited to 60 per hour per IP, which the two-minute timer can exhaust; the
script then logs a rate-limit notice and tries again on the next run. Set a
token to lift the limit (the first token-less run logs a one-time hint):

1. Create a **fine-grained** personal access token scoped to this repository
   only, with read-only access to **Checks** (and **Actions**, for the workflow
   runs).
2. Save it where `corvus-deploy.service` already looks
   (`EnvironmentFile=-%h/.config/corvus/deploy.env`), mode `600` so only your
   user can read it:

   ```sh
   mkdir -p ~/.config/corvus
   chmod 700 ~/.config/corvus
   printf 'GH_TOKEN=%s\n' '<token>' >~/.config/corvus/deploy.env
   chmod 600 ~/.config/corvus/deploy.env
   ```

## Pushing safely

Every push to `main` is a deploy, so:

- Run `pnpm check` before pushing. CI gates the deploy, but a red `main` still
  blocks every later deploy until it is fixed.
- Migrations are forward-only and run unattended on the host. Follow the
  `corvus-sqlite-migration` skill, and test a new migration against a copy of the
  deployed database: `scp akademos:.local/share/corvus/corvus.db /tmp/`.
- A rollback restores the pre-deploy backup only when the schema version
  changed, so prefer additive migrations that older code can still run against.

## Operating

```sh
journalctl --user -u corvus-deploy -n 50     # deploy log
journalctl --user -u corvus -f               # server log
node apps/server/src/cli.ts db backups       # database copies (upgrade, deploy and manual)
node apps/server/src/cli.ts db backup        # a copy now, safe while the service runs
systemctl --user start corvus-deploy         # deploy now instead of waiting
FORCE=1 scripts/deploy/pull-deploy.sh        # redeploy now, ignoring CI, state, and active work
scripts/deploy/install.sh                    # (re)install units after editing them
```

To put a copy back by hand, stop the service (and any running agent turn), then
`node apps/server/src/cli.ts db restore <copy> --yes`; it saves the current database to
`backups/` first and refuses while another process still has it open.

To see which commit is running, open **Settings → About** (the short hash links
to it on GitHub, and a note appears when the web build is from a different
commit than the server), run `node apps/server/src/cli.ts --version` in the
checkout, or `curl -s http://127.0.0.1:4321/api/build`. The server reads its
commit once at startup, so it changes only on a restart.

The UI is published to the tailnet on the host's default HTTPS port with
`tailscale serve --bg --https=443 http://127.0.0.1:4321`, at
`https://<host>.<tailnet>.ts.net`.

## First-time setup

1. Install mise tools and agent CLIs; log in to the CLIs.
2. `git clone https://github.com/nverkhachoyan/corvus ~/projects/corvus`, then
   `pnpm install --frozen-lockfile && pnpm build`.
3. Copy an existing data directory if you have one: snapshot `corvus.db` with
   `VACUUM INTO`, rewrite `sources.root_path` for the new locations, and rsync
   `books/`, `uploads/`, and `ingest/` alongside it.
4. `scripts/deploy/install.sh`, then `tailscale serve` as above.
