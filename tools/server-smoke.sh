#!/bin/sh
# CI's checks that need the real ircd: the browser scenarios, test/irc/<x>.live.ts
# as live-<x> and test/e2e/<x>.spec.ts as e2e-<x>. Runnable on Linux with Docker
# and sudo (make server-smoke): each scenario below gets a nefarious2 of its
# own (tools/nefarious-dev/run.sh -n) and runs inside that container's
# network, so the ports the scenarios name are free for all of them at once.
#
#   tools/server-smoke.sh              # the whole list
#   tools/server-smoke.sh inbox aliases
set -eu
cd "$(dirname "$0")/.."
OUT="${SMOKE_OUT:-$PWD/tmp/server-smoke}"
export OUT
: "${CHROME_BIN:=$(command -v chromium || command -v google-chrome || node -e 'console.log(require("@playwright/test").chromium.executablePath())')}"
export CHROME_BIN

if [ "${1:-}" = --inside ]; then
	shift
	pids=
	serve() {
		python3 -m http.server "$1" -d "$2" >/dev/null 2>&1 &
		pids="$pids $!"
	}
	name=$1
	shift
	# The scripted translation engine is only in a development build.
	case $name in translate-*) root=tmp/public-dev ;; *) root=public ;; esac
	for port in 8000 8001 8002 8004 8005 8006 8021 8031 8041 8045 8047 8100; do serve $port $root; done
	serve 8023 "$OUT/sign-in"
	serve 8024 "$OUT/members-only"
	trap 'kill $pids' EXIT
	node -e 'const dial=()=>require("net").connect(8067,"127.0.0.1").on("connect",()=>process.exit()).on("error",()=>setTimeout(dial,200));dial();setTimeout(()=>process.exit(1),60000)'
	case $name in
	live-*)
		env -u SEANCE_SASL_ACCOUNT -u SEANCE_SASL_PASSWORD \
			NODE_ENV=test SEANCE_IRC_URL=ws://127.0.0.1:8067/ timeout -k 5 "${SMOKE_LIMIT:-400}" \
			pnpm exec mocha --config=test/.mocharc.yml "test/irc/${name#live-}.live.ts"
		exit
		;;
	e2e-*)
		SEANCE_E2E_IRC_URL=wss://127.0.0.1:8443/ SEANCE_E2E_IRC_HOST=127.0.0.1 \
			SEANCE_E2E_SASL_ACCOUNT=acct1 SEANCE_E2E_SASL_PASSWORD=pw1 timeout -k 5 "${SMOKE_LIMIT:-400}" \
			pnpm exec playwright test "${name#e2e-}" --trace off --output "$OUT/$name"
		exit
		;;
	esac
	timeout -k 5 "${SMOKE_LIMIT:-400}" node tools/browser-drive.mjs "tools/scenarios/$name.mjs" --quiet "--out=$OUT/$name" "$@"
	exit
fi

if [ "${1:-}" = --one ]; then
	shift
	box="seance-smoke-$1"
	start=$(date +%s)
	if [ "$1" = e2e-filehost ]; then
		# The address is the spec's own upload host.
		NEFARIOUS_CONF="$OUT/filehost.conf"
		export NEFARIOUS_CONF
		cat tools/nefarious-dev/local.conf - >"$NEFARIOUS_CONF" <<-'EOF'
			Authtoken "FILEHOST" { url = "http://127.0.0.1:8095/filehost"; pass = "unused"; };
		EOF
	fi
	tools/nefarious-dev/run.sh -n "$box" >/dev/null
	docker logs -f "$box" >"$OUT/$1.ircd.log" 2>&1 &
	trap 'docker kill "$box" >/dev/null' EXIT
	if sudo -E nsenter -t "$(docker inspect -f '{{.State.Pid}}' "$box")" -n \
		setpriv --reuid="$(id -u)" --regid="$(id -g)" --init-groups \
		env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy PATH="$PATH" HOME="$HOME" \
		SEANCE_SASL_ACCOUNT=acct1 SEANCE_SASL_PASSWORD=pw1 SEANCE_PUSH_ACCOUNT=acct1 SEANCE_PUSH_PASSWORD=pw1 \
		SEANCE_IRCD_LOG="$OUT/$1.ircd.log" SEANCE_OPER=seanceop SEANCE_OPER_PASSWORD=seance \
		"$0" --inside "$@" >"$OUT/$1.log" 2>&1; then
		echo "ok $1 $(($(date +%s) - start))s"
	else
		cat "$OUT/$1.log"
		echo "FAILED $1 $(($(date +%s) - start))s"
		exit 1
	fi
	exit
fi

[ -f public/index.html ] && [ -f tmp/public-dev/index.html ] || { echo "server-smoke: not built (make web-build-dev web-build)" >&2; exit 1; }
rm -rf "$OUT"
# The deploys that differ from the default: $1 config.json.
deploy() {
	mkdir -p "$OUT/$1"
	cp -rs "$PWD/public/." "$OUT/$1"
	rm "$OUT/$1/config.json"
	echo "$2" >"$OUT/$1/config.json"
}
NET='"host":"127.0.0.1","port":8067,"tls":false,"channels":["#seance"],"nick":"guest????"'
deploy sign-in '{"appName":"TestNet","defaultNetwork":{"name":"TestNet",'"$NET"'},"links":{"register":"https://accounts.example/register"},"features":{"signIn":true,"allowCustomServer":false,"multiNetwork":false,"editNetworks":false}}'
deploy members-only '{"appName":"TestNet","defaultNetwork":{"name":"TestNet",'"$NET"',"lockHost":true},"links":{"register":"https://accounts.example/register"},"features":{"signIn":true,"guestAccess":false,"allowCustomServer":false,"multiNetwork":false,"saveNetworks":true,"editNetworks":false}}'

# The slow ones first, so that none is left running alone.
LIST='translate-reading
e2e-background-resume
oper-tools
away-live
presence-connect-away
ps-ng
dnd-visual
away-two-devices
reconnect-quiet
presence-shared
inbox
reconnect-dead-socket
translate-everywhere
history-search
account-page
activity-pulse
aliases
animated-preview
away-star-render
channel-bans
channel-browser
composer-emoji
connecting-indicator
cross-origin-isolation
disconnected-channel
dnd
edit-arrow-step
edit-older-page
font-size-setting
image-viewer-back --mobile --width=390 --height=844
input-arrow-rows
input-focus
landscape-compose --mobile --width=844 --height=390
last-channel
last-channel-bouncer
left-chat-unread
link-approval
link-approval-autoconnect
link-autoconnect
masked-links
media-preview-reveal
mentions-menus
message-actions-single --mobile --width=390 --height=844
message-actions-toolbar
message-gutter
multiline-paste
multiline-throttle
narrow-desktop
native-shell-chrome
network-change
network-collapse
network-panel
network-settings
notification-click
notification-sound
offline
option-keys
own-messages
pending-messages
pending-no-label
preview-toggle-referrer
ps-scene-settings
push-devices
push-mark-read
push-network-setting
push-page-notification
push-per-network
push-prompt-every-network
push-renew
push-seen-multiline
push-worker-update
query-close-sync
query-log
quick-reactions --mobile --width=390 --height=844
reaction-picker
reaction-picker-profile
reconnect-after-backoff
reconnect-throttle
reload-on-settings
reply-parent
reply-quote
settings-backup
sign-in
sign-in-members-only
themes
toolbar-select-hold --mobile --width=390 --height=844
touch-laptop-toolbar --touch-laptop
translate-capability
translate-consent
translate-discover
translate-down
translate-gpu-fallback
translate-gpu-lost
translate-language-tags
translate-off
translate-panel
translate-preference
translate-settings
translate-settings-plain
translate-sheet
translate-switches
translate-test-switches
ui-cleanup
unignore-menu
unread-badges
who-list
whois-gutter
e2e-attention
e2e-filehost
e2e-history-scrollback
e2e-history-trim
e2e-markdown
e2e-multiline
live-attach-cursor
live-client
live-history
live-markread
live-multiline
live-random-sessions
live-sasl
live-transport
live-webpush'
if [ $# -gt 0 ]; then
	# A scenario outside the list runs too.
	LIST=$(for name; do echo "$LIST" | grep -E "^$name( |\$)" || echo "$name"; done)
fi
# SMOKE_SHARD=2/4: every fourth check from the second, CI's share for one machine.
SHARD="${SMOKE_SHARD:-1/1}"
echo "$LIST" | awk "NR % ${SHARD#*/} == ${SHARD%/*} % ${SHARD#*/}" | xargs -P "${SMOKE_JOBS:-4}" -L1 "$0" --one
