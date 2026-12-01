#!/usr/bin/env bash
# Start our Cargo.lock from LightCraft's, so this site builds with exactly the dependency versions
# upstream tested; cargo then only adds this project's own crates. LightCraft stays at the commit
# Cargo.lock already records (scripts/update-lightcraft.sh moves that first).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lightcraft.sh

src="$(lightcraft_source)"
dir="$(lightcraft_dir)"
if [[ "$src" != git+* ]]; then
  echo "Cargo.lock has no git source for LightCraft (a local [patch]?); nothing to sync" >&2
  exit 1
fi

# Upstream's lock lists its own crates without a source (there they are its workspace); here they
# come from its git repository at that commit, so they get that source and cargo keeps them on it.
awk -v src="$src" '
  /^\[\[package\]\]$/ { pkg = 1; print; next }
  pkg && /^version = / {
    print
    if ((getline line) > 0) {
      if (line !~ /^source = /) print "source = \"" src "\""
      print line
    }
    pkg = 0
    next
  }
  { print }
' "$dir/Cargo.lock" > Cargo.lock.new
mv Cargo.lock.new Cargo.lock
cargo metadata --format-version 1 >/dev/null
echo "Cargo.lock synced from LightCraft's Cargo.lock at ${src##*#}"
