#!/usr/bin/env bash
# Usage: scripts/release.sh 0.9.0
# One version for the whole repo: server/package.json, web/package.json, flutter/pubspec.yaml, and every
# `ref:` / `#v…` example in the docs.
# The tag must exist before consumers resolve it, so: commit, tag, push.
set -euo pipefail
v="${1:?version, e.g. 0.9.0}"
cd "$(dirname "$0")/.."
sed -i.bak -E "s/^  \"version\": \".*\"/  \"version\": \"$v\"/" server/package.json web/package.json
sed -i.bak -E "s/^version: .*/version: $v/" flutter/pubspec.yaml
sed -i.bak -E "s/ref: v[0-9]+\.[0-9]+\.[0-9]+/ref: v$v/" flutter/README.md flutter/docs/INTEGRATION.md README.md
sed -i.bak -E "s/#v[0-9]+\.[0-9]+\.[0-9]+&path:/#v$v\&path:/" server/README.md server/docs/INTEGRATION.md web/README.md README.md
find . -name '*.bak' -not -path '*/node_modules/*' -delete
echo "Now: git commit -am 'Release $v' && git tag v$v && git push origin main v$v"
