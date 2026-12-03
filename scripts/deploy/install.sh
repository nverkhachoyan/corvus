#!/usr/bin/env bash
# Install (or refresh) the Corvus user units on this host and start them.
#   CORVUS_DATA_DIR  data directory (default: ~/.local/share/corvus)
set -euo pipefail

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
data_dir=${CORVUS_DATA_DIR:-$HOME/.local/share/corvus}
units=$HOME/.config/systemd/user

mkdir -p "$units" "$data_dir"
for unit in corvus.service corvus-deploy.service corvus-deploy.timer; do
  sed -e "s#@REPO@#$repo#g" -e "s#@DATA_DIR@#$data_dir#g" \
    "$repo/scripts/deploy/$unit" >"$units/$unit"
done

systemctl --user daemon-reload
systemctl --user enable --now corvus.service corvus-deploy.timer
loginctl show-user "$USER" -p Linger | grep -q yes ||
  echo "note: run 'sudo loginctl enable-linger $USER' so the units run without a login session"
echo "installed: repo=$repo data=$data_dir"
