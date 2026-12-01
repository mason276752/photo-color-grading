#!/usr/bin/env bash
# Build the static site into dist/: the page (web/) plus the editor compiled to WebAssembly.
#
#   scripts/build-web.sh          release build (the `web` profile: small, fast pixels)
#   scripts/build-web.sh --dev    quicker build for local work
#
# Needs: rustup target wasm32-unknown-unknown, and wasm-bindgen-cli at the exact version of the
# `wasm-bindgen` crate in Cargo.lock (the script prints the install command if it is missing).
# Optional: wasm-opt (binaryen) on PATH shrinks the module further.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

profile=web
if [[ "${1:-}" == "--dev" ]]; then profile=dev; fi

# wasm-bindgen-cli must match the crate exactly.
want="$(awk '/^name = "wasm-bindgen"$/{getline; gsub(/version = |"/, ""); print; exit}' Cargo.lock)"
have="$(wasm-bindgen --version 2>/dev/null | awk '{print $2}' || true)"
if [[ "$have" != "$want" ]]; then
  echo "wasm-bindgen-cli $want is needed (found: ${have:-none}). Install it with:" >&2
  echo "  cargo install wasm-bindgen-cli --version $want --locked" >&2
  exit 1
fi

cargo build -p grade-wasm --target wasm32-unknown-unknown --profile "$profile"

target_dir="$(cargo metadata --format-version 1 --no-deps | sed -n 's/.*"target_directory":"\([^"]*\)".*/\1/p')"
out_profile="$profile"
if [[ "$profile" == "dev" ]]; then out_profile=debug; fi
wasm="$target_dir/wasm32-unknown-unknown/$out_profile/grade_wasm.wasm"

rm -rf dist
mkdir -p dist/pkg
wasm-bindgen "$wasm" --out-dir dist/pkg --target web --no-typescript

if [[ "$profile" == "web" ]] && command -v wasm-opt >/dev/null; then
  wasm-opt -Os --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
    dist/pkg/grade_wasm_bg.wasm -o dist/pkg/grade_wasm_bg.wasm
fi

cp -R web/. dist/

# LightCraft's own interface translations (English is the key), and the list of them, from cargo's
# checkout of the LightCraft commit in Cargo.lock
source scripts/lightcraft.sh
locales="$(lightcraft_dir)/crates/ui-egui/locales"
if ! compgen -G "$locales/*.json" >/dev/null; then
  echo "LightCraft's translations are not at $locales" >&2
  exit 1
fi
mkdir -p dist/locales
codes=()
for f in "$locales"/*.json; do
  name="$(basename "$f" .json)"
  [[ "$name" == *-formats ]] && continue
  cp "$f" "dist/locales/$name.json"
  codes+=("\"$name\"")
done
(IFS=,; echo "[${codes[*]}]") > dist/locales/index.json

# Stamp the versions into the page (shown in its footer) and bust caches of the module and scripts.
lightcraft_rev="$(lightcraft_rev)"
lightcraft_rev="${lightcraft_rev:0:9}"
lightcraft_rev="${lightcraft_rev:-unknown}"
lightcraft_ver="$(lightcraft_version)"
stamp="$(date -u +%Y%m%d%H%M%S)"
cat > dist/build.json <<EOF
{"lightcraftVersion": "$lightcraft_ver", "lightcraftRev": "$lightcraft_rev", "built": "$stamp"}
EOF
sed -i.bak "s/__BUILD__/$stamp/g" dist/index.html && rm dist/index.html.bak
# every module import carries the same version, so a cached old file is never mixed with new ones
for f in dist/*.js dist/panels/*.js; do
  sed -i.bak -E "s#(from '\.{1,2}/[A-Za-z0-9_/.-]+\.js)'#\1?v=$stamp'#g" "$f" && rm "$f.bak"
done

ls -l dist/pkg
echo "dist/ ready (LightCraft $lightcraft_ver @ $lightcraft_rev)"
