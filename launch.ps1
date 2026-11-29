# One command to run Retro Board on Windows. Use launch.cmd (it runs this file); same options as launch.sh.
#
#   launch.cmd                 asks how to set it up (current values are the defaults), then builds and starts
#   launch.cmd [options]       sets what you pass, no questions, then builds and starts
#   launch.cmd -y              starts with the current settings, no questions
#   launch.cmd check           is a newer version out, and what's new in it?
#   launch.cmd update          back up, get the newest version and rebuild (no questions)
#   launch.cmd backup          save everything (database + uploads) to one file in backups\
#   launch.cmd backup --encrypt   the same, locked with a passphrase (for copies kept off this computer)
#   launch.cmd restore FILE    put a backup back
#   launch.cmd unlock [TEAM]   remove a forgotten team password (no TEAM: list the teams that have one)
#   launch.cmd admin-code      no sign-in: a setup code that makes whoever types it on the site an admin
#   launch.cmd isolate [off]   Linux servers only (./launch.sh there): firewall the containers off the local network
#   launch.cmd isolate-check   can the app reach this computer or the local network? (tries from inside it)
#   launch.cmd update-button   Linux servers only (./launch.sh there): Update Now in the app
#   launch.cmd stop | logs
#
# launch.cmd --help lists the options. Works in Windows PowerShell 5.1 and PowerShell 7.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$usage = @'
Usage: launch.cmd [up|check|update|stop|logs|backup [--encrypt]|restore FILE|unlock [TEAM]|admin-code|isolate [off]|isolate-check|update-button [off]] [options]

backup --encrypt asks for a passphrase (or reads BACKUP_PASSPHRASE) and saves a .tar.gz.enc that can't be
opened without it; restore asks for it again. Keep the passphrase somewhere other than this computer.

With no options, launch.cmd asks each question below, showing the current value; press Enter to keep it.
Passing any option (or -y) skips the questions. Everything is saved in .env.

Your data (it always stays on this computer)
  --data folder|volumes     folder:  plain folders in .\data next to this script (easy to see, copy, back up)
                            volumes: Docker-managed volumes (Docker keeps them out of sight)
                            Switching moves your existing data across.

Who opens it
  --access local|network|domain
                            local:   only this computer (http://localhost:PORT)
                            network: people on your network, at http://<this computer's IP>:PORT.
                                     The IP is looked up again on every launch
                            domain:  a real address you set up, given with --url
  --network                 same as --access network
  --url URL                 address people open, e.g. https://retro.example.com (sets --access domain)
  --port N                  port on this machine (default 8080)
  --bind local|all          local: only this computer can reach the port (a tunnel or proxy on this
                                   computer passes people in, e.g. cloudflared)
                            all:   any computer that can reach this one
                            Default: local with --access local, all otherwise

Sign-in
  --auth accounts|none      accounts: people sign in to see anything (default)
                            none: no sign-in; anyone who can open the site can do everything,
                                  and gives a name when they first add a card
  --signup open|invite|closed   who can create an email/password account (accounts mode)
  --admin-emails a@x.com,...    emails that become instance admins when they sign up

Sign-in providers (accounts mode; each appears on the login page once set)
  --google-id ID   --google-secret SECRET
  --github-id ID   --github-secret SECRET
  --ms-id ID       --ms-secret SECRET      --ms-tenant TENANT   (default: common)
  --okta-issuer URL  --okta-id ID          --okta-secret SECRET

Look and defaults (admins can change these later in the app: Admin > Customize)
  --site-name NAME          shown in the top bar and browser tab (default: Retro Board)
  --theme NAME              auto (light/dark per device), light, dark, midnight, forest, sunset, grape, high-contrast
  --accent #RRGGBB          accent color on top of the theme
  --columns TEMPLATE        went-well, start-stop-continue, mad-sad-glad, 4ls, sailboat, blank
  --disable LIST            features to switch off for everyone, comma separated, e.g. videos,gifs
                            (images, gifs, videos, anonymous, replies, reactions, likes, groups, actions, carryOver, export, presence, personShades)

Other
  --giphy-key KEY           turns on GIF search (searches go to Giphy; used over Tenor if both are set)
  --tenor-key KEY           turns on GIF search (searches go to Tenor)
  --update-check on|off     look for new versions once a day (asks GitHub; off unless you turn it on.
                            Admins can change it in Admin > Customize > Updates)
  -y, --yes                 don't ask anything
  -h, --help                this help
'@

function Fail([string]$msg, [int]$code = 1) { [Console]::Error.WriteLine($msg); exit $code }

# Runs a native command without PowerShell turning its stderr into errors; returns the exit code.
function Invoke-Quiet([scriptblock]$block) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $block *> $null; return $LASTEXITCODE } finally { $ErrorActionPreference = $prev }
}

# ---- .env helpers ------------------------------------------------------------

$utf8 = New-Object System.Text.UTF8Encoding $false
$envPath = Join-Path $PWD '.env'

function Read-EnvLines { if (Test-Path $envPath) { [IO.File]::ReadAllLines($envPath) } else { @() } }

function Get-EnvValue([string]$key) {
  $line = Read-EnvLines | Where-Object { $_ -like "$key=*" } | Select-Object -Last 1
  if ($line) { $line.Substring($key.Length + 1) } else { '' }
}

function Set-EnvValue([string]$key, [string]$value) {
  $lines = [Collections.Generic.List[string]]@(Read-EnvLines)
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -like "$key=*") { $lines[$i] = "$key=$value"; $found = $true }
  }
  if (-not $found) { $lines.Add("$key=$value") }
  [IO.File]::WriteAllText($envPath, (($lines -join "`n") + "`n"), $utf8)
}

# This computer's address on the local network (the adapter with the default route), or nothing.
function Get-LanIp {
  try {
    $cfg = Get-NetIPConfiguration -ErrorAction Stop |
      Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
    if ($cfg) { return @($cfg.IPv4Address)[0].IPAddress }
  } catch {}
  return ''
}

$featureNames = @('images', 'gifs', 'videos', 'anonymous', 'replies', 'reactions', 'likes', 'groups', 'actions', 'carryOver', 'export', 'presence', 'personShades')
# "videos,gifs" -> true when every name is a known feature (empty is fine)
function Test-Features([string]$list) {
  if (-not $list) { return $true }
  foreach ($f in $list.Split(',')) { if ($featureNames -cnotcontains $f) { return $false } }
  return $true
}

# ---- arguments ---------------------------------------------------------------

$argList = @($args)
$cmd = 'up'
$encrypt = $false
$restoreFile = ''
$unlockTeam = ''
if ($argList.Count -gt 0 -and @('up', 'check', 'update', 'stop', 'logs', 'backup', 'restore', 'unlock', 'admin-code', 'isolate', 'isolate-check', 'update-button') -contains $argList[0]) {
  $cmd = $argList[0]
  $argList = @($argList | Select-Object -Skip 1)
  if (($cmd -eq 'isolate' -or $cmd -eq 'update-button') -and $argList.Count -gt 0 -and $argList[0] -eq 'off') { $argList = @($argList | Select-Object -Skip 1) }
  if ($cmd -eq 'unlock') {
    # everything after it is the team's name (or id)
    $unlockTeam = (@($argList) -join ' ').Trim()
    $argList = @()
  }
  if ($cmd -eq 'restore') {
    if ($argList.Count -lt 1) { Fail 'Usage: launch.cmd restore backups\<file>.tar.gz' 2 }
    $restoreFile = [string]$argList[0]
    $argList = @($argList | Select-Object -Skip 1)
  }
}
# ---- new versions ------------------------------------------------------------
# check: is a newer release out, and what does it bring? update: pull the new code first, then run again as the
# new launcher, so the rest of the update is the new version's own steps.

$repoUrl = 'https://github.com/rbrock44/retro-board'
function Get-ThisVersion { ([IO.File]::ReadAllText((Join-Path $PWD 'package.json')) | ConvertFrom-Json).version }
function Test-Newer([string]$a, [string]$b) { try { ([version]$a) -gt ([version]$b) } catch { $false } }
function Test-FromGit { (Test-Path (Join-Path $PWD '.git')) -and [bool](Get-Command git -ErrorAction SilentlyContinue) }
# git's output as text, without PowerShell turning its stderr into errors
function Invoke-Git { $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & git @args 2>$null } finally { $ErrorActionPreference = $prev } }

if ($cmd -eq 'check') {
  $current = Get-ThisVersion
  if (-not (Test-FromGit)) {
    Write-Host "You're running v$current. This copy wasn't installed with git, so it can't look for new versions itself:"
    Write-Host "see $repoUrl/releases, download the newest over this folder, then run launch.cmd update"
    exit 0
  }
  if ((Invoke-Quiet { git fetch --quiet --tags --force origin }) -ne 0) { Fail "Couldn't reach GitHub to look for new versions. Try again when you're online." }
  $latest = (@(Invoke-Git tag -l 'v*' --sort=-v:refname) | Select-Object -First 1)
  $latest = if ($latest) { ([string]$latest).TrimStart('v') } else { '' }
  if (-not $latest -or -not (Test-Newer $latest $current)) {
    Write-Host "You're up to date: v$current is the newest version."
    exit 0
  }
  Write-Host "v$latest is out (you're running v$current). What's new:"
  Write-Host ''
  $show = $false
  foreach ($line in @(Invoke-Git show "v${latest}:CHANGELOG.md")) {
    if ($line -match '^## v(\S+)') { $show = Test-Newer $Matches[1] $current }
    if ($show) { Write-Host $(if ($line) { "  $line" } else { "" }) }
  }
  Write-Host ''
  Write-Host 'Upgrade with: launch.cmd update   (it saves a backup first)'
  exit 0
}

if ($cmd -eq 'update' -and -not $env:RB_PULLED -and (Test-FromGit)) {
  if (@(Invoke-Git status --porcelain --untracked-files=no).Count -gt 0) {
    Fail "Some files here were changed by hand (see: git status), so the new version could clash with them.`nSet them aside with: git stash   then run launch.cmd update again."
  }
  $was = [string](Invoke-Git rev-parse HEAD)
  Write-Host 'Getting the newest version...'
  if ((Invoke-Quiet { git pull --ff-only --quiet }) -ne 0) { Fail "Couldn't get the new version (offline, or this copy has commits of its own). Nothing changed." }
  if ([string](Invoke-Git rev-parse HEAD) -eq $was) { Write-Host 'Already the newest code; rebuilding anyway.' }
  $env:RB_PULLED = '1'; $env:RB_WAS = $was
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PWD 'launch.ps1') update @argList
  exit $LASTEXITCODE
}

$ask = $cmd -eq 'up'

$optionKeys = [ordered]@{
  '--admin-emails' = 'ADMIN_EMAILS'
  '--google-id' = 'GOOGLE_CLIENT_ID'; '--google-secret' = 'GOOGLE_CLIENT_SECRET'
  '--github-id' = 'GITHUB_CLIENT_ID'; '--github-secret' = 'GITHUB_CLIENT_SECRET'
  '--ms-id' = 'MS_CLIENT_ID'; '--ms-secret' = 'MS_CLIENT_SECRET'; '--ms-tenant' = 'MS_TENANT'
  '--okta-issuer' = 'OKTA_ISSUER'; '--okta-id' = 'OKTA_CLIENT_ID'; '--okta-secret' = 'OKTA_CLIENT_SECRET'
  '--port' = 'PORT'; '--bind' = 'BIND'; '--url' = 'PUBLIC_URL'; '--giphy-key' = 'GIPHY_API_KEY'; '--tenor-key' = 'TENOR_API_KEY'
  '--auth' = 'AUTH_MODE'; '--signup' = 'LOCAL_SIGNUP'; '--access' = 'ACCESS'
  '--data' = 'DATA_STORAGE'; '--site-name' = 'SITE_NAME'; '--theme' = 'DEFAULT_THEME'; '--accent' = 'DEFAULT_ACCENT'
  '--columns' = 'DEFAULT_TEMPLATE'; '--disable' = 'DISABLED_FEATURES'; '--update-check' = 'UPDATE_CHECK'
}
$choices = @{
  '--auth' = @('accounts', 'none'); '--signup' = @('open', 'invite', 'closed'); '--access' = @('local', 'network', 'domain')
  '--bind' = @('local', 'all')
  '--data' = @('folder', 'volumes')
  '--theme' = @('auto', 'light', 'dark', 'midnight', 'forest', 'sunset', 'grape', 'high-contrast')
  '--columns' = @('went-well', 'start-stop-continue', 'mad-sad-glad', '4ls', 'sailboat', 'blank')
  '--update-check' = @('on', 'off')
}
$sets = [ordered]@{}

for ($i = 0; $i -lt $argList.Count; $i++) {
  $opt = [string]$argList[$i]
  if (@('-h', '--help', '/?') -contains $opt) { Write-Host $usage; exit 0 }
  if (@('-y', '--yes') -contains $opt) { $ask = $false; continue }
  if ($opt -eq '--network') { $sets['ACCESS'] = 'network'; $ask = $false; continue }
  if ($opt -eq '--encrypt') { $encrypt = $true; continue }
  if (-not $optionKeys.Contains($opt)) { Fail "Unknown option $opt (see launch.cmd --help)" 2 }
  if ($i + 1 -ge $argList.Count) { Fail "$opt needs a value (see launch.cmd --help)" 2 }
  $val = [string]$argList[++$i]
  if ($choices.ContainsKey($opt) -and $choices[$opt] -notcontains $val) { Fail "$opt is one of: $($choices[$opt] -join ', ')" 2 }
  if ($opt -eq '--port' -and $val -notmatch '^\d+$') { Fail "$opt is a number" 2 }
  if ($opt -eq '--accent' -and $val -notmatch '^#[0-9a-fA-F]{6}$') { Fail '--accent is a color like #3b82f6' 2 }
  if ($opt -eq '--disable') {
    $val = $val -replace '\s', ''
    if (-not (Test-Features $val)) { Fail "--disable takes a comma separated list of: $($featureNames -join ', ')" 2 }
  }
  if ($opt -eq '--url') { $val = $val.TrimEnd('/'); $sets['ACCESS'] = 'domain' }
  $sets[$optionKeys[$opt]] = $val
  $ask = $false
}

if ($encrypt -and $cmd -ne 'backup') { Fail '--encrypt goes with backup: launch.cmd backup --encrypt' 2 }

# ---- docker ------------------------------------------------------------------

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Fail "Retro Board runs in Docker, which isn't installed yet.`nGet Docker Desktop for Windows: https://docs.docker.com/desktop/setup/install/windows-install/`nThen run launch.cmd again."
}

# Docker installed but not running: start Docker Desktop and wait.
if ((Invoke-Quiet { docker info }) -ne 0) {
  $exe = @("$env:ProgramFiles\Docker\Docker\Docker Desktop.exe", "$env:LOCALAPPDATA\Docker\Docker Desktop.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $exe) { Fail 'Docker is installed but not running. Start Docker Desktop and run this again.' }
  Start-Process $exe
  Write-Host -NoNewline 'Starting Docker Desktop'
  $tries = 0
  while ((Invoke-Quiet { docker info }) -ne 0) {
    if (++$tries -gt 60) { Write-Host ''; Fail "Docker didn't start within 2 minutes. Start Docker Desktop yourself and run this again." }
    Write-Host -NoNewline '.'; Start-Sleep -Seconds 2
  }
  Write-Host ''
}

# Docker Compose v2.24+ is needed for the optional .env file.
$prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
$cv = (docker compose version --short 2>$null) -replace '^v', ''
$ErrorActionPreference = $prev
if (-not $cv) { Fail 'This needs Docker Compose v2 ("docker compose"). Update Docker Desktop.' }
$cparts = $cv.Split('.')
if ([int]$cparts[0] -lt 2 -or ([int]$cparts[0] -eq 2 -and [int]$cparts[1] -lt 24)) { Fail "Docker Compose $cv is too old (needs 2.24 or newer). Update Docker Desktop." }

# ---- backup / restore --------------------------------------------------------

function Test-Running([string]$service) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { return [bool](docker compose ps -q --status running $service 2>$null) } finally { $ErrorActionPreference = $prev }
}

function Confirm-Up {
  if (-not (Test-Running 'db') -or -not (Test-Running 'app')) {
    if ((Invoke-Quiet { docker compose up -d }) -ne 0) { Fail "Couldn't start Retro Board to read its data. Run launch.cmd first." }
    for ($t = 0; $t -lt 60; $t++) { if ((Invoke-Quiet { docker compose exec -T db pg_isready -U retro }) -eq 0) { break }; Start-Sleep -Seconds 2 }
  }
}

# Uses docker compose cp (binary-safe) and Windows' built-in tar.exe for the one-file backup. Named in full:
# another tar earlier on PATH (Git's) reads "C:\..." as a remote host.
$tarExe = Join-Path $env:SystemRoot 'System32\tar.exe'
if (-not (Test-Path $tarExe)) { $tarExe = 'tar' }
function Save-Backup([string]$out) {
  Confirm-Up
  New-Item -ItemType Directory -Force backups | Out-Null
  if (-not $out) { $out = "backups\retro-board-$(Get-Date -Format 'yyyy-MM-dd_HHmmss').tar.gz" }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("retro-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory $tmp | Out-Null
  # Unique names inside the containers, removed again, so runs never trip over each other's leftovers.
  $n = "rb-" + [Guid]::NewGuid().ToString('N')
  Invoke-Quiet { docker compose exec -T db sh -c "pg_dump -U retro -Fc retro > /tmp/$n.dump" } | Out-Null
  Invoke-Quiet { docker compose cp "db:/tmp/$n.dump" "$tmp\database.dump" } | Out-Null
  Invoke-Quiet { docker compose exec -T db rm -f "/tmp/$n.dump" } | Out-Null
  Invoke-Quiet { docker compose exec -T app sh -c "mkdir -p /data/uploads && cd /data && tar czf /tmp/$n.tgz uploads" } | Out-Null
  Invoke-Quiet { docker compose cp "app:/tmp/$n.tgz" "$tmp\uploads.tgz" } | Out-Null
  Invoke-Quiet { docker compose exec -T app rm -f "/tmp/$n.tgz" } | Out-Null
  if (-not (Test-Path "$tmp\database.dump")) { Remove-Item -Recurse -Force $tmp; Fail 'The backup failed: could not read the database.' }
  $full = Join-Path $PWD $out
  Invoke-Quiet { & $tarExe -czf $full -C $tmp database.dump uploads.tgz } | Out-Null
  Remove-Item -Recurse -Force $tmp
  if (-not (Test-Path $full)) { Fail "The backup failed: couldn't write $out" }
  return $out
}

function Restore-Backup([string]$file) {
  if (-not (Test-Path $file)) { Fail "No backup at $file" }
  Confirm-Up
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("retro-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory $tmp | Out-Null
  Invoke-Quiet { & $tarExe -xzf (Resolve-Path $file).Path -C $tmp } | Out-Null
  if (Test-Path "$tmp\retro-board-backup.json") {
    Remove-Item -Recurse -Force $tmp
    Fail "$file was made in the app (Admin > Customize > Your Data). Restore it there: Restore from Backup."
  }
  if (-not (Test-Path "$tmp\database.dump")) { Remove-Item -Recurse -Force $tmp; Fail "$file isn't a Retro Board backup" }
  $n = "rb-" + [Guid]::NewGuid().ToString('N')
  Invoke-Quiet { docker compose stop app } | Out-Null
  Invoke-Quiet { docker compose cp "$tmp\database.dump" "db:/tmp/$n.dump" } | Out-Null
  # A fresh, empty database first, so the backup comes back exactly as it was (and newer app versions can
  # upgrade it as usual on start).
  # (SQL goes in on stdin: Windows PowerShell mangles double quotes inside arguments to other programs.)
  $reset = "DROP DATABASE IF EXISTS retro WITH (FORCE);`nCREATE DATABASE retro OWNER retro;`n"
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $reset | docker compose exec -T db psql -q -U retro -d postgres 2>&1 | Out-Null
  $ErrorActionPreference = $prev
  Invoke-Quiet { docker compose exec -T db sh -c "pg_restore -U retro -d retro --no-owner /tmp/$n.dump" } | Out-Null
  Invoke-Quiet { docker compose exec -T db rm -f "/tmp/$n.dump" } | Out-Null
  Invoke-Quiet { docker compose start app } | Out-Null
  for ($t = 0; $t -lt 30 -and -not (Test-Running 'app'); $t++) { Start-Sleep -Seconds 1 }
  if (Test-Path "$tmp\uploads.tgz") {
    Invoke-Quiet { docker compose cp "$tmp\uploads.tgz" "app:/tmp/$n.tgz" } | Out-Null
    Invoke-Quiet { docker compose exec -T app sh -c "mkdir -p /data/uploads && rm -rf /data/uploads/* && tar xzf /tmp/$n.tgz -C /data/uploads --strip-components=1 -m --no-overwrite-dir" } | Out-Null
    Invoke-Quiet { docker compose exec -T -u root app rm -f "/tmp/$n.tgz" } | Out-Null
  }
  Remove-Item -Recurse -Force $tmp
  Invoke-Quiet { docker compose restart app } | Out-Null
}

# ---- encrypted backups -------------------------------------------------------
# The app container does the crypto (node dist/cli.js encrypt|decrypt); the passphrase goes in on stdin,
# so it never shows on a command line. BACKUP_PASSPHRASE skips the question (for scheduled tasks).

function Get-BackupPassphrase([bool]$confirm) {
  if ($env:BACKUP_PASSPHRASE) { return $env:BACKUP_PASSPHRASE }
  if ([Console]::IsInputRedirected) { Fail 'No console to ask for the backup passphrase: set BACKUP_PASSPHRASE' }
  $read = { param($label) $s = Read-Host $label -AsSecureString
    [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
  $pass = & $read 'Backup passphrase (8 or more characters)'
  if ($confirm) {
    if ($pass.Length -lt 8) { Fail 'The passphrase needs at least 8 characters. Nothing saved.' }
    if ((& $read 'Same again') -ne $pass) { Fail "The two passphrases don't match. Nothing saved." }
  }
  return $pass
}

function Test-Encrypted([string]$file) {
  $fs = [IO.File]::OpenRead((Resolve-Path $file).Path)
  try { $b = New-Object byte[] 6; $got = $fs.Read($b, 0, 6) } finally { $fs.Close() }
  return $got -eq 6 -and [Text.Encoding]::ASCII.GetString($b) -eq 'RBENC1'
}

function Invoke-Crypt([string]$mode, [string]$in, [string]$out, [string]$pass) {
  $n = "rb-" + [Guid]::NewGuid().ToString('N')
  Invoke-Quiet { docker compose cp $in "app:/tmp/$n.in" } | Out-Null
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $pass | docker compose exec -T app node dist/cli.js $mode "/tmp/$n.in" "/tmp/$n.out"
  $ok = $LASTEXITCODE -eq 0
  $ErrorActionPreference = $prev
  if ($ok) { Invoke-Quiet { docker compose cp "app:/tmp/$n.out" $out } | Out-Null }
  Invoke-Quiet { docker compose exec -T -u root app rm -f "/tmp/$n.in" "/tmp/$n.out" } | Out-Null
  return $ok -and (Test-Path $out) -and (Get-Item $out).Length -gt 0
}

# update: a backup of everything first, so there's always a way back
$updateBackup = ''
if ($cmd -eq 'update' -and (Test-Path $envPath) -and (Test-Running 'db') -and (Test-Running 'app')) {
  Write-Host 'Saving a backup first...'
  $updateBackup = Save-Backup ''
  Write-Host "  $updateBackup"
}
# what to do if the new version won't start
function Show-UpdateFailed {
  if ($cmd -ne 'update') { return }
  Write-Host ''
  Write-Host "The new version didn't start. To go back to the one you had:"
  if ($env:RB_WAS) { Write-Host "  git reset --hard $env:RB_WAS; launch.cmd -y" }
  if ($updateBackup) { Write-Host "  then, if your data looks wrong: launch.cmd restore $updateBackup" }
}

if ($cmd -eq 'stop') { docker compose down; exit $LASTEXITCODE }
if ($cmd -eq 'logs') { docker compose logs -f app; exit $LASTEXITCODE }
if ($cmd -eq 'backup') {
  if (-not (Test-Path $envPath)) { Fail 'Nothing to back up yet: run launch.cmd first.' }
  if ($encrypt) { $pass = Get-BackupPassphrase $true }
  $f = Save-Backup ''
  if ($encrypt) {
    $ok = Invoke-Crypt 'encrypt' $f "$f.enc" $pass
    Remove-Item -Force $f
    if (-not $ok) { Remove-Item -Force "$f.enc" -ErrorAction SilentlyContinue; Fail "Couldn't encrypt the backup, so none was kept." }
    $f = "$f.enc"
    Write-Host "Saved everything (database and uploads), encrypted, to $f"
    Write-Host "Without the passphrase it can't be opened, so keep that somewhere other than this computer."
  } else {
    Write-Host "Saved everything (database and uploads) to $f"
  }
  Write-Host "Put it back any time with: launch.cmd restore $f"
  exit 0
}
if ($cmd -eq 'update-button') {
  # Same as launch.sh, which sets it up with a systemd timer on a Linux server
  Fail "update-button is for Linux servers with systemd (./launch.sh update-button there). Here, update with launch.cmd update`n(launch.cmd check, or Admin > Customize > Updates, says when a new version is out)."
}
if ($cmd -eq 'isolate') {
  # Same as launch.sh, which does it on a Linux server; Docker Desktop keeps containers in its own virtual machine
  Fail "isolate is for Linux servers (./launch.sh isolate there). Docker Desktop on Windows runs containers in its own virtual machine, so these rules don't apply here; see 'Keep it off your network' in docs\deployment.md."
}
if ($cmd -eq 'isolate-check') {
  if (-not (Test-Path $envPath)) { Fail 'Run launch.cmd once first.' }
  Confirm-Up
  # this computer (as the container sees it, and at its network address) on the ports it listens on, the router,
  # and the internet
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') } | Select-Object -ExpandProperty LocalPort -Unique | Sort-Object | Select-Object -First 6)
  if (-not $ports.Count) { $ports = @(22, 80, 443) }
  $targets = @('internet=1.1.1.1:443')
  foreach ($p in $ports) { $targets += "this-computer=GATEWAY:$p" }
  $net = Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
  if ($net) {
    foreach ($p in $ports) { $targets += "this-computer=$($net.IPv4Address.IPAddress):$p" }
    foreach ($p in @(53, 80, 443)) { $targets += "router=$($net.IPv4DefaultGateway.NextHop):$p" }
  }
  Write-Host "Trying, from inside the app's container:"
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  Get-Content (Join-Path $PSScriptRoot 'scripts\isolate-check.js') -Raw | docker compose exec -T app node - @targets
  $code = $LASTEXITCODE
  $ErrorActionPreference = $prev
  exit $code
}
if ($cmd -eq 'admin-code') {
  if (-not (Test-Path $envPath)) { Fail 'Run launch.cmd once first.' }
  Confirm-Up
  docker compose exec -T app node dist/cli.js admin-code
  exit $LASTEXITCODE
}
if ($cmd -eq 'unlock') {
  if (-not (Test-Path $envPath)) { Fail 'Run launch.cmd once first.' }
  Confirm-Up
  if ($unlockTeam) { docker compose exec -T app node dist/cli.js unlock $unlockTeam }
  else { docker compose exec -T app node dist/cli.js unlock }
  exit $LASTEXITCODE
}
if ($cmd -eq 'restore') {
  if (-not (Test-Path $envPath)) { Fail 'Run launch.cmd once first, then restore.' }
  Write-Host "This replaces all current data with the backup in $restoreFile."
  if (-not [Console]::IsInputRedirected) {
    $a = Read-Host 'Continue? [y/N]'
    if ($a -notmatch '^(y|yes)$') { Write-Host 'Nothing changed.'; exit 0 }
  }
  $src = $restoreFile; $plain = ''
  if ((Test-Path $src) -and (Test-Encrypted $src)) {
    $pass = Get-BackupPassphrase $false
    Confirm-Up
    $plain = Join-Path ([IO.Path]::GetTempPath()) ("retro-" + [Guid]::NewGuid().ToString('N') + '.tar.gz')
    if (-not (Invoke-Crypt 'decrypt' $src $plain $pass)) {
      Remove-Item -Force $plain -ErrorAction SilentlyContinue
      Fail "Couldn't open ${src}: wrong passphrase, or the file is damaged. Nothing changed."
    }
    $src = $plain
  }
  Restore-Backup $src
  if ($plain) { Remove-Item -Force $plain -ErrorAction SilentlyContinue }
  Write-Host "Restored from $restoreFile."
  exit 0
}

# ---- settings ----------------------------------------------------------------

$firstRun = $false
if (-not (Test-Path $envPath)) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  $text = [IO.File]::ReadAllText((Join-Path $PWD '.env.example')) -replace '(?m)^SESSION_SECRET=.*$', "SESSION_SECRET=$secret"
  [IO.File]::WriteAllText($envPath, ($text -replace "`r`n", "`n"), $utf8)
  $firstRun = $true
  Write-Host 'Created .env with a random SESSION_SECRET'
}
$oldStorage = Get-EnvValue 'DATA_STORAGE'
# Installs from before the data choice existed keep their data in Docker volumes.
if (-not $oldStorage -and -not $firstRun) { $oldStorage = 'volumes' }

foreach ($k in $sets.Keys) { Set-EnvValue $k $sets[$k] }

if ([Console]::IsInputRedirected) { $ask = $false }

function Ask([string]$question, [string]$default) {
  $answer = Read-Host "$question [$default]"
  if ($answer) { $answer } else { $default }
}

function Ask-Secret([string]$question, [string]$current) {
  $hint = if ($current) { 'set, Enter keeps it' } else { 'not set' }
  $secure = Read-Host "$question [$hint]" -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  if ($plain) { $plain } else { $current }
}

function Ask-YesNo([string]$question, [bool]$default) {
  $answer = Read-Host "$question [$(if ($default) { 'Y/n' } else { 'y/N' })]"
  if (-not $answer) { return $default }
  return $answer -match '^(y|yes)$'
}

function Ask-Choice([string]$question, [string]$default, [string[]]$options) {
  while ($true) {
    $picked = Ask $question $default
    if ($options -contains $picked) { return $picked }
    Write-Host "  type one of: $($options -join ', ')"
  }
}

function Ask-Provider([string]$label, [string]$idKey, [string]$secretKey, [string]$extraKey, [string]$extraQuestion, [string]$extraDefault) {
  $curId = Get-EnvValue $idKey
  $state = if ($curId) { 'on' } else { 'off' }
  if (Ask-YesNo "  $label sign-in (now $state)?" ([bool]$curId)) {
    if ($extraKey) {
      $curExtra = Get-EnvValue $extraKey
      Set-EnvValue $extraKey (Ask "    $extraQuestion" $(if ($curExtra) { $curExtra } else { $extraDefault }))
    }
    Set-EnvValue $idKey (Ask '    Client ID' $curId)
    Set-EnvValue $secretKey (Ask-Secret '    Client secret' (Get-EnvValue $secretKey))
  } elseif ($curId) {
    Set-EnvValue $idKey ''; Set-EnvValue $secretKey ''
    Write-Host "    $label turned off"
  }
}

function Or([string]$a, [string]$b) { if ($a) { $a } else { $b } }

if ($ask) {
  Write-Host ''
  Write-Host 'Retro Board setup. Press Enter to keep the value in [brackets]. (launch.cmd -y skips this.)'
  Write-Host ''
  Write-Host '1. Where should your data live? It stays on this computer either way; nothing is sent anywhere.'
  Write-Host "   folder   plain folders in $PWD\data, easy to see, copy and back up"
  Write-Host '   volumes  Docker-managed storage, out of sight'
  Set-EnvValue 'DATA_STORAGE' (Ask-Choice 'Data' (Or (Get-EnvValue 'DATA_STORAGE') (Or $oldStorage 'folder')) @('folder', 'volumes'))

  Write-Host ''
  Write-Host '2. Who will open it?'
  Write-Host '   local    just this computer'
  Write-Host '   network  people on your network (office, VPN): you get an address to send them'
  Write-Host "   domain   a real web address you've set up (https://retro.example.com)"
  $access = Ask-Choice 'Access' (Or (Get-EnvValue 'ACCESS') 'local') @('local', 'network', 'domain')
  Set-EnvValue 'ACCESS' $access
  if ($access -eq 'domain') {
    $u = Get-EnvValue 'PUBLIC_URL'
    if ($u -match '^http://(localhost|\d)') { $u = '' }
    Set-EnvValue 'PUBLIC_URL' ((Ask '   Address people open' $u).TrimEnd('/'))
  }
  Set-EnvValue 'PORT' (Ask '   Port' (Or (Get-EnvValue 'PORT') '8080'))

  Write-Host ''
  Write-Host '3. How do people get in?'
  Write-Host '   accounts  sign in with email/password or Google, GitHub, Microsoft, Okta'
  Write-Host '   none      no sign-in: anyone who can open the site can do everything,'
  Write-Host '             and is asked for a name when they first add a card (trusted networks only)'
  $mode = Ask-Choice 'Sign-in' (Or (Get-EnvValue 'AUTH_MODE') 'accounts') @('accounts', 'none')
  Set-EnvValue 'AUTH_MODE' $mode
  if ($mode -eq 'accounts') {
    Write-Host '   Who can create an email/password account? open (anyone), invite (team invite link only), closed'
    Set-EnvValue 'LOCAL_SIGNUP' (Ask-Choice '   Sign-up' (Or (Get-EnvValue 'LOCAL_SIGNUP') 'open') @('open', 'invite', 'closed'))
    Set-EnvValue 'ADMIN_EMAILS' (Ask '   Admin emails, comma separated (the first account is always admin)' (Get-EnvValue 'ADMIN_EMAILS'))
    if (Ask-YesNo '   Set up Google, GitHub, Microsoft or Okta sign-in now? (steps in docs\auth.md)' $false) {
      Ask-Provider 'Google' 'GOOGLE_CLIENT_ID' 'GOOGLE_CLIENT_SECRET'
      Ask-Provider 'GitHub' 'GITHUB_CLIENT_ID' 'GITHUB_CLIENT_SECRET'
      Ask-Provider 'Microsoft' 'MS_CLIENT_ID' 'MS_CLIENT_SECRET' 'MS_TENANT' 'Tenant (common = any Microsoft account)' 'common'
      Ask-Provider 'Okta' 'OKTA_CLIENT_ID' 'OKTA_CLIENT_SECRET' 'OKTA_ISSUER' 'Issuer, e.g. https://your-org.okta.com' ''
    }
  }

  Write-Host ''
  Write-Host '4. Look and defaults. Admins can change all of this later in the app (Admin > Customize).'
  if (Ask-YesNo '   Customize now?' $false) {
    Set-EnvValue 'SITE_NAME' (Ask '   Site name' (Or (Get-EnvValue 'SITE_NAME') 'Retro Board'))
    Set-EnvValue 'DEFAULT_THEME' (Ask-Choice '   Theme (auto = light/dark per device; light, dark, midnight, forest, sunset, grape, high-contrast)' (Or (Get-EnvValue 'DEFAULT_THEME') 'auto') $choices['--theme'])
    while ($true) {
      $accent = Ask "   Accent color, like #3b82f6 (Enter for the theme's own)" (Get-EnvValue 'DEFAULT_ACCENT')
      if (-not $accent -or $accent -match '^#[0-9a-fA-F]{6}$') { break }
      Write-Host '   use # and six hex digits'
    }
    Set-EnvValue 'DEFAULT_ACCENT' $accent
    Write-Host '   Columns for new boards: went-well (Went well / To improve / Action ideas), start-stop-continue,'
    Write-Host '   mad-sad-glad, 4ls (Liked / Learned / Lacked / Longed for), sailboat, blank'
    Set-EnvValue 'DEFAULT_TEMPLATE' (Ask-Choice '   Columns' (Or (Get-EnvValue 'DEFAULT_TEMPLATE') 'went-well') $choices['--columns'])
    Write-Host "   Features you can switch off for everyone: $($featureNames -join ', ')"
    while ($true) {
      $off = (Ask '   Switch off (comma separated, Enter for none)' (Get-EnvValue 'DISABLED_FEATURES')) -replace '\s', ''
      if (Test-Features $off) { break }
      Write-Host '   use names from the list, separated by commas'
    }
    Set-EnvValue 'DISABLED_FEATURES' $off
  }

  Write-Host ''
  Write-Host '5. GIF search (optional): a Giphy or Tenor API key turns on the GIF button. Enter to skip either'
  Set-EnvValue 'GIPHY_API_KEY' (Ask-Secret '   Giphy API key (searches go to Giphy; used if both are set)' (Get-EnvValue 'GIPHY_API_KEY'))
  Set-EnvValue 'TENOR_API_KEY' (Ask-Secret '   Tenor API key (searches go to Tenor)' (Get-EnvValue 'TENOR_API_KEY'))
  Write-Host ''
}

# ---- where the data lives ----------------------------------------------------

$storage = Get-EnvValue 'DATA_STORAGE'
if (-not $storage) { $storage = Or $oldStorage 'folder'; Set-EnvValue 'DATA_STORAGE' $storage }

# Switching storage with data already in the old place: carry it across with a backup and restore.
$moving = ''
if ($oldStorage -and $oldStorage -ne $storage -and (Test-Running 'db')) {
  Write-Host "Moving your data from $oldStorage to $storage storage..."
  $moving = Save-Backup "backups\before-move-to-$storage-$(Get-Date -Format 'yyyy-MM-dd_HHmmss').tar.gz"
  Write-Host "  Saved a copy to $moving (the old $oldStorage storage is left as it was)"
  Invoke-Quiet { docker compose down } | Out-Null
}
if ($storage -eq 'folder') {
  New-Item -ItemType Directory -Force 'data\postgres', 'data\uploads' | Out-Null
  Set-EnvValue 'DB_MOUNT' './data/postgres:/var/lib/postgresql/data'
  Set-EnvValue 'UPLOADS_MOUNT' './data/uploads:/data/uploads'
  Set-EnvValue 'DATA_LOCATION' "$PWD\data on this computer"
} else {
  Set-EnvValue 'DATA_LOCATION' 'Docker volumes retro-board_db and retro-board_uploads on this computer'
  Set-EnvValue 'DB_MOUNT' 'db:/var/lib/postgresql/data'
  Set-EnvValue 'UPLOADS_MOUNT' 'uploads:/data'
}

# ---- address -----------------------------------------------------------------

function Resolve-Address {
  $script:port = Or (Get-EnvValue 'PORT') '8080'
  $script:url = Get-EnvValue 'PUBLIC_URL'
  $script:access = Get-EnvValue 'ACCESS'
  if (-not $script:access) {
    # .env from before ACCESS existed: work it out from the address
    $script:access = if (-not $script:url -or $script:url -like 'http://localhost:*') { 'local' } elseif ($script:url -match '^http://(10|192\.168|172)\.') { 'network' } else { 'domain' }
    Set-EnvValue 'ACCESS' $script:access
  }
  switch ($script:access) {
    'local' { $script:url = "http://localhost:$($script:port)" }
    'network' {
      $ip = Get-LanIp
      if ($ip) {
        $new = "http://${ip}:$($script:port)"
        if ($script:url -and $script:url -ne $new -and $script:url -notlike 'http://localhost:*') { Write-Host "Network address changed: $($script:url) -> $new" }
        $script:url = $new
      } else {
        if (-not $script:url) { $script:url = "http://localhost:$($script:port)" }
        Write-Host "Couldn't find this computer's network address; keeping $($script:url)."
        Write-Host "Set it yourself with launch.cmd --url http://<ip>:$($script:port)"
      }
    }
    default { if (-not $script:url) { $script:url = "http://localhost:$($script:port)" } }
  }
  Set-EnvValue 'PUBLIC_URL' $script:url
  # Who can reach the port: Docker otherwise publishes it on every network the computer is on
  $bind = Or (Get-EnvValue 'BIND') $(if ($script:access -eq 'local') { 'local' } else { 'all' })
  Set-EnvValue 'PUBLISH_ON' $(if ($bind -eq 'local') { '127.0.0.1:' } else { '' })
}
Resolve-Address
$mode = Get-EnvValue 'AUTH_MODE'

# Windows Firewall: let other computers reach the port.
$firewallOk = $true
if ($access -eq 'network') {
  $ruleName = "Retro Board ($port)"
  if (-not (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)) {
    $firewallOk = $false
    $addRule = "New-NetFirewallRule -DisplayName '$ruleName' -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private,Domain"
    if (-not [Console]::IsInputRedirected -and (Ask-YesNo "Allow port $port through Windows Firewall so others can connect? (asks for admin)" $true)) {
      try {
        Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-Command', $addRule
        $firewallOk = [bool](Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)
      } catch { Write-Host '  Skipped (admin permission was not given).' }
    }
    if (-not $firewallOk) {
      Write-Host '  To allow it later, run this in an admin PowerShell:'
      Write-Host "  $addRule"
    }
  }
}

# ---- start -------------------------------------------------------------------

while ($true) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $upOut = docker compose up -d --build 2>&1 | ForEach-Object { "$_" }
  $upCode = $LASTEXITCODE
  $ErrorActionPreference = $prev
  $upOut | Write-Host
  if ($upCode -eq 0) { break }
  if (($upOut -join "`n") -match 'port is already allocated|address already in use|ports are not available|bind: An attempt was made') {
    Write-Host ''
    Write-Host "Port $port is already used by another program on this computer."
    if (-not [Console]::IsInputRedirected) {
      Set-EnvValue 'PORT' (Ask 'Pick another port' ([string]([int]$port + 1)))
      Resolve-Address
      continue
    }
    Write-Host "Run it on another port with: launch.cmd --port $([int]$port + 1)"
  }
  Show-UpdateFailed
  exit 1
}

Write-Host -NoNewline 'Waiting for Retro Board to start (the first start takes a minute or two)'
$tries = 0
while ((Invoke-Quiet { docker compose exec -T app node -e "fetch('http://localhost:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" }) -ne 0) {
  if (++$tries -gt 120) {
    Write-Host ''; Write-Host 'It did not come up. Recent logs:'
    docker compose logs --tail 40 app
    Show-UpdateFailed
    exit 1
  }
  Write-Host -NoNewline '.'
  Start-Sleep -Seconds 2
}
Write-Host ''

if ($moving) {
  Restore-Backup $moving
  Write-Host "Moved your data to $storage storage."
}

Write-Host ''
if ($cmd -eq 'update') { Write-Host "Updated: this is v$(Get-ThisVersion). What changed: CHANGELOG.md" }
Write-Host "Retro Board is running at $url"
Write-Host ''
if ($storage -eq 'folder') { Write-Host "Your data stays on this computer, in $PWD\data" }
else { Write-Host 'Your data stays on this computer, in Docker volumes (retro-board_db, retro-board_uploads)' }
Write-Host '  Back it up any time with: launch.cmd backup'
if ($access -eq 'network') {
  Write-Host ''
  Write-Host "Send people this address: $url"
  Write-Host '  They need to be on the same network. This computer has to stay on with Docker running.'
  if (-not $firewallOk) { Write-Host "  Windows Firewall may block them until port $port is allowed (see above)." }
  Write-Host '  If Windows has this network set to Public, switch it to Private so the firewall rule applies.'
}
Write-Host ''
if ($mode -eq 'none') {
  Write-Host 'No sign-in: anyone who can open that address can make a team; others join it only by its invite link.'
  Write-Host 'Whoever makes a team runs it; the site admin (Admin page) runs everything.'
  # nobody is admin yet: a setup code to claim it with (a new one any time: launch.cmd admin-code)
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  docker compose exec -T app node dist/cli.js admin-code --if-no-admin 2>$null | ForEach-Object { Write-Host "  $_" }
  $ErrorActionPreference = $prev
} else {
  Write-Host 'The first account you create becomes the admin. Customize the look and defaults in Admin > Customize.'
  foreach ($p in @(@('google', 'GOOGLE_CLIENT_ID'), @('github', 'GITHUB_CLIENT_ID'), @('microsoft', 'MS_CLIENT_ID'), @('okta', 'OKTA_CLIENT_ID'))) {
    if (Get-EnvValue $p[1]) { Write-Host "  $($p[0]) redirect URL: $url/api/auth/$($p[0])/callback" }
  }
  if ($access -eq 'network' -and ((Get-EnvValue 'GOOGLE_CLIENT_ID') + (Get-EnvValue 'MS_CLIENT_ID') + (Get-EnvValue 'OKTA_CLIENT_ID'))) {
    Write-Host "  Note: Google, Microsoft and Okta won't redirect back to a plain network IP address."
    Write-Host '  On a network, use email/password, GitHub, or no sign-in (--auth none).'
  }
}
Start-Process $url
