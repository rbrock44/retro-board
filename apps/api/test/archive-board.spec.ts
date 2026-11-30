import { afterEach, describe, expect, it } from 'vitest';
import type { BoardStateDto, BoardSummaryDto } from '@retro/shared';
import { addMember, makeApp, teamWithBoard, type TestApp } from './helpers';

let t: TestApp;
afterEach(async () => t?.close());

describe('saving a board and the current board', () => {
  it("starts the fresh board with the team's columns for new boards, once the team picked some", async () => {
    t = await makeApp();
    const { owner, team, board } = await teamWithBoard(t.app);
    const titles = async (id: string) => ((await owner.client.get(`/api/boards/${id}`)).body as BoardStateDto).columns.map(c => c.title);
    // no pick: the same columns carry on
    const same = (await owner.client.post(`/api/boards/${board.id}/archive`, {})).body.board;
    expect(await titles(same.id)).toEqual(await titles(board.id));
    // picked: the fresh board follows it
    await owner.client.patch(`/api/teams/${team.id}`, { settings: { defaultTemplateId: 'mad-sad-glad' } });
    const next = (await owner.client.post(`/api/boards/${same.id}/archive`, {})).body.board;
    expect(await titles(next.id)).toEqual(['Mad', 'Sad', 'Glad']);
    // unless the facilitator keeps these columns
    const kept = (await owner.client.post(`/api/boards/${next.id}/archive`, { keepColumns: true })).body.board;
    expect(await titles(kept.id)).toEqual(['Mad', 'Sad', 'Glad']);
    await owner.client.patch(`/api/teams/${team.id}`, { settings: { defaultTemplateId: 'start-stop-continue' } });
    const kept2 = (await owner.client.post(`/api/boards/${kept.id}/archive`, { keepColumns: true })).body.board;
    expect(await titles(kept2.id)).toEqual(['Mad', 'Sad', 'Glad']);
  });

  it('keeps action items done during a board on it until it is archived; the fresh board starts with the open ones', async () => {
    t = await makeApp();
    const { owner, team, board } = await teamWithBoard(t.app);
    // made on the team page, not this board
    const a = (await owner.client.post(`/api/teams/${team.id}/actions`, { title: 'follow up' })).body;
    await owner.client.patch(`/api/actions/${a.id}`, { status: 'done' });
    const titles = async (id: string) => ((await owner.client.get(`/api/boards/${id}`)).body as BoardStateDto).actions.map(x => x.title);
    expect(await titles(board.id)).toContain('follow up');

    const next = (await owner.client.post(`/api/boards/${board.id}/archive`, {})).body.board;
    expect(await titles(next.id)).not.toContain('follow up');
    expect(await titles(board.id)).toContain('follow up');
  });

  it('files the board under the date and name, and starts a fresh one with only the carried cards', async () => {
    t = await makeApp();
    const { owner, team, board, state } = await teamWithBoard(t.app);
    const [start, stop] = state.columns;
    const keep = (await owner.client.post(`/api/boards/${board.id}/cards`, { columnId: stop.id, body: 'stop late deploys' })).body;
    await owner.client.post(`/api/boards/${board.id}/cards`, { columnId: start.id, body: 'pairing' });
    await owner.client.patch(`/api/cards/${keep.id}`, { status: 'carry_over' });

    const res = await owner.client.post(`/api/boards/${board.id}/archive`, { name: 'Sprint 1', date: '2026-11-24' });
    expect(res.status).toBe(200);
    expect(res.body.saved).toMatchObject({ id: board.id, title: '2026-11-24 · Sprint 1', status: 'archived' });
    expect(res.body.board).toMatchObject({ title: 'Current', status: 'open' });

    const next = (await owner.client.get(`/api/boards/${res.body.board.id}`)).body as BoardStateDto;
    // same columns, no "Carried over" column needed: the card goes back into the column it came from
    expect(next.columns.map(c => c.title)).toEqual(state.columns.map((c: { title: string }) => c.title));
    expect(next.cards).toHaveLength(1);
    expect(next.cards[0]).toMatchObject({ body: 'stop late deploys', columnId: next.columns[1].id, status: 'none' });
    expect(next.cards[0].carriedFrom).toMatchObject({ boardId: board.id, boardTitle: '2026-11-24 · Sprint 1' });

    // the old board is in the history, read-only
    const history = (await owner.client.get(`/api/teams/${team.id}/boards`)).body as BoardSummaryDto[];
    expect(history.map(b => [b.title, b.status])).toEqual(expect.arrayContaining([['2026-11-24 · Sprint 1', 'archived'], ['Current', 'open']]));
    expect((await owner.client.post(`/api/boards/${board.id}/cards`, { columnId: start.id, body: 'late' })).status).toBe(403);
    expect((await owner.client.post(`/api/boards/${board.id}/archive`, {})).status).toBe(400);
  });

  it('puts carried cards in their own column on a new board, and in "Carried Over" only when that column is gone', async () => {
    t = await makeApp();
    const { owner, team, board, state } = await teamWithBoard(t.app);
    const stop = state.columns.find((c: { title: string }) => c.title === 'Stop')!;
    const card = (await owner.client.post(`/api/boards/${board.id}/cards`, { columnId: stop.id, body: 'late deploys' })).body;
    await owner.client.patch(`/api/cards/${card.id}`, { status: 'carry_over' });
    await owner.client.patch(`/api/boards/${board.id}`, { status: 'archived' });

    // a board without a "Stop" column: the card waits in "Carried Over"
    const b2 = (await owner.client.post(`/api/teams/${team.id}/boards`, { title: 'Sprint 2', templateId: 'went-well' })).body;
    const s2 = (await owner.client.get(`/api/boards/${b2.id}`)).body as BoardStateDto;
    expect(s2.columns[0].title).toBe('Carried Over');
    expect(s2.cards[0].columnId).toBe(s2.columns[0].id);

    // carried again onto a board that has "Stop": it goes home, no "Carried Over" column
    await owner.client.patch(`/api/cards/${s2.cards[0].id}`, { status: 'carry_over' });
    await owner.client.patch(`/api/boards/${b2.id}`, { status: 'archived' });
    const b3 = (await owner.client.post(`/api/teams/${team.id}/boards`, { title: 'Sprint 3', templateId: 'start-stop-continue' })).body;
    const s3 = (await owner.client.get(`/api/boards/${b3.id}`)).body as BoardStateDto;
    expect(s3.columns.map(c => c.title)).not.toContain('Carried Over');
    expect(s3.cards).toHaveLength(1);
    expect(s3.cards[0]).toMatchObject({ body: 'late deploys', columnId: s3.columns.find(c => c.title === 'Stop')!.id });
  });

  it('recognises an older lowercase "Carried over" column when saving', async () => {
    t = await makeApp();
    const { owner, board } = await teamWithBoard(t.app);
    await owner.client.post(`/api/boards/${board.id}/columns`, { title: 'Carried over', color: '#a855f7' });
    const res = await owner.client.post(`/api/boards/${board.id}/archive`, {});
    const next = (await owner.client.get(`/api/boards/${res.body.board.id}`)).body as BoardStateDto;
    expect(next.columns.map(c => c.title.toLowerCase())).not.toContain('carried over');
  });

  it('only lets facilitators save', async () => {
    t = await makeApp();
    const { owner, team, board } = await teamWithBoard(t.app);
    const member = await addMember(t.app, owner.client, team.id, 'member');
    expect((await member.client.post(`/api/boards/${board.id}/archive`, {})).status).toBe(403);
  });

  it('opens a team on its current board, making one when there is none', async () => {
    t = await makeApp();
    const { owner, team, board } = await teamWithBoard(t.app);
    expect((await owner.client.post(`/api/teams/${team.id}/current`)).body).toEqual({ boardId: board.id });

    await owner.client.patch(`/api/boards/${board.id}`, { status: 'archived' });
    const viewer = await addMember(t.app, owner.client, team.id, 'viewer');
    expect((await viewer.client.post(`/api/teams/${team.id}/current`)).body).toEqual({ boardId: null });

    const made = (await owner.client.post(`/api/teams/${team.id}/current`)).body;
    expect(made.boardId).toBeTruthy();
    expect(made.boardId).not.toBe(board.id);
    const s = (await owner.client.get(`/api/boards/${made.boardId}`)).body as BoardStateDto;
    expect(s.board.title).toBe('Current');
    expect(s.columns.length).toBeGreaterThan(0);
    // and asking again returns the same board rather than another new one
    expect((await owner.client.post(`/api/teams/${team.id}/current`)).body).toEqual({ boardId: made.boardId });
  });
});
