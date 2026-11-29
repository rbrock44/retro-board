import { eq } from 'drizzle-orm';
import type { UpdateRequestDto } from '@retro/shared';
import type { Db } from '../db';
import { instanceSettings } from '../db/schema';

/**
 * One-click updates (Linux servers): Update Now only writes a request here. A small watcher on the host
 * (scripts/update-watch.sh, run every minute by a systemd timer that ./launch.sh update-button installs) asks for
 * it through the CLI, runs ./launch.sh update, and reports back. The app itself never touches the host.
 */
const KEY = 'update-request';
/** The watcher counts as installed when it asked within this long */
const WATCHER_FRESH_MS = 3 * 60_000;
/** A request older than this is ignored (say, one restored from a backup), so nothing updates by surprise */
const REQUEST_EXPIRES_MS = 30 * 60_000;

interface Stored {
  watcherSeenAt?: string;
  requestedAt?: string;
  requestedBy?: string;
  /** The version Update Now was pressed for, shown while it runs */
  version?: string;
  startedAt?: string;
  finishedAt?: string;
  result?: 'ok' | 'failed';
  /** The end of launch.sh update's output, when it failed */
  log?: string;
}

async function read(db: Db): Promise<Stored> {
  const [row] = await db.select().from(instanceSettings).where(eq(instanceSettings.id, KEY));
  return (row?.value ?? {}) as Stored;
}

async function write(db: Db, value: Stored) {
  await db.insert(instanceSettings).values({ id: KEY, value: value as Record<string, unknown> })
    .onConflictDoUpdate({ target: instanceSettings.id, set: { value: value as Record<string, unknown>, updatedAt: new Date() } });
}

const fresh = (iso: string | undefined, ms: number) => !!iso && Date.now() - Date.parse(iso) < ms;

/** For Admin → Customize → Updates */
export async function updateRequestStatus(db: Db): Promise<UpdateRequestDto> {
  const s = await read(db);
  const pending = !!s.requestedAt && !s.finishedAt && fresh(s.requestedAt, REQUEST_EXPIRES_MS);
  return {
    available: fresh(s.watcherSeenAt, WATCHER_FRESH_MS),
    state: pending ? (s.startedAt ? 'running' : 'waiting') : s.result ?? null,
    version: s.version ?? null,
    requestedAt: s.requestedAt ?? null,
    finishedAt: s.finishedAt ?? null,
    log: s.result === 'failed' ? s.log ?? null : null,
  };
}

/** Update Now. False when one is already waiting or running */
export async function requestUpdate(db: Db, by: string, version: string): Promise<boolean> {
  const s = await read(db);
  if (s.requestedAt && !s.finishedAt && fresh(s.requestedAt, REQUEST_EXPIRES_MS)) return false;
  await write(db, { watcherSeenAt: s.watcherSeenAt, requestedAt: new Date().toISOString(), requestedBy: by, version });
  return true;
}

/** The watcher's minute-by-minute question: is an update wanted? Marks it started when it is */
export async function takeUpdateRequest(db: Db): Promise<boolean> {
  const s = await read(db);
  const now = new Date().toISOString();
  const wanted = !!s.requestedAt && !s.startedAt && !s.finishedAt && fresh(s.requestedAt, REQUEST_EXPIRES_MS);
  await write(db, { ...s, watcherSeenAt: now, ...(wanted ? { startedAt: now } : {}) });
  return wanted;
}

/** The watcher's report once ./launch.sh update has finished */
export async function finishUpdateRequest(db: Db, result: 'ok' | 'failed', log: string) {
  const s = await read(db);
  await write(db, {
    ...s, watcherSeenAt: new Date().toISOString(), finishedAt: new Date().toISOString(), result,
    log: result === 'failed' ? log.slice(-6000) : undefined,
  });
}
