# Deployment

The Docker setup is production-shaped already: Postgres with a persistent volume, uploads in a volume, health
checks, restarts. This page covers putting it on a real server.

- [On your office network](#on-your-office-network)
- [On a server](#on-a-server)
- [Keep it off your network](#keep-it-off-your-network)
- [HTTPS with a reverse proxy](#https-with-a-reverse-proxy)
- [S3 storage for uploads](#s3-storage-for-uploads)
- [Using an existing Postgres](#using-an-existing-postgres)
- [Backups](#backups)
- [Upgrades](#upgrades)
- [Running without Docker](#running-without-docker)
- [Scaling notes](#scaling-notes)

## On your office network

The simplest setup: one computer runs Docker and everyone else opens it in a browser.

```bash
./launch.sh --network
```

The launcher finds the computer's network IP, sets `PUBLIC_URL=http://<ip>:<port>` (again on every launch, in case
the IP changed), and prints the address to share. On Windows it offers to add an inbound firewall rule for the
port (`Retro Board (8080)`, Private and Domain networks), and Windows needs the network set to Private for it to
apply. On Linux, open the port yourself (`sudo ufw allow 8080/tcp`).

For an address that doesn't change, give the computer a reserved IP in your router, or a DNS name, and use
`./launch.sh --url http://retro.office.lan:8080` instead.

## On a server

```bash
git clone <this repo> retro-board && cd retro-board
./launch.sh --url https://retro.example.com    # or run it bare and answer the questions
```

Then put a reverse proxy in front for HTTPS, and on a home or shared server, [keep it off your
network](#keep-it-off-your-network).

## Keep it off your network

Docker lets a container open connections to every port the computer listens on, and to everything on the local
network. On a server that's reachable from the internet and also runs other things (Portainer, a NAS, Home
Assistant, the router's admin page), a bug in the app, or a bad dependency, would be one step from all of them.
On a Linux server, close that off:

```bash
./launch.sh isolate          # asks, then adds firewall rules with sudo; offers to keep them after a restart
./launch.sh isolate-check    # tries from inside the app's container: this computer, the router, the internet
./launch.sh isolate off      # takes them out again
```

What it does (`scripts/isolate.sh`, safe to run again; it replaces only its own rules, tagged
`retro-board-isolate`):

- `docker-compose.yml` names the containers' network bridge `br-retro-board` (`RB_BRIDGE` in `.env` for a second
  copy on the same computer). An install from before that gets restarted once, so its network takes the name
- `INPUT`: nothing new from that bridge to this computer itself, at any address or port. Replies to the published
  port are established connections, so the site still works
- `DOCKER-USER`: nothing new from it to private, link-local or carrier-grade NAT addresses (`10/8`, `172.16/12`,
  `192.168/16`, `169.254/16`, `100.64/10`, which covers Tailscale). Traffic that stays on the bridge, the app and its
  database, is let through first: Docker passes it through these chains too, and the database's `172.x` address
  would otherwise be caught
- The internet stays open: GIF search, sign-in providers and S3 need it. Docker's own DNS isn't affected
- To survive a restart, it installs `retro-board-isolate.service` (systemd), which applies them once Docker is up

`isolate-check` should then show the computer's ports and the router as `blocked` and `1.1.1.1:443` as `OPEN`, and it
exits with an error if anything local is reachable. It runs anywhere, but `isolate` itself is Linux only: Docker
Desktop on Mac and Windows runs containers in its own virtual machine, with `host.docker.internal` for the computer,
so these rules don't apply there; use the computer's firewall, or a Linux box for anything internet-facing. With
IPv6 turned on for the network, add the same rules with `ip6tables`.

## HTTPS with a reverse proxy

The proxy must pass WebSocket upgrades on `/socket.io` and forward the client's address. Set
`PUBLIC_URL=https://…`; cookies then become `Secure` automatically.

**Caddy** (gets certificates by itself):

```caddy
retro.example.com {
  reverse_proxy localhost:8080
}
```

**nginx**:

```nginx
server {
  listen 443 ssl;
  server_name retro.example.com;
  # ssl_certificate / ssl_certificate_key …

  client_max_body_size 30m;   # a little above MAX_UPLOAD_MB

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 1h;
  }
}
```

**Traefik**: add labels to the `app` service in `docker-compose.yml`; WebSockets work without extra config.

When the proxy or tunnel runs on the same host, keep the port to that host with `./launch.sh --bind local`
(Docker otherwise publishes it on every network the server is on, past its firewall).

The app believes the client address a proxy reports only when the proxy connects from this machine or a
private network (`TRUST_PROXY`, see [configuration](configuration.md)), so visitors can't fake it to get around
the limits on password guesses. A proxy on a public address needs `TRUST_PROXY` set to it.

## S3 storage for uploads

Uploads default to the `uploads` Docker volume. To use object storage instead, set in `.env`:

```env
STORAGE_DRIVER=s3
S3_BUCKET=retro-board
S3_REGION=auto
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com   # omit for AWS
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
```

To try it locally with the bundled MinIO:

```bash
docker compose --profile s3 up -d
# open http://localhost:9001, sign in with S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY, create bucket "retro-board"
# .env: STORAGE_DRIVER=s3, S3_ENDPOINT=http://minio:9000
./launch.sh update
```

Files already uploaded to the volume are not moved automatically; copy `/data/uploads` into the bucket keeping the
same paths if you switch on an existing install.

## Using an existing Postgres

Point the app at it in `.env` and remove the `db` service and `depends_on` from `docker-compose.yml`:

```env
DATABASE_URL=postgres://retro:secret@db.internal:5432/retro
```

Then, since `docker-compose.yml` sets `DATABASE_URL` itself, delete that line from its `environment:` block too.
Postgres 14 or newer. The app creates its tables on first start.

## Backups

```bash
./launch.sh backup                       # one file in backups/: database + every upload
./launch.sh restore backups/<file>.tar.gz
```

A backup restores into either storage mode and into newer versions (the database is replaced, then upgraded as
usual on start). Run `backup` from cron or Task Scheduler for regular copies, and keep some of them on another
machine.

**Encrypted:** `./launch.sh backup --encrypt` asks for a passphrase and saves `backups/<file>.tar.gz.enc`
(AES-256-GCM, key from scrypt), which is useless without it. That's the one to copy to another drive or cloud
storage. `./launch.sh restore <file>.enc` notices and asks for the passphrase; a wrong one changes nothing.
For cron, set `BACKUP_PASSPHRASE` in the job's environment rather than in `.env`, and keep the passphrase
somewhere other than the server: if the server dies with it, the backups can't be opened.

```bash
# crontab: every night at 3, encrypted, then copied off the box
0 3 * * * cd /srv/retro-board && BACKUP_PASSPHRASE="$(cat ~/.retro-backup-pass)" ./launch.sh backup --encrypt && rclone copy backups r2:retro-backups
```

### In the app

Admins can also back up and restore from **Admin → Customize → Your Data**, with no command line: `Download Backup`
saves every table and every upload (S3 included) in one `.tar.gz`, and `Restore from Backup` loads one into this or
any other Retro Board, on any host or database. That's the easy way to move from your own computer to a server.

- Restoring **replaces everything**. Sign-in sessions aren't in backups, so everyone signs in again afterwards
- A backup from a newer version is refused; older ones go into newer versions
- The file holds everyone's data, including password hashes: keep it private
- The two kinds don't mix: an app backup goes back in the app, a `./launch.sh backup` with `./launch.sh restore`
- Behind Cloudflare (Tunnel or proxy), uploads are capped at 100 MB per request on the free plan, which limits restore size

With `--data folder`, the live data is also plain files in `data/`, so a normal file backup works too **while the
app is stopped** (`./launch.sh stop`); copying a running database's files can catch it mid-write. With S3 storage,
back up the bucket with your provider's tools; `backup` only covers the database then.

By hand, without the launcher:

```bash
docker compose exec -T db pg_dump -U retro -Fc retro > retro.dump
docker compose exec -T app tar czf - -C /data uploads > uploads.tgz
```

## Upgrades

New versions come out as [GitHub Releases](https://github.com/rbrock44/retro-board/releases), each with notes on
what's new (the same text as `CHANGELOG.md`). Three ways to hear about one:

- `./launch.sh check` (Windows: `launch.cmd check`) says whether a newer version is out and prints what it brings
- Admins can turn on **Admin → Customize → Updates**, and the app shows a notice when one is out; or press
  **Check for Updates** there. Nothing is sent to GitHub until an admin does one of those
- Watch the repository on GitHub for **Releases only**

To upgrade:

```bash
./launch.sh update
```

It stops if files here were changed by hand, saves a backup to `backups/`, pulls the new version (`git pull
--ff-only`), rebuilds and restarts. Database migrations run at startup. If the new version doesn't start, it prints
how to go back: `git reset --hard <the commit you had>`, then `./launch.sh restore <that backup>` if needed.

Not installed with git (a downloaded zip)? Download the newest release over the folder, then run
`./launch.sh update` to back up and rebuild.

### Update Now (Linux servers)

```bash
./launch.sh update-button        # once; ./launch.sh update-button off removes it
```

Admins then get an **Update Now** button in Admin → Customize → Updates whenever a new version is out. Pressing it
only leaves a request in the database. A systemd timer added by the command above runs `scripts/update-watch.sh`
once a minute as the folder's owner (who must be in the `docker` group). The script asks the app, through
`docker compose exec`, whether an update is wanted, and if so runs `./launch.sh update`: a backup, the new version,
rebuilt and restarted. It then reports back, and Admin shows the result, with the end of the output if it failed.
Each run is written to `update.log`.

The app never gets a way to run anything on the server; there's no Docker socket in the container. A request
nobody picks up within 30 minutes lapses, so a backup restored later can't start an update. Docker Desktop on Mac
and Windows has no systemd: update there with `./launch.sh update`.

## Running without Docker

Node 24 and a Postgres server:

```bash
npm ci
npm run build
DATABASE_URL=postgres://… SESSION_SECRET=… PUBLIC_URL=https://… npm start
```

Run it under systemd, pm2 or similar. `npm start` serves the web app and API on `PORT` (8080).

## The public demo

`.github/workflows/test.yml` has a `demo` job: on every push to `master`, after the tests pass, it builds the web
app and publishes it to the `gh-pages` branch with a `CNAME` of `retro.ryan-brock.com` (and a `404.html` copy of
`index.html` so deep links load). With no API there, the app runs in [demo mode](../README.md#demo-mode).

To point it somewhere else, change `cname:` in that job. For the domain to work, add a DNS `CNAME` record for it to
`<github-user>.github.io` and turn on Pages for the `gh-pages` branch in the repo settings.

## Scaling notes

One app container handles a lot of teams; retros are small and bursty. Live updates are routed in-process, so run
**one** app instance. Running several behind a load balancer would need a Socket.IO adapter (Redis) and sticky
sessions, which isn't set up.
