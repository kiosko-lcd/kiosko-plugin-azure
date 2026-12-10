#!/usr/bin/env bash
# End to end, with your real Azure, read only: the plugin linked into a
# sandboxed Kiosko (docs/sandbox.md of Kiosko), a virtual 1280×480 screen
# with the «Azure» page (status, apps, alerts) and the alerts' source on.
# It uses the Azure CLI's sign-in of the user running it (az login first),
# through azConfigDir, since the sandbox has a home of its own. It saves
# the screen's frames, the alerts raised, the status source's last data,
# and the CPU and memory Kiosko and the plugin's process used (in $E2E_OUT,
# or the sandbox's out/). They hold your real names: keep them private.
#
#   scripts/e2e-sandbox.sh <kiosko checkout> <port> [minutes, default 8]
#
# E2E_ENVIRONMENTS, optional: the source's `environments` as JSON, e.g.
#   '[{"subscription":"My Prod","label":"PRO"},{"subscription":"My Pre","label":"PRE","stopped":"ok"}]'
# (default: every enabled subscription). Run it under a memory cap:
#   systemd-run --user --scope -q -p MemoryMax=6G -p MemorySwapMax=0 scripts/e2e-sandbox.sh …
set -euo pipefail
[ $# -ge 2 ] || { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
kiosko="$(cd "$1" && pwd)"; port="$2"; minutes="${3:-8}"
plugin="$(cd "$(dirname "$0")/.." && pwd)"
dir="$(mktemp -d "${TMPDIR:-/tmp}/azure-e2e-XXXXXX")"
out="${E2E_OUT:-$dir/out}"; mkdir -p "$out"
cli=(node --conditions=source "$kiosko/packages/server/src/cli.ts")
azdir="${AZURE_CONFIG_DIR:-$HOME/.azure}"
envs="${E2E_ENVIRONMENTS:-[]}"

cat > "$dir/config.json" <<EOF
{
  "version": 1, "locale": "es", "theme": "midnight",
  "sources": {
    "azure/status": { "azConfigDir": "$azdir", "environments": $envs },
    "azure/watch": { "background": true }
  },
  "screens": [{
    "id": "az", "name": "Azure", "enabled": true, "width": 1280, "height": 480, "device": { "driver": "virtual" }, "maxFps": 2,
    "pixelShift": { "enabled": false, "amplitude": 0, "periodMs": 480000 },
    "pages": [{
      "id": "az", "name": "Azure", "enabled": true, "grid": { "cols": 20, "rows": 10, "gap": 8, "padding": 8 },
      "tiles": [
        { "id": "t1", "x": 0, "y": 0, "w": 8, "h": 10, "chrome": "card", "widgets": [{ "id": "status", "type": "azure/status", "options": {} }] },
        { "id": "t2", "x": 8, "y": 0, "w": 12, "h": 6, "chrome": "card", "widgets": [{ "id": "apps", "type": "azure/apps", "options": {} }] },
        { "id": "t3", "x": 8, "y": 6, "w": 12, "h": 4, "chrome": "card", "widgets": [{ "id": "alerts", "type": "azure/alerts", "options": {} }] }
      ]
    }]
  }]
}
EOF

# CPU ticks and resident memory (KB) of a process and its children (an isolated plugin runs in a process of its own).
tree() { local p; echo "$1"; for p in $(pgrep -P "$1" || true); do tree "$p"; done; }
cputicks() { local t=0 p; for p in $(tree "$1"); do t=$((t + $(awk '{ print $14 + $15 }' "/proc/$p/stat" 2>/dev/null || echo 0))); done; echo "$t"; }
rsskb() { local p; for p in $(tree "$1"); do printf '%s %s KB %s\n' "$p" "$(awk '/^VmRSS/ { print $2 }' "/proc/$p/status" 2>/dev/null || echo 0)" "$(tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | cut -c1-90)"; done; }

KIOSKO_SANDBOX="$dir" "${cli[@]}" plugins link "$plugin" >/dev/null
/datos/tmp/kiosko-sandbox.sh "$kiosko" "$port" "$dir" -- --config "$dir/config.json" > "$dir/kiosko.log" 2>&1 &
pid=$!
for _ in $(seq 90); do curl -fsS "http://127.0.0.1:$port/api/version" >/dev/null 2>&1 && break; sleep 1; done
echo "sandbox: $dir (Kiosko pid $pid)"
sleep 30 # the first read: the token, the inventory, health and metrics
t0=$(date +%s.%N); c0=$(cputicks "$pid")
end=$(( $(date +%s) + minutes * 60 )); n=0
while [ "$(date +%s)" -lt "$end" ]; do
  n=$((n + 1))
  curl -fsS "http://127.0.0.1:$port/api/alerts" 2>/dev/null >> "$out/alerts.jsonl" && echo >> "$out/alerts.jsonl" || true
  [ $((n % 6)) -eq 1 ] && { curl -fsS "http://127.0.0.1:$port/api/screens/az/frame.png" -o "$out/az-$n.png" || true; rsskb "$pid" > "$out/rss-$n.txt"; }
  sleep 10
done
t1=$(date +%s.%N); c1=$(cputicks "$pid")
echo "$(echo "($c1 - $c0) / $(getconf CLK_TCK) / ($t1 - $t0) * 100" | bc -l | xargs printf '%.2f')% of one core over $(echo "$t1 - $t0" | bc | xargs printf '%.0f') s" | tee "$out/cpu.txt"
rsskb "$pid" | tee "$out/rss.txt"
curl -fsS "http://127.0.0.1:$port/api/screens/az/frame.png" -o "$out/az-last.png" || true
curl -fsS "http://127.0.0.1:$port/api/state" -o "$out/state.json" || true
grep -i "azure" "$dir/kiosko.log" | tail -40 > "$out/log.txt" || true
kill "$pid"; wait "$pid" 2>/dev/null || true
echo "frames, alerts, CPU and memory in $out; the sandbox folder $dir (rm -rf it when done)"
