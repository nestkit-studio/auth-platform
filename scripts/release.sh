#!/usr/bin/env bash
# Usage: scripts/release.sh 0.12.0
# One version for the whole library: package.json (npm), pubspec.yaml (Flutter) and every
# `ref:` / `#v…` install example in the docs. The tag must exist before consumers resolve it,
# so: commit, tag, push.
set -euo pipefail
v="${1:?version, e.g. 0.12.0}"
cd "$(dirname "$0")/.."
sed -i.bak -E "s/^  \"version\": \".*\"/  \"version\": \"$v\"/" package.json
sed -i.bak -E "s/^version: .*/version: $v/" pubspec.yaml
sed -i.bak -E "s/ref: v[0-9]+\.[0-9]+\.[0-9]+/ref: v$v/" README.md docs/flutter/README.md docs/flutter/INTEGRATION.md
sed -i.bak -E "s/#v[0-9]+\.[0-9]+\.[0-9]+/#v$v/" README.md docs/server/README.md docs/server/INTEGRATION.md docs/web/README.md
find . -name '*.bak' -not -path '*/node_modules/*' -delete
echo "Now: git commit -am 'Release $v' && git tag v$v && git push origin main v$v"
