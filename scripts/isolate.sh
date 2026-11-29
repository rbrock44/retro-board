#!/bin/sh
# Keeps Retro Board's containers off this computer and the local network, so a bug in the app (or a bad
# dependency) can't reach anything else running here: Portainer, a NAS, the router, other services. The app keeps
# the internet (GIF search, sign-in providers, S3) and its own database.
#
#   sudo sh scripts/isolate.sh apply     add the rules (safe to run again: it replaces its own rules)
#   sudo sh scripts/isolate.sh remove    take them out
#   sudo sh scripts/isolate.sh status    show them
#
# Linux only (iptables, as Docker itself uses). ./launch.sh isolate runs this for you, asking first. The rules key
# on the network's bridge, which docker-compose.yml names br-retro-board (RB_BRIDGE to change it).
set -eu

BRIDGE=${RB_BRIDGE:-br-retro-board}
IPT=${IPTABLES:-iptables}
TAG=retro-board-isolate
# Private, link-local and carrier-grade NAT (Tailscale) ranges: the local network, in every usual shape
PRIVATE="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10"

remove() {
  for chain in INPUT DOCKER-USER; do
    # each of our rules, written back as a delete (they carry the tag in a comment)
    "$IPT" -S "$chain" 2>/dev/null | grep -- "--comment $TAG" | sed 's/^-A /-D /' | while read -r rule; do
      # shellcheck disable=SC2086 # the rule is iptables' own words, split as iptables wrote them
      "$IPT" $rule
    done
  done
}

apply() {
  "$IPT" -S DOCKER-USER >/dev/null 2>&1 || { echo "Docker's DOCKER-USER chain isn't there: is Docker running?" >&2; exit 1; }
  remove
  # Nothing new from the containers to this computer itself: its own address, the bridge's gateway, any port.
  # (Replies to the published port are established connections, so they still flow.)
  "$IPT" -I INPUT -i "$BRIDGE" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j DROP
  # Nothing new to the local network. -I puts each at the top, so the last one added comes first: the app and its
  # database talk over the same bridge, and Docker sends that through these chains too, so that's let through first.
  for net in $PRIVATE; do
    "$IPT" -I DOCKER-USER -i "$BRIDGE" -d "$net" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j DROP
  done
  "$IPT" -I DOCKER-USER -i "$BRIDGE" -o "$BRIDGE" -m comment --comment "$TAG" -j RETURN
}

status() {
  found=$( { "$IPT" -S INPUT 2>/dev/null; "$IPT" -S DOCKER-USER 2>/dev/null; } | grep -- "--comment $TAG" || true)
  if [ -n "$found" ]; then echo "Retro Board is kept off this computer and the local network:"; echo "$found" | sed 's/^/  /'
  else echo "No isolation rules are in place."; return 1; fi
}

case "${1:-}" in
  apply) apply; echo "Isolated: the app reaches the internet and its database, nothing else here." ;;
  remove) remove; echo "Isolation rules removed." ;;
  status) status ;;
  *) echo "Usage: sh scripts/isolate.sh apply|remove|status" >&2; exit 2 ;;
esac
