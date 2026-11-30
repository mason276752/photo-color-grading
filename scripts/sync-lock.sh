#!/usr/bin/env bash
# Start our Cargo.lock from LightCraft's, so this site builds with exactly the dependency versions
# upstream tested; cargo then only adds this project's own crates.
set -euo pipefail
cd "$(dirname "$0")/.."
cp lightcraft/Cargo.lock Cargo.lock
cargo metadata --format-version 1 >/dev/null
echo "Cargo.lock synced from lightcraft/Cargo.lock"
