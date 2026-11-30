#!/usr/bin/env bash
# Move the lightcraft/ submodule to the newest upstream revision and sync Cargo.lock.
#
#   scripts/update-lightcraft.sh            follow upstream main (default)
#   scripts/update-lightcraft.sh release    the newest vX.Y.Z release tag
#   scripts/update-lightcraft.sh <ref>      a branch, tag or commit
#
# Writes a short report to target/lightcraft-update.md (what moved, and which upstream files
# that upstream.rs mirrors changed). In GitHub Actions it also sets the step outputs
# `changed`, `from`, `to` and `label`.
set -euo pipefail
cd "$(dirname "$0")/.."

track="${1:-main}"
out="${GITHUB_OUTPUT:-/dev/null}"
old="$(git -C lightcraft rev-parse HEAD)"

case "$track" in
  release)
    label="$(git -C lightcraft ls-remote --tags --refs origin 'v*' | awk -F/ '{print $3}' \
      | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)"
    ref="refs/tags/$label"
    ;;
  main) label=main; ref=refs/heads/main ;;
  *) label="$track"; ref="$track" ;;
esac

git -C lightcraft fetch --quiet --depth 1 origin "$ref"
new="$(git -C lightcraft rev-parse FETCH_HEAD)"

if [[ "$new" == "$old" ]]; then
  echo "lightcraft is already at $label (${new:0:9})"
  echo "changed=false" >> "$out"
  exit 0
fi

git -C lightcraft checkout --quiet --detach "$new"
scripts/sync-lock.sh

version="$(awk -F'"' '/^version = /{print $2; exit}' lightcraft/Cargo.toml)"
mkdir -p target
report=target/lightcraft-update.md
{
  echo "LightCraft $version ($label): \`${old:0:9}\` → \`${new:0:9}\`"
  echo
  echo "https://github.com/storytold/lightcraft/compare/${old}...${new}"
  echo
  watched="$(grep -v '^#' scripts/upstream-watch.txt | grep -v '^$')"
  if git -C lightcraft fetch --quiet --depth 1 origin "$old" 2>/dev/null; then
    # shellcheck disable=SC2086
    touched="$(git -C lightcraft diff --stat "$old" "$new" -- $watched || true)"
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
