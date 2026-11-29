import { and, eq, isNull, notInArray, or, sql } from 'drizzle-orm';
import {
  canArrangeBoard, canFacilitate, canMarkBoard, canVoteBoard, canWriteBoard, type BoardAccess, type BoardPermissions, type TeamRole,
} from '@retro/shared';
import type { Db } from '../db';
import { actionItems, boardAccess, boards, cards, columns, replies, teamMembers, teams, type Board, type Team, type User } from '../db/schema';
import { HttpError, forbidden, notFound } from './http';
import { requireOpen } from './team-lock';

/** Action items that aren't from a private board (those stay on it) */
export function notFromPrivate() {
  return or(isNull(actionItems.boardId), notInArray(actionItems.boardId, sql`(select ${boards.id} from ${boards} where ${boards.private})`));
}

const RANK: Record<TeamRole, number> = { viewer: 1, member: 2, admin: 3 };

export function atLeast(role: TeamRole | null, min: TeamRole): boolean {
  return !!role && RANK[role] >= RANK[min];
}

/** Instance admins act as team admins everywhere. */
export async function teamRole(db: Db, user: User, teamId: string): Promise<TeamRole | null> {
  // Guests (no-sign-in mode) are on a team like anyone else: by making it (its admin) or by an invite link.
  // Knowing or guessing a team's id gets them nowhere.
  if (user.role === 'admin') return 'admin';
  const [m] = await db
    .select({ role: teamMembers.role })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, user.id)))
    .limit(1);
  return m?.role ?? null;
}

/**
 * The team, if this person may use it. A team with a password also needs this browser to have unlocked it
 * (`skipPassword` is for the routes that do the unlocking, and the photo shown on the prompt).
 */
export async function requireTeam(
  db: Db, user: User, teamId: string, min: TeamRole = 'viewer', opts: { skipPassword?: boolean } = {},
): Promise<{ team: Team; role: TeamRole }> {
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId)).limit(1);
  if (!team) throw notFound('Team');
  const role = await teamRole(db, user, teamId);
  if (!role) throw notFound('Team');
  if (!opts.skipPassword) requireOpen(team, user);
  if (!atLeast(role, min)) throw forbidden(`Team ${min}s only`);
  return { team, role };
}

export interface BoardContext {
  board: Board;
  role: TeamRole;
  access: BoardAccess;
  permissions: BoardPermissions;
}

export function boardPermissions(board: Board, role: TeamRole, userId: string): { access: BoardAccess; permissions: BoardPermissions } {
  const access: BoardAccess = {
    role,
    isCreator: board.createdBy === userId,
    status: board.status,
    locked: !!board.settings.locked,
  };
  return {
    access,
    permissions: {
      role,
      canWrite: canWriteBoard(access),
      canVote: canVoteBoard(access),
      canFacilitate: canFacilitate(access),
      canArrange: canArrangeBoard(access),
      canMark: canMarkBoard(access),
    },
  };
}

export type BoardNeed = 'read' | 'write' | 'vote' | 'arrange' | 'mark' | 'facilitate' | 'admin';

/**
 * Is this person in a private board: its creator, or someone who opened its current link? Only they see it in
 * lists, search and exports, or open it at all; being a team admin isn't enough.
 */
export async function inPrivateBoard(db: Db, user: User, board: Pick<Board, 'id' | 'createdBy' | 'linkVersion'>): Promise<boolean> {
  if (board.createdBy === user.id) return true;
  const [row] = await db.select({ v: boardAccess.linkVersion }).from(boardAccess)
    .where(and(eq(boardAccess.boardId, board.id), eq(boardAccess.userId, user.id))).limit(1);
  return row?.v === board.linkVersion;
}

/** The boards this person may see listed: every board that isn't private, and the private ones they're in */
export function boardsVisibleTo(user: User) {
  return or(
    eq(boards.private, false),
    eq(boards.createdBy, user.id),
    sql`exists (select 1 from ${boardAccess} where ${boardAccess.boardId} = ${boards.id} and ${boardAccess.userId} = ${user.id} and ${boardAccess.linkVersion} = ${boards.linkVersion})`,
  );
}

/**
 * How this person gets into a private board, or why not. Hidden boards answer "not found" to anyone without a way
 * in, so their existence doesn't leak. The board's own password is asked of everyone but its creator.
 */
async function privateEntry(db: Db, user: User, board: Board, role: TeamRole | null): Promise<{ role: TeamRole; viaLink: boolean }> {
  const [row] = await db.select().from(boardAccess)
    .where(and(eq(boardAccess.boardId, board.id), eq(boardAccess.userId, user.id))).limit(1);
  // the link's people keep the board's history too (an archived private board has no link of its own)
  const viaLink = row?.linkVersion === board.linkVersion;
  const insider = board.createdBy === user.id;
  if (!insider && !viaLink) throw notFound('Board');
  if (board.passwordHash && board.createdBy !== user.id && row?.passwordVersion !== board.passwordVersion) {
    throw new HttpError(423, 'This board has a password', { lockedBoard: { id: board.id, name: board.title } });
  }
  // someone from outside the team who came by the link takes part like a member
  return { role: role ?? 'member', viaLink: viaLink && !insider };
}

export async function requireBoard(db: Db, user: User, boardId: string, need: BoardNeed = 'read'): Promise<BoardContext> {
  const [board] = await db.select().from(boards).where(eq(boards.id, boardId)).limit(1);
  if (!board) throw notFound('Board');
  let role = await teamRole(db, user, board.teamId);
  let viaLink = false;
  if (board.private) ({ role, viaLink } = await privateEntry(db, user, board, role));
  if (!role) throw notFound('Board');
  // the link stands in for the team's password: the board's own is the one that guards it
  if (!viaLink) {
    const [lock] = await db.select({
      id: teams.id, name: teams.name, passwordHash: teams.passwordHash, passwordVersion: teams.passwordVersion, ownerKeyHash: teams.ownerKeyHash,
    }).from(teams).where(eq(teams.id, board.teamId)).limit(1);
    if (lock) requireOpen(lock, user);
  }
  const { access, permissions } = boardPermissions(board, role, user.id);
  const ok =
    need === 'read' ||
    (need === 'write' && permissions.canWrite) ||
    (need === 'vote' && permissions.canVote) ||
    (need === 'arrange' && permissions.canArrange) ||
    (need === 'mark' && permissions.canMark) ||
    (need === 'facilitate' && permissions.canFacilitate) ||
    (need === 'admin' && role === 'admin');
  if (!ok) {
    if (board.status !== 'open' && need !== 'facilitate' && need !== 'admin') throw forbidden('This board is closed');
    if (board.settings.locked && need === 'write') throw forbidden('This board is locked');
    throw forbidden();
  }
  return { board, role, access, permissions };
}

export async function boardIdForColumn(db: Db, columnId: string): Promise<string> {
  const [c] = await db.select({ boardId: columns.boardId }).from(columns).where(eq(columns.id, columnId)).limit(1);
  if (!c) throw notFound('Column');
  return c.boardId;
}

export async function loadCard(db: Db, cardId: string) {
  const [c] = await db.select().from(cards).where(eq(cards.id, cardId)).limit(1);
  if (!c) throw notFound('Card');
  return c;
}

export async function loadReply(db: Db, replyId: string) {
  const [r] = await db.select().from(replies).where(eq(replies.id, replyId)).limit(1);
  if (!r) throw notFound('Reply');
  return r;
}

/** Authors edit their own things; facilitators edit anything on their board. */
export function canEditOwn(ctx: BoardContext, authorId: string | null, userId: string): boolean {
  return ctx.permissions.canFacilitate || (!!authorId && authorId === userId);
}
