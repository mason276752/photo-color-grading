#!/usr/bin/env bash
# Move LightCraft (a git dependency, see Cargo.toml) to the newest upstream revision: Cargo.lock
# records the new commit, starting from upstream's own lock (scripts/sync-lock.sh).
#
#   scripts/update-lightcraft.sh            follow upstream main (default)
#   scripts/update-lightcraft.sh release    the newest vX.Y.Z release tag
#   scripts/update-lightcraft.sh <ref>      a branch, tag or full commit hash
#
# Writes a short report to target/lightcraft-update.md (what moved, and which upstream files
# that upstream.rs mirrors changed). In GitHub Actions it also sets the step outputs
# `changed`, `from`, `to` and `label`.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lightcraft.sh

track="${1:-main}"
out="${GITHUB_OUTPUT:-/dev/null}"
old="$(lightcraft_rev)"
if [[ -z "$old" ]]; then
  echo "Cargo.lock has no LightCraft commit (a local [patch]?)" >&2
  exit 1
fi

case "$track" in
  release)
    label="$(git ls-remote --tags --refs "$LIGHTCRAFT_URL" 'v*' | awk -F/ '{print $3}' \
      | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)"
    ref="refs/tags/$label"
    ;;
  main) label=main; ref=refs/heads/main ;;
  *) label="$track"; ref="$track" ;;
esac

# A small, blobless copy of the upstream history, only for finding commits and listing changes
# (cargo keeps its own clone for building).
mkdir -p target
up=target/lightcraft-upstream.git
if [[ ! -d "$up" ]]; then
  git init --quiet --bare "$up"
  git -C "$up" remote add origin "$LIGHTCRAFT_URL"
fi
git -C "$up" fetch --quiet --depth 1 --filter=blob:none origin "$ref"
new="$(git -C "$up" rev-parse 'FETCH_HEAD^{commit}')"

if [[ "$new" == "$old" ]]; then
  echo "LightCraft is already at $label (${new:0:9})"
  echo "changed=false" >> "$out"
  exit 0
fi

cargo update --quiet -p lightcraft-engine --precise "$new"
scripts/sync-lock.sh

version="$(lightcraft_version)"
report=target/lightcraft-update.md
{
  echo "LightCraft $version ($label): \`${old:0:9}\` → \`${new:0:9}\`"
  echo
  echo "$LIGHTCRAFT_URL/compare/${old}...${new}"
  echo
  watched="$(grep -v '^#' scripts/upstream-watch.txt | grep -v '^$')"
  if git -C "$up" fetch --quiet --depth 1 --filter=blob:none origin "$old" 2>/dev/null; then
    # shellcheck disable=SC2086
    touched="$(git -C "$up" diff --stat "$old" "$new" -- $watched || true)"
    if [[ -n "$touched" ]]; then
      echo "Upstream files that crates/grade-core/src/upstream.rs mirrors changed; compare the mirrored rules:"
      echo
      echo '```'
      echo "$touched"
      echo '```'
    else
      echo "None of the mirrored upstream files changed."
    fi
  fi
} > "$report"
cat "$report"

{
  echo "changed=true"
  echo "from=$old"
  echo "to=$new"
  echo "label=LightCraft $version ($label @ ${new:0:9})"
} >> "$out"
