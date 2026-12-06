# Changelog

What's new in each version of Retro Board, newest first. Each `## v…` section becomes that version's release notes
on GitHub, and `./launch.sh check` prints the sections newer than the version you're running.

To upgrade: `./launch.sh update` (it backs up, pulls the new version and rebuilds). See
[docs/deployment.md](docs/deployment.md#upgrades).

## v1.0.0 - 2026-12-06

The first stable release.

### Teams

- Team admins can download the whole team as one file (Team Settings → Team File): every board and its history,
  cards, replies, likes, reactions, action items, templates, members and uploads. A site admin imports it from
  **New Team** on this or another Retro Board, to move the team or make a copy. People are matched to accounts there
  by email. Passwords, private links and who wrote anonymous cards stay behind
- The readable export (Markdown or spreadsheet) is still there for reading and sharing boards

### On the board

- A button beside the board's tools pauses GIFs: each shows a still marked GIF, and plays when you hover it or open
  it. Saved with you, so it holds after a refresh and on other devices (also in Settings). Devices set to reduce
  motion start with GIFs paused
- The Action Items button and square use the checklist icon

### Look and feel

- A pass over every page on phones, tablets and desktops: nothing overlaps or gets squeezed, checkboxes keep their
  size, typed text matches across fields, and labels use title case throughout
- On tablets, column titles stay on one line and reactions get the card's full width
- On phones, the faces of who's here sit beside the team name instead of over the History link
- The member list shows each person's email under their name
- Save Changes in Admin only floats over the page when there's something to save

## v0.2.0 - 2026-11-30

### Upgrading

- `./launch.sh check` shows whether a newer version is out and what it brings; `./launch.sh update` now takes a
  backup, pulls the new version and rebuilds in one go
- Admins can have the app look for new versions (Admin → Customize → Updates), or check by hand with one click.
  It's off until an admin turns it on
- On a Linux server, `./launch.sh update-button` adds **Update Now** to that page: one press backs up, installs the
  new version and restarts, and the page follows along and reloads when it's done

### On the board

- Hover a reaction, or a card's 👍, to see who gave it
- Each column has its own button to open or close all its replies, beside the one for the whole board
- Minimize a group of cards down to its header; the board remembers it in your browser
- A card with no likes shows just 👍, no 0, and a group with none leaves the count off
- On an archived board, cards with no replies no longer show an empty replies bar
- Pick a Presenter needs two or more people with named cards, and buttons that can't be used look it
- Who's Here also shows, dimmed, the people who wrote cards but aren't on the board; Pick a Presenter asks the people
  who are here first (or only them, if you tick that), and has Start Fresh (after a confirm) to begin a new round
- "Who's here" shows a guest's name as soon as they give it
- New template: Liked / Learned / Lacked
- The team's name on a board opens its settings (for team admins)
- A card size slider (just for you), and on wide screens two or three cards sit side by side in a column when
  there's room
- Cards in wide columns pack together, so a tall card or group doesn't leave gaps beside the others
- Full screen has Show, Sort and card size too, and a card there can be minimized to a small square on the left
  (click it to bring the card back, or Show All for every one)
- Archiving starts the fresh board with the team's Columns for New Boards, once the team picked some, or keeps the
  board's own columns if you tick that
- A reply box always has Cancel; a setting tucks it behind ↩ Reply for those who prefer it
- Full screen's header is one row, groups open there, cards get more room for its bigger type, and a reply's name and
  time stay on one line
- Fixed: checkboxes did nothing in full screen, so action items couldn't be marked done there

### Action items

- Each one can have a description and a progress log: what was done and the day it was done, then Mark Done
- Sorted by due date, soonest first, with done items below the open ones
- A round check that shows its ✓ on hover, a "done" tag, and a note confirming the change
- A notes field right under each title
- Done during a board, an item stays on it (struck through) until the board is archived

### Teams

- Star a team to keep it in the top bar beside Teams and Admin
- Team admins choose card colors (each person's own, or the column's) and can switch off any feature the site has on,
  just for their team: images, GIFs, videos, replies, reactions, likes, groups, action items, carry over, export
  and who's here
- A team's page is titled with its name
- A private board's copied link can skip its password: it carries a key, not the password, and stops working when
  the password changes
- Making a board private, or visible again, asks first
- A team's current board can't be made private, so a team never ends up with two current boards
- Each person can pick card colors for themselves (each person's or the column's), or follow the team
- The team page has an address per tab: /teams/…/boards, /actions, /members and /settings

### On phones

- A ＋ button at the bottom of the board adds a card to the column you're looking at
- Action Items (with its count), Archive and Settings are icons at the right of the board's tools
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
- Saved demos from before carried cards went back to their own columns are tidied up when opened

## v0.1.0 - 2026-11-28

The first release: real-time retro boards with teams and roles, sign-in through any OpenID Connect provider or no
sign-in at all, cards with images, GIFs and video, likes, reactions, replies, grouping, carry over, action items,
presence, presenter picking, themes, private boards, team passwords, backups, exports, and a one-command launcher
for Docker.
