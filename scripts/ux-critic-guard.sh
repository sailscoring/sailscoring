#!/usr/bin/env bash
# PreToolUse guard for the ux-critic subagent (.claude/agents/ux-critic.md).
#
# The critic may read review packets, the UX principles and the glossary, and
# nothing else: no source, no CLAUDE.md and no design docs. It has to judge a
# screen as a scorer meets it, and anything it reads about how the screen was
# meant to work spoils that.
#
# Exit 2 blocks the read; stderr is what the critic is told.
set -uo pipefail

# The checkout this script lives in, so a worktree guards its own files.
root=$(cd "$(dirname "$0")/.." && pwd -P)
file=$(jq -r '.tool_input.file_path // empty')

if [ -z "$file" ]; then
  echo "ux-critic: read refused, no file path given." >&2
  exit 2
fi

# Resolve ../ and symlinks so a path can't climb out of the packet.
case "$file" in
  /*) ;;
  *) file="$root/$file" ;;
esac
real=$(realpath -m -- "$file")

case "$real" in
  "$root"/.ux-review/* | \
  "$root"/docs/design/ux/principles.md | \
  "$root"/docs/requirements/glossary.md)
    exit 0
    ;;
esac

echo "ux-critic: $file is off limits. Read only the packet, docs/design/ux/principles.md and docs/requirements/glossary.md, and judge from the screenshots." >&2
exit 2
