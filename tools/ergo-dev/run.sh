#!/bin/sh
# Run Ergo (https://ergo.chat) in Docker: a small IRCv3 server with chat
# history, for test/irc/random-sessions.live.ts, here and in CI.
#
#   tools/ergo-dev/run.sh       # foreground
#   tools/ergo-dev/run.sh -d    # detached (docker logs -f ergo-dev; docker stop ergo-dev)
#
# Port: 8097 ws:// on 127.0.0.1. It keeps nothing: a restart is an empty server.
set -e
cd "$(dirname "$0")/../.."
IMAGE="${ERGO_IMAGE:-ghcr.io/ergochat/ergo:v2.18.0}"

DETACH=""
[ "$1" = "-d" ] && DETACH="-d"

exec docker run --rm $DETACH --name ergo-dev -p 127.0.0.1:8097:8097 \
	-v "$(pwd)/tools/ergo-dev/ircd.yaml:/ircd/ircd.yaml:ro" "$IMAGE"
