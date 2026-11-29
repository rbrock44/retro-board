import type { ActionItemDto, BoardDto, CardDto, ColumnDto, UserDto } from './models';

/** Every change to a board is broadcast to its room as one of these. Upserts carry the whole entity. */
export type BoardEvent =
  | { type: 'board.update'; board: BoardDto }
  /** This connection no longer has access to the board (removed, new team password, signed out) */
  | { type: 'access.lost'; boardId: string }
  | { type: 'column.upsert'; column: ColumnDto }
  | { type: 'column.delete'; id: string }
  | { type: 'card.upsert'; card: CardDto }
  | { type: 'card.delete'; id: string }
  | { type: 'action.upsert'; action: ActionItemDto }
  | { type: 'action.delete'; id: string }
  /** Who has the board open (who's only watching is worked out from the cards: no named card on the board yet) */
  | { type: 'presence'; users: UserDto[] }
  /** The board was archived to history and a fresh one started; everyone on it moves to the new one */
  | { type: 'board.next'; boardId: string; savedTitle: string };

export const SOCKET_EVENTS = {
  join: 'board:join',
  leave: 'board:leave',
  event: 'board:event',
  typing: 'board:typing',
} as const;
