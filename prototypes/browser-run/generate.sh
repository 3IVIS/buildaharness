#!/usr/bin/env bash
# Regenerates generated/<id>/ from the two designs with the real generator (build packages/app-generator first).
# Keeps only the app core and the cases: cli.ts, main.ts and index.ts (which re-exports the cli) are not part of a browser bundle.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
tmp="$(mktemp -d)"

gen() {
  node "$root/packages/app-generator/dist/cli.js" "$1" --out "$tmp/$2" >/dev/null
  rm -rf "$here/generated/$2"
  mkdir -p "$here/generated/$2"
  cp -r "$tmp/$2/src" "$tmp/$2/cases" "$here/generated/$2/"
  rm "$here/generated/$2/src/cli.ts" "$here/generated/$2/src/main.ts" "$here/generated/$2/src/index.ts"
}

gen "$root/packages/app-generator/examples/notes/design/note-check.app.json" note-check
gen "$root/packages/doc-triage-reference/design/doc-triage.app.json" doc-triage
rm -rf "$tmp"
echo generated
