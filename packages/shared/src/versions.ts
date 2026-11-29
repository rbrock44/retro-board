import pkg from '../package.json';

/** This version of Retro Board. Every package.json carries the same one (see Releasing in docs/development.md) */
export const APP_VERSION: string = pkg.version;

/** Where releases are published, and where the app and launcher send people to read about them */
export const RELEASES_URL = 'https://github.com/rbrock44/retro-board/releases';

/** Is version a (1.2.3, with or without a leading v) newer than b? Anything that isn't a version is never newer. */
export function isNewerVersion(a: string, b: string): boolean {
  const parse = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())?.slice(1).map(Number);
  const x = parse(a), y = parse(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Admin → Customize → Updates: what this install is, and what GitHub said the last time anyone asked */
export interface UpdateStatusDto {
  /** This install's version */
  current: string;
  /** The newest release, once it has been looked up */
  latest: { version: string; url: string; notes: string; publishedAt: string | null } | null;
  /** latest is newer than current */
  available: boolean;
  /** When GitHub was last asked (null: never, since this server started) */
  checkedAt: string | null;
  /** Why the last look failed; the previous answer, if any, is kept */
  error: string | null;
  /** Update Now, on servers where ./launch.sh update-button set it up */
  oneClick: UpdateRequestDto;
}

/** One-click updates: is the server's watcher there, and how did the last Update Now go? */
export interface UpdateRequestDto {
  /** The watcher on the server checked in within the last few minutes */
  available: boolean;
  /** waiting: pressed, the watcher picks it up within a minute; running: updating now; then ok or failed */
  state: 'waiting' | 'running' | 'ok' | 'failed' | null;
  /** The version Update Now was pressed for */
  version: string | null;
  requestedAt: string | null;
  finishedAt: string | null;
  /** The end of the update's output, when it failed */
  log: string | null;
}
