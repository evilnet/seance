#!/bin/sh
# Run a nefarious2 (ircv3.2-upgrade branch) dev server in Docker for Seance.
#
#   tools/nefarious-dev/run.sh            # foreground, debug level 5
#   tools/nefarious-dev/run.sh -d         # detached (docker logs -f nefarious-dev)
#
#   tools/nefarious-dev/run.sh -n NAME    # detached, container NAME, no port published (tools/server-smoke.sh)
#
# Image: upstream's own build of the branch, pinned. Override with
# NEFARIOUS_IMAGE=<tag>, e.g. one built from a checkout with docker build.
# NEFARIOUS_CONF=<absolute path> replaces local.conf.
# Accounts for SASL PLAIN are in users (acct1/pw1, seance1/seancepass1).
#
# Ports: 6667 plain IRC, 6697 IRC over TLS, 8067 ws://, 8443 wss://
set -e
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
STATE="$ROOT/tmp/nefarious-dev"
mkdir -p "$STATE"

# Self-signed cert with a SAN so browsers can be told to trust wss://localhost:8443
if [ ! -f "$STATE/ircd.pem" ]; then
	# Under a name of its own, then moved: server-smoke.sh starts several at once.
	openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
		-keyout "$STATE/$$.key" -out "$STATE/$$.pem" \
		-subj "/CN=irc.seance.test" \
		-addext "subjectAltName=DNS:localhost,DNS:irc.seance.test,IP:127.0.0.1,IP:::1" \
		>/dev/null 2>&1
	cat "$STATE/$$.key" >>"$STATE/$$.pem"
	rm "$STATE/$$.key"
	chmod 644 "$STATE/$$.pem"
	mv "$STATE/$$.pem" "$STATE/ircd.pem"
fi

NAME=nefarious-dev
ARGS="-p 127.0.0.1:6667:6667 -p 127.0.0.1:6697:6697 -p 127.0.0.1:8067:8067 -p 127.0.0.1:8443:8443 -p 127.0.0.1:8444:8444"
case "${1:-}" in
	-d) ARGS="-d $ARGS" ;;
	-n) NAME="$2" ARGS=-d ;;
esac

docker rm -f "$NAME" >/dev/null 2>&1 || true
# shellcheck disable=SC2086
exec docker run --rm $ARGS --name "$NAME" \
	-e IRCD_GENERAL_NAME=irc.seance.test \
	-e IRCD_GENERAL_DESCRIPTION="Seance dev" \
	-e IRCD_GENERAL_NUMERIC=1 \
	-e IRCD_ADMIN_LOCATION="localhost" \
	-e IRCD_ADMIN_CONTACT="rubin@afternet.org" \
	-v "$ROOT/tools/nefarious-dev/ircd.conf:/home/nefarious/ircd/ircd.conf:ro" \
	-v "${NEFARIOUS_CONF:-$ROOT/tools/nefarious-dev/local.conf}:/home/nefarious/ircd/local.conf:ro" \
	-v "$ROOT/tools/nefarious-dev/users:/home/nefarious/ircd/users:ro" \
	-v "$ROOT/tools/nefarious-dev/ircd.motd:/home/nefarious/ircd/ircd.motd:ro" \
	-v "$STATE/ircd.pem:/home/nefarious/ircd/ssl/ircd.pem:ro" \
	"${NEFARIOUS_IMAGE:-ghcr.io/evilnet/nefarious2:ircv3.2-upgrade-815d619}"
