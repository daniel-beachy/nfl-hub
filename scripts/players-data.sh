#!/usr/bin/env bash
# Put the published player data (the `players/` folder of this repo's `derived` branch, which
# the daily workflow rebuilds) into <dir>/players, default derived/players: the same place
# `npm run players` writes. For sessions that cannot download nflverse themselves, such as
# cloud runs (docs/PLAYERS-DATA.md). Needs only read access to this repo's own remote.
#   scripts/players-data.sh              -> derived/players
#   scripts/players-data.sh dist/data    -> dist/data/players (to serve with `npm run preview`)
set -euo pipefail
dest="${1:-derived}"
git fetch --quiet --depth 1 origin derived
mkdir -p "$dest"
rm -rf "$dest/players"
git archive FETCH_HEAD players | tar -x -C "$dest"
echo "Player data from the derived branch ($(git log -1 --format=%cd --date=iso FETCH_HEAD)) in $dest/players: seasons $(ls "$dest/players" | grep -E '^[0-9]{4}$' | tr '\n' ' ')"
