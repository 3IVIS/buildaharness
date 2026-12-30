#!/bin/sh
# Runs a test command when no other one started through this script is running on this machine (shared by all worktrees), with a
# cap on workers, so that several heavy runs do not overload the machine together.
export VITEST_MAX_THREADS="${VITEST_MAX_THREADS:-8}" VITEST_MAX_FORKS="${VITEST_MAX_FORKS:-8}"
export VITEST_MIN_THREADS="${VITEST_MIN_THREADS:-1}" VITEST_MIN_FORKS="${VITEST_MIN_FORKS:-1}"
command -v flock >/dev/null 2>&1 || exec "$@"
exec flock "${TMPDIR:-/tmp}/buildaharness-tests.lock" "$@"
