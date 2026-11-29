# Changelog

What's new in each version of Retro Board, newest first. Each `## v…` section becomes that version's release notes
on GitHub, and `./launch.sh check` prints the sections newer than the version you're running.

To upgrade: `./launch.sh update` (it backs up, pulls the new version and rebuilds). See
[docs/deployment.md](docs/deployment.md#upgrades).

## v0.2.0 - 2026-11-29

### Upgrading

- `./launch.sh check` shows whether a newer version is out and what it brings; `./launch.sh update` now takes a
  backup, pulls the new version and rebuilds in one go
- Admins can have the app look for new versions (Admin → Customize → Updates), or check by hand with one click.
  It's off until an admin turns it on
- On a Linux server, `./launch.sh update-button` adds **Update Now** to that page: one press backs up, installs the
  new version and restarts, and the page follows along and reloads when it's done

### On phones

- A ＋ button at the bottom of the board adds a card to the column you're looking at
- Menus and dialogs open as sheets from the bottom of the screen, within reach of your thumb
- Column buttons are one ⋯ menu with names, instead of three bare icons
- The top bar tucks away as you scroll down and comes back when you scroll up; the demo banner and board buttons
  take far less room
- Bigger buttons and controls, at least 44 pixels to tap
- Press and hold a button to see what it does
- Cards show their top two reactions and "+N" for the rest
- Swiping past the last column no longer goes back a page
- Add to Home Screen gives Retro Board its own icon and opens it without the browser toolbar, and the browser bar
  takes the theme's colors

### Look and feel

- The Inter typeface now loads everywhere, so the app looks the same on Windows, Mac and phones
- Themes choose the colors for Resolved, Discussed and Carried Over, so those match every theme
- One set of line icons across the app
- Labels in sentence case, a clearer heading scale, and the date each open board started
- The demo's tour offer sits in the demo banner instead of its own strip

## v0.1.0 - 2026-11-28

The first release: real-time retro boards with teams and roles, sign-in through any OpenID Connect provider or no
sign-in at all, cards with images, GIFs and video, likes, reactions, replies, grouping, carry over, action items,
presence, presenter picking, themes, private boards, team passwords, backups, exports, and a one-command launcher
for Docker.
