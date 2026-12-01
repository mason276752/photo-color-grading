# Where this project's LightCraft comes from, for the other scripts (`source scripts/lightcraft.sh`
# from the repository root). LightCraft is a git dependency in Cargo.toml; Cargo.lock records the
# exact commit, and cargo keeps a read-only checkout of the whole upstream repository.

LIGHTCRAFT_URL=https://github.com/storytold/lightcraft

# The `source` of LightCraft's crates in Cargo.lock ("git+https://...?branch=main#<commit>").
lightcraft_source() {
  awk '/^name = "lightcraft-engine"$/ { f = 1 } f && /^$/ { exit } f && /^source = / { gsub(/^source = "|"$/, ""); print; exit }' Cargo.lock
}

# The LightCraft commit in Cargo.lock (empty when a [patch] points at a local checkout).
lightcraft_rev() {
  local src
  src="$(lightcraft_source)"
  [[ "$src" == *#* ]] && echo "${src##*#}"
  return 0
}

# LightCraft's version (its workspace version) in Cargo.lock.
lightcraft_version() {
  awk '/^name = "lightcraft-engine"$/ { getline; gsub(/^version = "|"$/, ""); print; exit }' Cargo.lock
}

# Cargo's checkout of that commit: the root of LightCraft's repository (fetched if need be).
lightcraft_dir() {
  local manifest
  manifest="$(cargo metadata --format-version 1 \
    | grep -o '"manifest_path":"[^"]*/crates/engine/Cargo.toml"' | grep lightcraft | head -1 \
    | sed 's/^"manifest_path":"//; s/"$//')"
  if [[ -z "$manifest" ]]; then
    echo "LightCraft's crates are not in the cargo metadata" >&2
    return 1
  fi
  dirname "$(dirname "$(dirname "$manifest")")"
}
