#!/bin/sh
# CI's browser checks, runnable locally (make web-smoke): serve the built
# public/ on a port of its own (SMOKE_PORT, default 8790), run
# tools/scenarios/smoke.mjs and the settings budget
# (tools/scenarios/settings-count.mjs, against its pins) in Chromium ($CHROME_BIN, else one found on PATH,
# in /Applications or from Playwright), stop the server.
set -eu
cd "$(dirname "$0")/.."
SMOKE_PORT="${SMOKE_PORT:-8790}"
URL="http://127.0.0.1:$SMOKE_PORT/"
# A listener that accepts but never answers counts as not answering.
answers() { node -e 'fetch(process.argv[1],{signal:AbortSignal.timeout(1000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' "$URL"; }

[ -f public/index.html ] || { echo "smoke: public/ is not built (make web-build)" >&2; exit 1; }

if [ -z "${CHROME_BIN:-}" ]; then
	for bin in chromium google-chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
		if command -v "$bin" >/dev/null 2>&1; then CHROME_BIN="$bin"; break; fi
	done
fi
: "${CHROME_BIN:=$(node -e 'console.log(require("@playwright/test").chromium.executablePath())')}"
export CHROME_BIN

# Something already on the port would be the one tested.
if answers; then echo "smoke: port $SMOKE_PORT is in use; set SMOKE_PORT=" >&2; exit 1; fi
PORT="$SMOKE_PORT" tools/serve.sh >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT INT TERM
i=0
until answers; do
	i=$((i + 1))
	[ "$i" -lt 50 ] && kill -0 "$SERVER" 2>/dev/null || { echo "smoke: the server did not start" >&2; exit 1; }
	sleep 0.2
done

# Scenarios that pass against a production build with no IRC server. They run
# side by side, so each scenario's own servers need ports no other one uses.
export SEANCE_HTTP="$URL" SEANCE_BASE="$URL" SEANCE_PORT="$SMOKE_PORT"
# shellcheck disable=SC2016
xargs -P "${SMOKE_JOBS:-4}" -I{} sh -c '
	set -- {}
	name=$1
	shift
	if out=$(node tools/browser-drive.mjs "tools/scenarios/$name.mjs" --no-ws --quiet "$@" 2>&1); then
		echo "ok $name"
	else
		printf "%s\n" "$out" "FAILED $name"
		exit 1
	fi
' <<'EOF'
autocomplete-pick
backdrop-drag
catchup-gap-order
catchup-hole
channel-browser-avatars
channel-emoji
clock-locale
command-leading-space
conversation-store
dialogs
dormant-networks
favorites
following
forced-colors
help-modal
history-autoload
i18n-frames
i18n-language-switch
image-cache
image-viewer-gestures
install-guide
known-networks
landscape-phone
live-rows
looks
monospace-shortcut
reaction-picker-keyboard --mobile --width=820 --height=1180
scripting-editor
search-layout
server-messages
session-times
settings-count
settings-cross-tab
settings-modal
settings-sync
sidebar-compose-width
sidebar-over-chat
sidebar-resize
smoke
topic-edit
translation-off-locale
upload-switch
EOF
