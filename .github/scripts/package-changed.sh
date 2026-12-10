#!/usr/bin/env bash
# Prints "yes" when the package built from this checkout differs from the newest
# version on npm in anything but its version number, and "no" when it is the same.
# Prints "yes" when the package is not on npm at all. Used by the publish workflow.
set -euo pipefail

name=$(node -p "require('./package.json').name")
work=$(mktemp -d)
latest=$(npm view "$name" version 2>/dev/null || true)
if [ -z "$latest" ]; then echo yes; exit 0; fi

mkdir "$work/new" "$work/old"
npm pack --silent --pack-destination "$work/new" >/dev/null
if ! npm pack --silent --pack-destination "$work/old" "$name@$latest" >/dev/null 2>&1; then echo yes; exit 0; fi
for side in new old; do
  tar -xzf "$work/$side"/*.tgz -C "$work/$side"
  # The version line is the one thing allowed to differ.
  node -e 'const fs=require("fs");const f=process.argv[1];const p=JSON.parse(fs.readFileSync(f,"utf8"));p.version="0.0.0";fs.writeFileSync(f,JSON.stringify(p,null,2))' "$work/$side/package/package.json"
done
if diff -r "$work/new/package" "$work/old/package" >/dev/null; then echo no; else echo yes; fi
