#!/bin/sh
# WebKit with roughly x4 less CPU: Playwright has no throttling for WebKit, so cap the whole process tree at 25% of one core (Linux, systemd, no root).
# usage: tests/perf/run-webkit.sh <url> <label>
exec systemd-run --user --scope -q -p CPUQuota=25% -- node "$(dirname "$0")/measure.js" "$1" webkit "$2"
