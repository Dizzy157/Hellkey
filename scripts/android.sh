#!/usr/bin/env bash
# Makes the dev server reachable as http://localhost:5173 on Android devices (wireless debugging).
# usage: scripts/android.sh [ip:port ...]   - ip:port from "Wireless debugging" on each device
set -e

for target in "$@"; do
  adb connect "$target"
done

serials=$(adb devices | awk 'NR > 1 && $2 == "device" { print $1 }')
if [ -z "$serials" ]; then
  echo "No device connected. Pair once with: adb pair <ip:pairing-port>" >&2
  exit 1
fi

for serial in $serials; do
  adb -s "$serial" reverse tcp:5173 tcp:5173
  echo "$serial -> open http://localhost:5173 in Chrome"
done
