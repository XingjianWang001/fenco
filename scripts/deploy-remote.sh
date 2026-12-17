#!/usr/bin/env bash
# Runs on the server from scripts/deploy.ps1: unpack a pushed commit, build, swap the app, wait for /healthz.
# Touches only the compose project "fenco": never edge, coup, other projects' networks, or ~/.edge.
set -euo pipefail

revision=${1:?A release commit is required}
[[ $revision =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid release commit.' >&2; exit 1; }
public=${2:-}
[[ -z $public || $public == public ]] || { echo 'The second argument is "public" or nothing.' >&2; exit 1; }

root="$HOME/.fenco"
release="$root/releases/$revision"
uploads="$root/uploads/$revision"
mkdir -p "$release" "$root/.private-credits"
git --git-dir="$root/repo.git" archive "$revision" | tar -x -C "$release"
if [[ -f "$uploads/sites.json" ]]; then mv -- "$uploads/sites.json" "$root/.private-credits/sites.json"; fi
ln -sfnT "$root/.private-credits" "$release/.private-credits"

cd "$release"
files=(-f compose.yaml)
if [[ -n $public ]]; then
  # The route lives in edge (sites/fenco.caddy); without its network the app could not be reached, so change nothing.
  if ! sudo docker network inspect edge-fenco >/dev/null 2>&1; then
    echo 'Docker network edge-fenco is missing. Deploy the edge project first; the running app was left untouched.' >&2
    exit 1
  fi
  files+=(-f compose.edge.yaml)
fi
echo "Building $revision before replacing the running app..."
sudo env BUILDKIT_PROGRESS=plain docker compose -p fenco "${files[@]}" build app
# shortcut: rooms live in memory, so a deploy ends any game in progress; add a room check like coup's if players mind.
sudo docker compose -p fenco "${files[@]}" up -d --no-build app

for ((attempt = 1; attempt <= 30; attempt++)); do
  if curl -fsS --max-time 2 http://127.0.0.1:8790/healthz 2>/dev/null | grep -qx ok; then
    printf '%s\n' "$revision" > "$root/current"
    echo "Server health check passed for $revision."
    exit 0
  fi
  sleep 2
done
echo "Health check failed for $revision." >&2
[[ -f $root/current ]] && echo "Last healthy revision: $(cat "$root/current")" >&2
sudo docker compose -p fenco "${files[@]}" logs --tail=100 app >&2
exit 1
