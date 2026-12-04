import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';
import { eq, getTableColumns, inArray } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { TeamRole, TeamSettings } from '@retro/shared';
import type { Ctx } from '../context';
import { migrationCount } from '../db';
import {
  actionItems, attachments, boards, cards, columns, reactions, replies, teamMembers, teams, templates, users, votes,
} from '../db/schema';
import { HttpError, badRequest } from './http';
import { newId, newToken } from './ids';
import { getSettings } from './instance';
import { uploadUsage } from './storage-usage';
import { tarStream, untar } from './tar';

/**
 * A whole team in one .tar.gz (Team Settings > Team File): its boards and history, cards, replies, likes, reactions,
 * action items, templates, members and the people who took part, plus its photo and uploads. Importing one makes a
 * new team (on this site or another), so a team can be moved or copied.
 *
 * Left out on purpose: passwords (team, board and account), sign-ins, invites and private links, which belong to the
 * site they were made on, and who wrote anonymous cards.
 */

export const TEAM_MANIFEST = 'retro-board-team.json';
const FORMAT = 1;

type Row = Record<string, unknown>;

interface Person { id: string; name: string; email: string | null; avatarUrl: string | null; guest: boolean }

interface TeamManifest {
  app: 'retro-board';
  kind: 'team';
  format: number;
  /** The app's migration count when it was made: a file from a newer app can't go into an older one */
  migrations: number;
  createdAt: string;
  team: { name: string; description: string; settings: TeamSettings; photoKey: string | null; createdAt: string };
  members: { userId: string; role: TeamRole; joinedAt: string }[];
  people: Person[];
  tables: {
    templates: Row[]; boards: Row[]; columns: Row[]; cards: Row[]; replies: Row[]; attachments: Row[];
    votes: Row[]; reactions: Row[]; actionItems: Row[];
  };
  files: { key: string; mime: string }[];
}

const omit = (row: Row, ...keys: string[]): Row => {
  const out = { ...row };
  for (const k of keys) delete out[k];
  return out;
};

async function toBuffer(stream: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of stream) parts.push(c as Buffer);
  return Buffer.concat(parts);
}

/** The team as a .tar.gz stream: the manifest first, then each file */
export async function teamExportStream(ctx: Ctx, teamId: string): Promise<Readable> {
  const { db } = ctx;
  let manifest!: TeamManifest;
  await db.transaction(async tx => {
    const [team] = await tx.select().from(teams).where(eq(teams.id, teamId));
    const members = await tx.select().from(teamMembers).where(eq(teamMembers.teamId, teamId));
    const tmpl = await tx.select().from(templates).where(eq(templates.teamId, teamId));
    const boardRows = await tx.select().from(boards).where(eq(boards.teamId, teamId));
    const boardIds = boardRows.map(b => b.id);
    const some = boardIds.length > 0;
    const colRows = some ? await tx.select().from(columns).where(inArray(columns.boardId, boardIds)) : [];
    const cardRows = some ? await tx.select().from(cards).where(inArray(cards.boardId, boardIds)) : [];
    const replyRows = some ? await tx.select().from(replies).where(inArray(replies.boardId, boardIds)) : [];
    const attRows = some ? await tx.select().from(attachments).where(inArray(attachments.boardId, boardIds)) : [];
    const voteRows = some ? await tx.select().from(votes).where(inArray(votes.boardId, boardIds)) : [];
    const reactionRows = some ? await tx.select().from(reactions).where(inArray(reactions.boardId, boardIds)) : [];
    const actionRows = await tx.select().from(actionItems).where(eq(actionItems.teamId, teamId));

    // who wrote an anonymous card never leaves the site (nor who attached files to one)
    const anonymous = new Set(cardRows.filter(c => c.anonymous).map(c => c.id));
    const cardsOut = cardRows.map(c => (c.anonymous ? { ...c, authorId: null } : c));
    const attOut = attRows.map(a => (a.cardId && anonymous.has(a.cardId) ? { ...a, uploaderId: null } : a));

    const ids = new Set<string>();
    const add = (id: string | null | undefined) => { if (id) ids.add(id); };
    members.forEach(m => add(m.userId));
    boardRows.forEach(b => add(b.createdBy));
    cardsOut.forEach(c => add(c.authorId));
    replyRows.forEach(r => add(r.authorId));
    attOut.forEach(a => add(a.uploaderId));
    voteRows.forEach(v => add(v.userId));
    reactionRows.forEach(r => add(r.userId));
    actionRows.forEach(a => { add(a.ownerId); add(a.createdBy); });
    const people = ids.size
      ? (await tx.select().from(users).where(inArray(users.id, [...ids])))
        .map(u => ({ id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, guest: u.guest }))
      : [];

    const files = new Map<string, string>();
    for (const a of attOut) {
      if (a.storageKey) files.set(a.storageKey, a.mime);
      if (a.thumbKey) files.set(a.thumbKey, 'image/webp');
    }
    if (team.photoKey) files.set(team.photoKey, 'image/webp');

    manifest = {
      app: 'retro-board', kind: 'team', format: FORMAT, migrations: migrationCount(), createdAt: new Date().toISOString(),
      team: { name: team.name, description: team.description, settings: team.settings, photoKey: team.photoKey, createdAt: team.createdAt.toISOString() },
      members: members.map(m => ({ userId: m.userId, role: m.role, joinedAt: m.joinedAt.toISOString() })),
      people,
      tables: {
        templates: tmpl,
        boards: boardRows.map(b => omit(b, 'shareToken', 'passwordHash', 'linkVersion', 'passwordVersion')),
        columns: colRows, cards: cardsOut, replies: replyRows, attachments: attOut, votes: voteRows, reactions: reactionRows,
        actionItems: actionRows,
      } as unknown as TeamManifest['tables'],
      files: [...files].map(([key, mime]) => ({ key, mime })),
    };
  });
  async function* entries() {
    yield { name: TEAM_MANIFEST, data: Buffer.from(JSON.stringify(manifest)) };
    for (const f of manifest.files) {
      const got = await ctx.storage.get(f.key).catch(() => null);
      if (got) yield { name: `files/${f.key}`, data: await toBuffer(got.stream) };
    }
  }
  return Readable.from(tarStream(entries())).pipe(createGzip());
}

const readArchive = (path: string) => untar(createReadStream(path).pipe(createGunzip()));

async function readTeamManifest(path: string): Promise<TeamManifest> {
  let manifest: TeamManifest | null = null;
  try {
    for await (const e of readArchive(path)) {
      if (e.name === TEAM_MANIFEST) { manifest = JSON.parse(e.data.toString('utf8')) as TeamManifest; break; }
    }
  } catch {
    throw badRequest("That isn't a Retro Board team file (it couldn't be read)");
  }
  if (!manifest || manifest.app !== 'retro-board' || manifest.kind !== 'team' || typeof manifest.tables !== 'object' || !manifest.team) {
    throw badRequest("That isn't a team file. Download one from a team's Team Settings > Team File");
  }
  if (manifest.format > FORMAT || manifest.migrations > migrationCount()) {
    throw badRequest('That team file was made by a newer version of Retro Board. Update this one first, then import');
  }
  return manifest;
}

/** A JSON row back into what the table takes: only columns this version has, dates as dates */
function revive(table: PgTable, row: Row): Row {
  const out: Row = {};
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    if (!(key in row)) continue;
    const v = row[key];
    out[key] = col.columnType === 'PgTimestamp' && typeof v === 'string' ? new Date(v) : v;
  }
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+$/;

/**
 * Makes a new team from a team file; whoever imports it is one of its admins. Everything gets new ids, so the same
 * file can be imported twice (two copies). People are matched to accounts here by email; anyone not found gets a
 * name-only account (no password), which a later sign-in with that email takes over.
 */
export async function importTeam(ctx: Ctx, path: string, importer: { id: string }): Promise<{ teamId: string; boards: number; people: number; files: number }> {
  const { db } = ctx;
  const m = await readTeamManifest(path);
  const t = m.tables;
  const list = (rows: unknown): Row[] => (Array.isArray(rows) ? rows.filter((r): r is Row => !!r && typeof r === 'object') : []);
  const tbl = {
    templates: list(t.templates), boards: list(t.boards), columns: list(t.columns), cards: list(t.cards), replies: list(t.replies),
    attachments: list(t.attachments), votes: list(t.votes), reactions: list(t.reactions), actionItems: list(t.actionItems),
  };

  // room for the uploads
  const files = list(m.files) as unknown as TeamManifest['files'];
  const site = await getSettings(ctx);
  const bytes = tbl.attachments.reduce((n, a) => n + (typeof a.size === 'number' ? a.size : 0), 0);
  if (site.maxStorageGb !== null && (await uploadUsage(db)).bytes + bytes > site.maxStorageGb * 1024 ** 3) {
    throw new HttpError(507, `This site's room for uploads (${site.maxStorageGb} GB) can't fit this team's files. An admin can make room or raise the limit`);
  }

  // every id is new; ids from outside the file (another team's card, a template on the old site) map to null
  const fresh = new Map<string, string>();
  const known = new Set<string>([
    ...tbl.templates, ...tbl.boards, ...tbl.columns, ...tbl.cards, ...tbl.replies, ...tbl.attachments, ...tbl.reactions, ...tbl.actionItems,
  ].map(r => String(r.id)));
  const map = (id: unknown): string | null => {
    if (typeof id !== 'string' || !known.has(id)) return null;
    let n = fresh.get(id);
    if (!n) fresh.set(id, n = newId());
    return n;
  };
  const teamId = newId();

  // stored files get new keys under the new boards / team, so the copies never share (or remove) the originals' files
  const keys = new Map<string, string>();
  const ext = (key: string) => /(\.thumb)?\.[a-z0-9]+$/i.exec(key)?.[0] ?? '';
  for (const a of tbl.attachments) {
    const base = `boards/${map(a.boardId)}/${map(a.id)}`;
    if (typeof a.storageKey === 'string') keys.set(a.storageKey, keys.get(a.storageKey) ?? `${base}${ext(a.storageKey)}`);
    if (typeof a.thumbKey === 'string') keys.set(a.thumbKey, keys.get(a.thumbKey) ?? `${base}.thumb.webp`);
  }
  const photoKey = typeof m.team.photoKey === 'string' ? `teams/${teamId}/${newId()}.webp` : null;
  if (photoKey) keys.set(m.team.photoKey!, photoKey);

  return await db.transaction(async tx => {
    // people: an account here with the same email, else a new name-only one
    const who = new Map<string, string>();
    let created = 0;
    for (const p of list(m.people) as unknown as Person[]) {
      if (typeof p.id !== 'string') continue;
      const email = typeof p.email === 'string' && EMAIL.test(p.email) ? p.email.toLowerCase().slice(0, 320) : null;
      const [found] = email ? await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1) : [];
      if (found) { who.set(p.id, found.id); continue; }
      const id = newId();
      await tx.insert(users).values({
        id, email, name: String(p.name ?? '').trim().slice(0, 100) || 'Someone',
        avatarUrl: typeof p.avatarUrl === 'string' && /^https?:\/\//.test(p.avatarUrl) ? p.avatarUrl.slice(0, 2000) : null,
        guest: ctx.config.authMode === 'none', role: 'user',
      });
      who.set(p.id, id);
      created++;
    }
    const person = (id: unknown) => (typeof id === 'string' ? who.get(id) ?? null : null);

    const settings = { ...(m.team.settings ?? {}) } as TeamSettings;
    if (settings.defaultTemplateId && known.has(settings.defaultTemplateId)) settings.defaultTemplateId = map(settings.defaultTemplateId)!;
    await tx.insert(teams).values({
      id: teamId, name: String(m.team.name ?? 'Imported team').trim().slice(0, 80) || 'Imported team',
      description: String(m.team.description ?? '').slice(0, 500), settings, photoKey, createdBy: importer.id,
    });
    const roles = new Map<string, TeamRole>();
    for (const mem of list(m.members)) {
      const id = person(mem.userId);
      if (id) roles.set(id, mem.role === 'admin' ? 'admin' : mem.role === 'viewer' ? 'viewer' : 'member');
    }
    roles.set(importer.id, 'admin');
    if (roles.size) await tx.insert(teamMembers).values([...roles].map(([userId, role]) => ({ teamId, userId, role })));

    const put = async (table: PgTable, rows: Row[]) => {
      const revived = rows.map(r => revive(table, r));
      for (let i = 0; i < revived.length; i += 200) await tx.insert(table).values(revived.slice(i, i + 200) as never);
    };
    await put(templates, tbl.templates.map(r => ({ ...r, id: map(r.id), teamId })));
    await put(boards, tbl.boards.map(r => ({
      ...r, id: map(r.id), teamId, createdBy: person(r.createdBy),
      // private boards get a new private link; their passwords stay behind (an admin can set a new one)
      shareToken: r.private ? newToken(18) : null, passwordHash: null, linkVersion: 0, passwordVersion: 0,
    })));
    await put(columns, tbl.columns.map(r => ({ ...r, id: map(r.id), boardId: map(r.boardId) })));
    // group heads before the cards under them (a card's parent is another card)
    const cardRows = tbl.cards.map(r => ({
      ...r, id: map(r.id), boardId: map(r.boardId), columnId: map(r.columnId), parentId: map(r.parentId),
      authorId: r.anonymous ? null : person(r.authorId), carriedFromId: map(r.carriedFromId),
      carriedToBoardId: map(r.carriedToBoardId),
    }));
    await put(cards, cardRows);
    await put(replies, tbl.replies.map(r => ({
      ...r, id: map(r.id), boardId: map(r.boardId), cardId: map(r.cardId), parentId: map(r.parentId), authorId: person(r.authorId),
    })));
    await put(attachments, tbl.attachments.map(r => ({
      ...r, id: map(r.id), boardId: map(r.boardId), cardId: map(r.cardId), replyId: map(r.replyId), uploaderId: person(r.uploaderId),
      storageKey: typeof r.storageKey === 'string' ? keys.get(r.storageKey) ?? null : null,
      thumbKey: typeof r.thumbKey === 'string' ? keys.get(r.thumbKey) ?? null : null,
    })));
    // likes and reactions from people (one each per person, so duplicates from merged people are dropped)
    const seenVotes = new Set<string>();
    await put(votes, tbl.votes.flatMap(r => {
      const userId = person(r.userId), cardId = map(r.cardId);
      if (!userId || !cardId || seenVotes.has(`${cardId}|${userId}`)) return [];
      seenVotes.add(`${cardId}|${userId}`);
      return [{ ...r, boardId: map(r.boardId), cardId, userId }];
    }));
    const seenReactions = new Set<string>();
    await put(reactions, tbl.reactions.flatMap(r => {
      const userId = person(r.userId), targetId = map(r.targetId);
      const k = `${r.targetType}|${targetId}|${userId}|${r.emoji}`;
      if (!userId || !targetId || seenReactions.has(k)) return [];
      seenReactions.add(k);
      return [{ ...r, id: map(r.id), boardId: map(r.boardId), targetId, userId }];
    }));
    await put(actionItems, tbl.actionItems.map(r => ({
      ...r, id: map(r.id), teamId, boardId: map(r.boardId), cardId: map(r.cardId), ownerId: person(r.ownerId), createdBy: person(r.createdBy),
    })));

    // files last, so a bad file stops the import before anything is saved
    let stored = 0;
    const wanted = new Map(files.map(f => [`files/${f.key}`, f]));
    for await (const e of readArchive(path)) {
      const f = wanted.get(e.name);
      const key = f && keys.get(f.key);
      if (!f || !key) continue;
      await ctx.storage.put(key, e.data, typeof f.mime === 'string' ? f.mime : 'application/octet-stream');
      stored++;
    }
    return { teamId, boards: tbl.boards.length, people: created, files: stored };
  });
}
