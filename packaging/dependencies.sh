#!/bin/sh
# What a commit depends on, as text: both lockfiles and every manifest, with this project's own
# version taken out. Two commits that print the same thing compile the same dependencies, which
# is what release-cache.yml asks before rebuilding its caches: a release bumps the version in
# all of these files and changes nothing a cache holds.
#
# usage: dependencies.sh <commit>
set -eu
commit="$1"

# A lockfile entry with no `source` is one of this workspace's own crates: its version is ours.
for lock in Cargo.lock desktop/src-tauri/Cargo.lock; do
  git show "$commit:$lock" | awk '
    BEGIN { RS = ""; FS = "\n" }
    {
      ours = ($0 !~ /\nsource = /)
      for (i = 1; i <= NF; i++) if (!(ours && $i ~ /^version = /)) print $i
      print ""
    }'
done

# A manifest's own `version = "…"` line is ours; a dependency is written `name = …` or inline.
git ls-tree -r --name-only "$commit" | grep -E '(^|/)Cargo\.toml$' | while read -r manifest; do
  echo "# $manifest"
  git show "$commit:$manifest" | grep -v '^version = '
done
