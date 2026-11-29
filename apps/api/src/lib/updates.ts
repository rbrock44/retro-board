import { APP_VERSION, RELEASES_URL, isNewerVersion, type UpdateStatusDto } from '@retro/shared';
import type { Ctx } from '../context';

const status = new WeakMap<object, UpdateStatusDto>();

/** What's known without asking anyone: this version, and GitHub's last answer since the server started */
export function updateStatus(ctx: Ctx): UpdateStatusDto {
  return status.get(ctx) ?? { current: APP_VERSION, latest: null, available: false, checkedAt: null, error: null };
}

/**
 * Asks GitHub for the newest release. Only ever called because an admin turned the daily check on, or pressed
 * Check for Updates: the request carries nothing about this install beyond what any web request does.
 */
export async function checkForUpdate(ctx: Ctx): Promise<UpdateStatusDto> {
  const prev = updateStatus(ctx);
  const checkedAt = new Date().toISOString();
  let next: UpdateStatusDto;
  try {
    const res = await fetch(ctx.config.updateCheckUrl, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'retro-board' },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) throw new Error('No versions have been released yet.');
    if (!res.ok) throw new Error(`GitHub answered ${res.status}. Try again later.`);
    const r = await res.json() as { tag_name?: unknown; html_url?: unknown; body?: unknown; published_at?: unknown };
    const version = typeof r.tag_name === 'string' ? r.tag_name.trim().replace(/^v/, '') : '';
    if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error("The newest release doesn't have a version number.");
    next = {
      current: APP_VERSION,
      latest: {
        version,
        url: typeof r.html_url === 'string' && r.html_url.startsWith('https://') ? r.html_url : RELEASES_URL,
        notes: typeof r.body === 'string' ? r.body.slice(0, 20_000) : '',
        publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
      },
      available: isNewerVersion(version, APP_VERSION),
      checkedAt,
      error: null,
    };
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const unreachable = err instanceof TypeError; // fetch's "couldn't connect"
    const message = timedOut || unreachable ? "Couldn't reach GitHub. Is this server online?" : err instanceof Error ? err.message : String(err);
    next = { ...prev, checkedAt, error: message };
  }
  status.set(ctx, next);
  return next;
}
