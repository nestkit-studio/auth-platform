#!/usr/bin/env bash
# Usage: scripts/release.sh 0.4.0
# Sets the version in all three packages and points the sub-packages at the new tag,
# then prints the git steps. The tag must exist before consumers resolve it.
set -euo pipefail
v="${1:?version, e.g. 0.4.0}"
cd "$(dirname "$0")/.."
sed -i.bak -E "s/^version: .*/version: $v/" pubspec.yaml packages/auth_kit_dio/pubspec.yaml packages/auth_kit_platform/pubspec.yaml
sed -i.bak -E "s/ref: v[0-9]+\.[0-9]+\.[0-9]+/ref: v$v/" packages/auth_kit_dio/pubspec.yaml packages/auth_kit_platform/pubspec.yaml README.md
find . -name '*.bak' -delete
echo "Now: git commit -am 'Release $v' && git tag v$v && git push origin main v$v"
