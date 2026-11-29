#!/bin/sh
# Tests launch.sh against a fake docker in a throwaway copy, checking what it writes to .env.
# Plain POSIX sh on purpose: CI runs it with dash (Debian/Ubuntu's sh) and BusyBox (Alpine).
#   sh scripts/test-launch.sh
set -u
SRC=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
fail=0
check() { if grep -qE "^$1=$2\$" .env; then echo "  ok   $1=$2"; else echo "  FAIL $1 (got: $(grep -E "^$1=" .env | tail -1))"; fail=1; fi; }

mkdir -p "$WORK/bin"
cat > "$WORK/bin/docker" <<'EOF'
#!/bin/sh
case "$*" in
  info*) exit 0 ;;
  "compose version --short") echo 2.29.1 ;;
  "compose version") echo "Docker Compose version v2.29.1" ;;
  compose\ ps*) exit 0 ;;
  *) exit 0 ;;
esac
EOF
chmod +x "$WORK/bin/docker"
export PATH="$WORK/bin:$PATH"

fresh() { rm -rf "$WORK/w"; mkdir -p "$WORK/w"; cp "$SRC/launch.sh" "$SRC/.env.example" "$WORK/w/"; cd "$WORK/w"; }

echo "== $( (grep ^PRETTY_NAME /etc/os-release 2>/dev/null || uname -s) | cut -d= -f2) ($(readlink -f /bin/sh 2>/dev/null || echo sh))"

echo "-- options, no questions"
fresh
sh launch.sh --data folder --access local --port 9000 --auth none --site-name "Hawkeye Retros" --theme forest --accent '#ffcd00' --columns 4ls --disable 'videos, gifs' </dev/null >out.txt 2>&1 || { echo "  FAIL exit $?"; cat out.txt; fail=1; }
check DATA_STORAGE folder
check DB_MOUNT './data/postgres:/var/lib/postgresql/data'
check UPLOADS_MOUNT './data/uploads:/data/uploads'
check PUBLIC_URL 'http://localhost:9000'
check AUTH_MODE none
check SITE_NAME 'Hawkeye Retros'
check DEFAULT_THEME forest
check DEFAULT_ACCENT '#ffcd00'
check DEFAULT_TEMPLATE 4ls
check DISABLED_FEATURES 'videos,gifs'
[ -d data/postgres ] && [ -d data/uploads ] && echo "  ok   ./data folders made" || { echo "  FAIL ./data folders"; fail=1; }
grep -q "Your data stays on this computer, in $WORK/w/data" out.txt && echo "  ok   says where data lives" || { echo "  FAIL data message"; fail=1; }
if [ "$(id -u)" != 0 ]; then check APP_UID "$(id -u)"; fi
check PUBLISH_ON '127.0.0.1:'

echo "-- who can reach the port"
sh launch.sh --url https://retro.example.com -y </dev/null >out.txt 2>&1
check PUBLISH_ON ''
sh launch.sh --bind local -y </dev/null >out.txt 2>&1
check BIND local
check PUBLISH_ON '127.0.0.1:'

echo "-- switching to volumes"
sh launch.sh --data volumes -y </dev/null >out.txt 2>&1
check DB_MOUNT 'db:/var/lib/postgresql/data'
check UPLOADS_MOUNT 'uploads:/data'

echo "-- questions (answers piped in)"
fresh
sed 's/^\[ -t 0 \] || ask=0/:/' launch.sh > l2.sh
printf 'nope\nvolumes\nnetwork\n8181\naccounts\ninvite\nboss@x.com\nn\ny\nCorn Retros\ngreen\nsunset\n#zz\n#3b82f6\nsailboat\nwarp\nreplies, presence\n\n' | sh l2.sh >out.txt 2>&1 || { echo "  FAIL exit"; tail -5 out.txt; fail=1; }
check DATA_STORAGE volumes
check ACCESS network
check PORT 8181
check AUTH_MODE accounts
check LOCAL_SIGNUP invite
check ADMIN_EMAILS 'boss@x.com'
check SITE_NAME 'Corn Retros'
check DEFAULT_THEME sunset
check DEFAULT_ACCENT '#3b82f6'
check DEFAULT_TEMPLATE sailboat
check DISABLED_FEATURES 'replies,presence'
grep -q "type one of: folder, volumes" out.txt && echo "  ok   re-asks on a bad answer" || { echo "  FAIL re-ask"; fail=1; }
grep -E '^PUBLIC_URL=http://[0-9.]+:8181$' .env >/dev/null && echo "  ok   network address $(grep ^PUBLIC_URL .env)" || echo "  note no network IP in this container ($(grep ^PUBLIC_URL .env))"

echo "-- bad options"
fresh
for a in "--disable telepathy" "--data cloud" "--theme neon" "--accent red" "--votes 5" "--port x" "--bind lan" "--encrypt" "--bogus 1"; do
  if sh launch.sh $a </dev/null >/dev/null 2>&1; then echo "  FAIL accepted $a"; fail=1; else echo "  ok   rejects $a"; fi
done
sh launch.sh --help | grep -q "Your data" && echo "  ok   --help" || { echo "  FAIL --help"; fail=1; }
sh launch.sh --help | grep -q "admin-code" && echo "  ok   --help lists admin-code" || { echo "  FAIL --help admin-code"; fail=1; }
if sh launch.sh admin-code </dev/null >out.txt 2>&1; then echo "  FAIL admin-code ran before setup"; fail=1
elif grep -q "Run ./launch.sh once first" out.txt; then echo "  ok   admin-code needs setup first"
else echo "  FAIL admin-code message"; fail=1; fi

echo "-- isolate (firewall rules, with a fake iptables)"
fresh
cp "$SRC/scripts/isolate.sh" .
mkdir -p ipt
cat > "$WORK/bin/iptables" <<'FAKE'
#!/bin/sh
# a pretend iptables: one file per chain, a rule per line, newest -I on top
d=$IPT_STATE; op=$1; chain=$2; shift 2; rule="$*"
case "$op" in
  -S) [ -f "$d/$chain" ] || exit 1; sed "s/^/-A $chain /" "$d/$chain" ;;
  -I) [ -f "$d/$chain" ] || exit 1; { echo "$rule"; cat "$d/$chain"; } > "$d/t"; mv "$d/t" "$d/$chain" ;;
  -D) awk -v r="$rule" 'done || $0 != r { print; next } { done = 1 }' "$d/$chain" > "$d/t"; mv "$d/t" "$d/$chain" ;;
esac
FAKE
chmod +x "$WORK/bin/iptables"
IPT_STATE="$PWD/ipt"; export IPT_STATE
: > ipt/INPUT
if sh isolate.sh apply >/dev/null 2>&1; then echo "  FAIL applied without Docker's chain"; fail=1; else echo "  ok   needs Docker's DOCKER-USER chain"; fi
: > ipt/DOCKER-USER
echo "-i docker0 -j ACCEPT" > ipt/INPUT
sh isolate.sh apply >/dev/null && sh isolate.sh apply >/dev/null
if [ "$(grep -c retro-board-isolate ipt/DOCKER-USER)" = 6 ] && [ "$(grep -c retro-board-isolate ipt/INPUT)" = 1 ]; then echo "  ok   apply twice: one set of rules"
else echo "  FAIL rule count"; cat ipt/INPUT ipt/DOCKER-USER; fail=1; fi
if head -1 ipt/DOCKER-USER | grep -q -- "-i br-retro-board -o br-retro-board .* -j RETURN"; then echo "  ok   app <-> database on the bridge is let through first"
else echo "  FAIL bridge RETURN not first"; fail=1; fi
for n in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  grep -q -- "-d $n -m conntrack --ctstate NEW" ipt/DOCKER-USER || { echo "  FAIL no rule for $n"; fail=1; }
done
if grep -q -- "-i br-retro-board -m conntrack --ctstate NEW .* -j DROP" ipt/INPUT; then echo "  ok   blocks the local network and this computer"
else echo "  FAIL INPUT rule"; fail=1; fi
if sh isolate.sh status >/dev/null; then echo "  ok   status lists them"; else echo "  FAIL status"; fail=1; fi
sh isolate.sh remove >/dev/null
if [ "$(cat ipt/INPUT ipt/DOCKER-USER)" = "-i docker0 -j ACCEPT" ]; then echo "  ok   remove takes out only its own rules"
else echo "  FAIL remove"; cat ipt/INPUT ipt/DOCKER-USER; fail=1; fi
RB_BRIDGE=br-other sh isolate.sh apply >/dev/null
if grep -q -- "-i br-other" ipt/INPUT; then echo "  ok   RB_BRIDGE names another bridge"; else echo "  FAIL RB_BRIDGE"; fail=1; fi
rm -f "$WORK/bin/iptables"
fresh
for c in isolate isolate-check; do
  if sh launch.sh $c </dev/null >out.txt 2>&1; then echo "  FAIL $c ran before setup"; fail=1
  elif grep -q "Run ./launch.sh once first" out.txt; then echo "  ok   $c needs setup first"
  else echo "  FAIL $c message"; cat out.txt; fail=1; fi
done
if sh launch.sh --help | grep -q "isolate-check"; then echo "  ok   --help lists isolate"; else echo "  FAIL --help isolate"; fail=1; fi

echo "-- check and update"
fresh
cp "$SRC/package.json" .
# a copy that isn't a git checkout: says where to get new versions, and doesn't need Docker to say it
if PATH=$(printf %s "$PATH" | sed "s#$WORK/bin:##") sh launch.sh check </dev/null >out.txt 2>&1 \
  && grep -q "wasn't installed with git" out.txt && grep -q "You're running v[0-9]" out.txt; then echo "  ok   check outside git"
else echo "  FAIL check outside git"; cat out.txt; fail=1; fi
if sh launch.sh --help | grep -q "check|update"; then echo "  ok   --help lists check"; else echo "  FAIL --help check"; fail=1; fi
fresh
sh launch.sh --update-check on </dev/null >out.txt 2>&1 || { echo "  FAIL --update-check exit $?"; cat out.txt; fail=1; }
check UPDATE_CHECK on
if sh launch.sh --update-check daily </dev/null >out.txt 2>&1; then echo "  FAIL --update-check daily was accepted"; fail=1
elif grep -q "is on or off" out.txt; then echo "  ok   --update-check only takes on or off"
else echo "  FAIL --update-check message"; cat out.txt; fail=1; fi

echo "-- update-watch (Update Now's server side, with a fake app and launcher)"
rm -rf "$WORK/u"; mkdir -p "$WORK/u/scripts" "$WORK/u/bin"; cd "$WORK/u"
cp "$SRC/scripts/update-watch.sh" scripts/
printf '%s\n' '#!/bin/sh' 'echo "launch $*" >> calls; [ -f launch-fails ] && exit 1; exit 0' > launch.sh
# the app: "take" prints what's in ./want; "done" records the result and the log it was sent
cat > bin/docker <<'EOF'
#!/bin/sh
case "$*" in
  *"update-request take") cat want 2>/dev/null ;;
  *"update-request done "*) for a; do last=$a; done; echo "done $last" >> calls; cat >> calls ;;
esac
EOF
chmod +x bin/docker
watch() { PATH="$WORK/u/bin:$PATH" sh scripts/update-watch.sh; }
: > calls; watch
if [ ! -s calls ]; then echo "  ok   nothing wanted: nothing runs"; else echo "  FAIL ran without a request"; cat calls; fail=1; fi
echo update > want; : > calls; watch
if grep -q "^launch update" calls && grep -q "^done ok" calls && [ ! -f .update-result ]; then echo "  ok   Update Now runs launch.sh update and reports ok"
else echo "  FAIL update run"; cat calls; fail=1; fi
touch launch-fails; : > calls; watch
if grep -q "^done failed" calls && grep -q "Update Now," calls; then echo "  ok   a failed update reports failed, with its log"
else echo "  FAIL failed run"; cat calls; fail=1; fi
cd "$WORK"
if [ "$(uname -s)" != Linux ]; then
  fresh; sh launch.sh -y </dev/null >/dev/null 2>&1
  if sh launch.sh update-button </dev/null >out.txt 2>&1; then echo "  FAIL update-button ran off Linux"; fail=1
  elif grep -q "for Linux servers" out.txt; then echo "  ok   update-button explains it's for Linux servers"
  else echo "  FAIL update-button message"; cat out.txt; fail=1; fi
fi
if sh "$SRC/launch.sh" --help | grep -q "update-button"; then echo "  ok   --help lists update-button"; else echo "  FAIL --help update-button"; fail=1; fi

echo "-- no docker"
nodocker=$(printf %s "$PATH" | sed "s#$WORK/bin:##")
if PATH=$nodocker command -v docker >/dev/null 2>&1; then
  echo "  skip a real docker is installed here"
else
  fresh
  if PATH=$nodocker sh launch.sh -y </dev/null >out.txt 2>&1; then echo "  FAIL ran without docker"; fail=1
  elif grep -q "isn't installed" out.txt; then echo "  ok   explains Docker is missing"
  else echo "  FAIL message"; fail=1; fi
fi

rm -rf "$WORK"
exit $fail
