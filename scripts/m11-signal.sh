#!/usr/bin/env bash
# Steps on the same runner observe empty marker files. No browser data crosses steps.
set -eu
: "${M11_SIGNALS:?}"
case "$1" in ready|active|stop|closed|passed) ;; *) exit 2 ;; esac
while true; do
  for reason in start-timeout stop-timeout unexpected-mode prepare-failed exercise-failed verification-failed failed; do
    if test -f "$M11_SIGNALS/$reason"; then
      echo "::error::M11 $reason. Если запись включена, нажмите «Остановить» и проверьте журнал."
      exit 1
    fi
  done
  if test -f "$M11_SIGNALS/$1"; then exit 0; fi
  sleep 1
done
