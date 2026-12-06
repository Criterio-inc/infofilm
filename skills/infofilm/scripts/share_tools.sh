#!/usr/bin/env bash
# One video toolchain on the disk instead of one per film.
# A film's video/node_modules is about 700 MB (Remotion, webpack and the Chrome that Remotion
# downloads). The shared copy lives in ~/.infofilm/verktyg/<key>/node_modules, where <key> is a hash
# of the versions in package.json. A film gets an APFS clone of it (cp -c): it still has its own
# node_modules folder that it can write to, but the disk stores the blocks once, and a new film is
# ready in seconds instead of after an npm install. Off APFS, cp makes a plain copy: nothing is
# saved and nothing breaks.
#   share_tools.sh <film-dir>            give the film the shared tools. A film that has its own
#                                        node_modules keeps it until the new one typechecks.
#   share_tools.sh --status <film-dir>   prints shared | own | none | other
#                                        (other: its package.json differs from the template's)
# INFOFILM_SHARED_TOOLS=0 turns it off (new_film.sh then runs npm install as before).
set -euo pipefail
SKILL="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR="${INFOFILM_HOME:-$HOME/.infofilm}"
STATUS=0
if [[ "${1:-}" == "--status" ]]; then STATUS=1; shift; fi
DIR="${1:?usage: share_tools.sh [--status] <film-dir>}"
V="$(cd "$DIR/video" && pwd)"
[[ -f "$V/package.json" ]] || { echo "no video/package.json in $DIR"; exit 1; }

# the key: the packages and their versions, nothing else in package.json
key() {
  python3 - "$1" <<'PY'
import hashlib, json, sys
p = json.load(open(sys.argv[1]))
deps = {k: p.get(k, {}) for k in ("dependencies", "devDependencies")}
print(hashlib.sha1(json.dumps(deps, sort_keys=True).encode()).hexdigest()[:12])
PY
}
KEY=$(key "$V/package.json")
TKEY=$(key "$SKILL/template/video/package.json")
STORE="$HOME_DIR/verktyg/$KEY"
MARK=".infofilm-shared"

state() {
  if [[ ! -d "$V/node_modules" ]]; then echo none
  elif [[ "$(cat "$V/node_modules/$MARK" 2>/dev/null)" == "$KEY" ]]; then echo shared
  elif [[ "$KEY" != "$TKEY" && ! -f "$STORE/node_modules/$MARK" ]]; then echo other
  else echo own
  fi
}
if [[ $STATUS == 1 ]]; then state; exit 0; fi
[[ "${INFOFILM_SHARED_TOOLS:-1}" != 0 ]] || { echo "shared tools are turned off"; exit 1; }
[[ "$(uname)" == Darwin ]] || { echo "tools: sharing needs macOS (APFS clones)"; exit 1; }

case "$(state)" in
  shared) echo "tools: already shared ($KEY)"; exit 0 ;;
  other) echo "tools: this film's package.json differs from the template's, left as it is"; exit 0 ;;
esac

# the store is built once: a clean install of exactly these versions, plus Remotion's Chrome
if [[ ! -f "$STORE/node_modules/$MARK" ]]; then
  echo "tools: installing the shared copy (once, a minute or two)"
  TMP="$STORE.tmp.$$"
  rm -rf "$TMP"
  mkdir -p "$TMP"
  cp "$V/package.json" "$TMP/"
  (cd "$TMP" && (command -v pnpm >/dev/null && pnpm install --silent || npm install --silent) && npx remotion browser ensure >/dev/null)
  echo "$KEY" > "$TMP/node_modules/$MARK"
  if [[ -e "$STORE" ]]; then rm -rf "$TMP"; else mv "$TMP" "$STORE"; fi   # another film got there first
fi

NEW="$V/node_modules.ny.$$"
rm -rf "$NEW"
if ! cp -cR "$STORE/node_modules" "$NEW" 2>/dev/null; then
  rm -rf "$NEW"
  echo "tools: could not clone the shared copy here"
  exit 1
fi

if [[ ! -d "$V/node_modules" ]]; then
  mv "$NEW" "$V/node_modules"
  echo "tools: shared ($KEY)"
  exit 0
fi

# a film with its own tools: the new ones go in, the film is typechecked, and only then the old ones go.
# (a film that did not typecheck before, because its scenes are half written, is not held to it)
BEFORE=1
(cd "$V" && npx tsc --noEmit -p . >/dev/null 2>&1) || BEFORE=0
OLD="$V/node_modules.gammal.$$"
mv "$V/node_modules" "$OLD"
mv "$NEW" "$V/node_modules"
if [[ $BEFORE == 0 ]] || (cd "$V" && npx tsc --noEmit -p . >/dev/null 2>&1); then
  rm -rf "$OLD"
  echo "tools: shared ($KEY), the film's own copy is removed"
else
  rm -rf "$V/node_modules"
  mv "$OLD" "$V/node_modules"
  echo "tools: the film does not typecheck with the shared copy, its own tools are back in place"
  exit 1
fi
