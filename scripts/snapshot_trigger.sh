#!/bin/sh
# The IV snapshot's trigger (ADR 0008, amended 2026-12; docs/deployment.md §8).
#
# A Fly machine scheduled hourly runs this. In three hours of each weeknight
# evening it asks the API to take the day's snapshots; at any other hour it
# exits without a call, so the API and the database stay asleep.
#
# Why not GitHub's cron: from Nov to Dec 2026 GitHub fired it 4 to 24 hours
# late, mostly after Yahoo had cleared its option bids (about midnight New
# York), and 9 of 23 sessions were lost. GitHub's workflow stays as a backup
# and as the alarm (.github/workflows/iv-snapshot.yml).
#
# Hours (UTC): 22 on Monday to Friday, 00 and 02 on Tuesday to Saturday.
# That is 17:00-21:59 in New York in winter and 18:00-22:59 in summer: after
# the close (16:00, or 13:00 on a half day) and before Yahoo clears its bids.
# The run is idempotent: a holiday, or a session already stored, costs one
# database read ("no_new_session").
#
# It always exits 0. A scheduled machine restarts on failure, and a retry
# loop would only hammer a broken API; the failure is in `fly logs`, and
# GitHub's check names any session left without its row.
#
# Environment: API_BASE_URL (env) and BACKEND_SHARED_SECRET (a Fly secret).
# ANY_HOUR=1 calls at any hour (the first check after setup). TRIGGER_CLOCK
# ("HH D": UTC hour, ISO weekday) stands in for the clock in tests.
set -u

clock=${TRIGGER_CLOCK-$(date -u '+%H %u')}
case "$clock" in
  [0-2][0-9]" "[1-7]) ;;
  *)
    # A date without %u, or a bad TRIGGER_CLOCK: say so, call nothing.
    echo "snapshot trigger: can't read the clock (got '$clock'); nothing called"
    exit 0
    ;;
esac
hour=${clock% *}
day=${clock#* }

due=no
case "$hour" in
  22) [ "$day" -le 5 ] && due=yes ;;
  00 | 02) [ "$day" -ge 2 ] && [ "$day" -le 6 ] && due=yes ;;
esac
if [ "$due" != yes ] && [ "${ANY_HOUR:-}" != 1 ]; then
  echo "snapshot trigger: not due at ${hour}:00 UTC on weekday ${day}"
  exit 0
fi

unset_names=
[ -n "${API_BASE_URL:-}" ] || unset_names="API_BASE_URL"
[ -n "${BACKEND_SHARED_SECRET:-}" ] || unset_names="${unset_names:+$unset_names and }BACKEND_SHARED_SECRET"
if [ -n "$unset_names" ]; then
  echo "snapshot trigger: $unset_names not set; nothing called"
  exit 0
fi

base=${API_BASE_URL%/}
echo "snapshot trigger: calling the run at ${hour}:00 UTC"
# The run stops itself at 300 s; one retry if the API was waking up.
# -q first: no .curlrc can add verbose output (which would print the
# header). --proto: the secret goes over HTTPS or not at all.
if ! curl -q -sS --proto '=https' --retry 1 --retry-connrefused --retry-delay 20 --max-time 360 -X POST \
  -H "Authorization: Bearer $BACKEND_SHARED_SECRET" \
  -w '\nsnapshot trigger: HTTP %{http_code}\n' \
  "$base/v1/options/snapshots"; then
  echo "snapshot trigger: the call failed"
fi
exit 0
