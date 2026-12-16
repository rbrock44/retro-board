import { describe, expect, it } from 'vitest';
import type { AttachmentDto, BoardDto, BoardEvent, BoardStateDto, CardDto, GifResultDto, TeamDto } from '@retro/shared';
import { DemoBackend } from './demo-backend';
import { DEMO_ME, seedDemo } from './demo-data';

function backend() {
  let changes = 0;
  const b = new DemoBackend(seedDemo(), () => changes++);
  return { b, changes: () => changes };
}

describe('demo backend', () => {
  it('serves the sample teams and a live board', async () => {
    const { b } = backend();
    const teams = (await b.handle('GET', '/api/teams')) as TeamDto[];
    expect(teams.map(t => t.name)).toEqual(['Corn Belt Platform', 'Des Moines Design Crew']);
    const state = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    expect(state.columns.map(c => c.title)).toEqual(['Went Well', 'To Improve', 'Action Ideas']);
    expect(state.permissions.canFacilitate).toBe(true);
    expect(state.cards.some(c => c.carriedFrom?.boardTitle.endsWith(' · Sprint 41'))).toBe(true);
    expect(state.cards.find(c => c.groupTitle === 'Test reliability')).toBeTruthy();
  });

  it('searches its own GIF library and posts a card with text and a GIF together', async () => {
    const { b } = backend();
    expect(((await b.handle('GET', '/api/auth/config')) as { gifSearch: string }).gifSearch).toBe('demo');
    const all = (await b.handle('GET', '/api/gifs?q=')) as GifResultDto[];
    expect(all.length).toBeGreaterThan(10);
    const ship = (await b.handle('GET', '/api/gifs?q=ship%20it')) as GifResultDto[];
    expect(ship.map(g => g.title)).toEqual(['Ship it']);
    expect(await b.handle('GET', '/api/gifs?q=zzzz')).toEqual([]);

    const a = (await b.handle('POST', '/api/boards/b-s42/attachments/gif', { url: ship[0].url, previewUrl: ship[0].previewUrl, title: ship[0].title })) as AttachmentDto;
    expect(a).toMatchObject({ kind: 'gif', url: ship[0].url });
    await expect(b.handle('POST', '/api/boards/b-s42/attachments/gif', { url: 'https://evil.example/x.gif' })).rejects.toThrow();

    const state = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    const card = (await b.handle('POST', '/api/boards/b-s42/cards', { columnId: state.columns[1].id, body: 'Deploys are boring now', attachmentIds: [a.id] })) as CardDto;
    expect(card.body).toBe('Deploys are boring now');
    expect(card.attachments.map(x => x.id)).toEqual([a.id]);
    // and the seed shows text with GIFs in cards and replies
    expect(state.cards.some(c => c.body && c.attachments.some(x => x.kind === 'gif'))).toBe(true);
    expect(state.cards.some(c => c.replies.some(r => r.attachments.some(x => x.kind === 'gif')))).toBe(true);
  });

  it('lets you like a card once and unlike it, like the server', async () => {
    const { b } = backend();
    const likesOf = async (id: string) => ((await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto).cards.find(c => c.id === id)!;
    const state = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    const fresh = state.cards.find(c => !c.liked && !c.parentId)!;
    await b.handle('POST', `/api/cards/${fresh.id}/vote`);
    await b.handle('POST', `/api/cards/${fresh.id}/vote`);
    expect(await likesOf(fresh.id)).toMatchObject({ likes: fresh.likes + 1, liked: true });
    await b.handle('DELETE', `/api/cards/${fresh.id}/vote`);
    expect(await likesOf(fresh.id)).toMatchObject({ likes: fresh.likes, liked: false });
    expect(state.board.settings).toEqual({ allowAnonymous: true, locked: false, theme: null, cardColors: 'person', featuresOff: [] });
  });

  it("treats 👍 on a card as its like, and turns a saved demo's 👍 reactions into likes", async () => {
    const seed = seedDemo();
    const old = seed.cards.find(c => c.boardId === 'b-s42' && !c.parentId)!;
    const someone = seed.users.find(u => u.id !== DEMO_ME && !seed.votes.some(v => v.cardId === old.id && v.userId === u.id))!;
    seed.reactions = seed.reactions.filter(r => r.targetId !== old.id);
    seed.reactions.push({ boardId: 'b-s42', targetType: 'card', targetId: old.id, userId: someone.id, emoji: '👍' });
    const before = seed.votes.filter(v => v.cardId === old.id).length;
    const b = new DemoBackend(seed, () => {});
    const cardOf = async (id: string) => ((await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto).cards.find(c => c.id === id)!;
    expect(await cardOf(old.id)).toMatchObject({ likes: before + 1, reactions: [] });

    const fresh = ((await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto).cards.find(c => !c.liked && !c.parentId)!;
    expect(await b.handle('POST', '/api/reactions', { targetType: 'card', targetId: fresh.id, emoji: '👍' })).toEqual({ active: true });
    expect(await cardOf(fresh.id)).toMatchObject({ likes: fresh.likes + 1, liked: true });
    expect(await b.handle('POST', '/api/reactions', { targetType: 'card', targetId: fresh.id, emoji: '👍' })).toEqual({ active: false });
    expect(await cardOf(fresh.id)).toMatchObject({ likes: fresh.likes, liked: false });
  });

  it('adds cards, plays events back to the board, and reports changes', async () => {
    const { b, changes } = backend();
    const events: BoardEvent[] = [];
    const off = b.subscribe('b-s42', { onEvent: e => events.push(e), onTyping: () => {} });
    const state = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    const card = (await b.handle('POST', '/api/boards/b-s42/cards', { columnId: state.columns[1].id, body: 'hello' })) as CardDto;
    expect(card).toMatchObject({ body: 'hello', mine: true });
    expect(events.some(e => e.type === 'card.upsert' && e.card.id === card.id)).toBe(true);
    expect(changes()).toBeGreaterThan(0);
    off();
  });

  it('moves the cards of a deleted column to another column, like the server', async () => {
    const { b } = backend();
    const live = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    const [from, to] = live.columns;
    const moving = live.cards.filter(c => c.columnId === from.id).map(c => c.id).sort();
    await b.handle('DELETE', `/api/columns/${from.id}?moveTo=${to.id}`);
    const after = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    expect(after.columns.map(c => c.id)).not.toContain(from.id);
    expect(after.cards.filter(c => moving.includes(c.id)).every(c => c.columnId === to.id)).toBe(true);
    expect(after.cards.length).toBe(live.cards.length);
  });

  it('locks a team behind a password, like the server, but never for the browser that set it', async () => {
    const { b } = backend();
    const set = (await b.handle('PUT', '/api/teams/t-platform/password', { password: 'sprint' })) as TeamDto;
    expect(set.password).toEqual({ set: true, unlocked: true, owner: true });
    expect(((await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto).board.id).toBe('b-s42');
    // another browser: same data, none of this one's keys
    const other = new DemoBackend({ ...structuredClone(b['state']), locks: undefined }, () => {});
    await expect(other.handle('GET', '/api/boards/b-s42')).rejects.toMatchObject({ status: 423, data: { lockedTeam: { id: 't-platform' } } });
    await expect(other.handle('POST', '/api/teams/t-platform/unlock', { password: 'nope' })).rejects.toMatchObject({ status: 400 });
    await other.handle('POST', '/api/teams/t-platform/unlock', { password: 'sprint' });
    expect(((await other.handle('GET', '/api/boards/b-s42')) as BoardStateDto).board.id).toBe('b-s42');
    await expect(other.handle('PUT', '/api/teams/t-platform/password', { password: 'other' })).rejects.toMatchObject({ status: 400 });
  });

  it('moves cards out of the Carried Over column of an old saved demo into the columns they came from', async () => {
    // a demo saved before the change: the live board's carried cards sat in their own column
    const state = seedDemo();
    const carriedCol = { id: 'col-carried', boardId: 'b-s42', title: 'Carried Over', color: '#8b5cf6', description: '', position: 'Zz' };
    state.columns.push(carriedCol as typeof state.columns[number]);
    const carried = state.cards.filter(c => c.boardId === 'b-s42' && c.carriedFromId);
    const homes = new Map(carried.map(c => [c.id, c.columnId]));
    for (const c of carried) c.columnId = carriedCol.id;

    const b = new DemoBackend(state, () => {});
    const live = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    expect(live.columns.map(c => c.title)).toEqual(['Went Well', 'To Improve', 'Action Ideas']);
    for (const c of carried) {
      const inCol = live.cards.filter(x => x.columnId === homes.get(c.id) && !x.parentId).sort((x, y) => x.position.localeCompare(y.position));
      expect(inCol[0].id).toBe(c.id);
    }
  });

  it('carries marked cards into the next retro once', async () => {
    const { b } = backend();
    const live = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    const target = live.cards.find(c => !c.carriedFrom)!;
    await b.handle('PATCH', `/api/cards/${target.id}`, { status: 'carry_over' });
    const next = (await b.handle('POST', '/api/teams/t-platform/boards', { title: 'Sprint 43 retro' })) as BoardDto;
    const s = (await b.handle('GET', `/api/boards/${next.id}`)) as BoardStateDto;
    // same template, so the card goes back into its own column; no "Carried Over" column
    expect(s.columns.map(c => c.title)).not.toContain('Carried Over');
    expect(s.cards.map(c => c.body)).toEqual([target.body]);
    const from = live.columns.find(c => c.id === target.columnId)!.title;
    expect(s.columns.find(c => c.id === s.cards[0].columnId)!.title).toBe(from);
    const again = (await b.handle('POST', '/api/teams/t-platform/boards', { title: 'Sprint 44 retro' })) as BoardDto;
    expect(((await b.handle('GET', `/api/boards/${again.id}`)) as BoardStateDto).cards).toEqual([]);
  });

  it('saves the board to history and starts a fresh one with the carried cards', async () => {
    const { b } = backend();
    const events: BoardEvent[] = [];
    b.subscribe('b-s42', { onEvent: e => events.push(e), onTyping: () => {} });
    const live = (await b.handle('GET', '/api/boards/b-s42')) as BoardStateDto;
    const target = live.cards.find(c => !c.carriedFrom && !c.parentId && live.columns.find(col => col.id === c.columnId)?.title === 'To Improve')!;
    await b.handle('PATCH', `/api/cards/${target.id}`, { status: 'carry_over' });

    const r = (await b.handle('POST', '/api/boards/b-s42/archive', { name: 'Sprint 42', date: '2026-11-24' })) as { saved: BoardDto; board: BoardDto };
    expect(r.saved).toMatchObject({ title: '2026-11-24 · Sprint 42', status: 'archived' });
    expect(events.some(e => e.type === 'board.next' && e.boardId === r.board.id)).toBe(true);

    const next = (await b.handle('GET', `/api/boards/${r.board.id}`)) as BoardStateDto;
    expect(next.columns.map(c => c.title)).toEqual(['Went Well', 'To Improve', 'Action Ideas']);
    expect(next.cards.map(c => c.body)).toEqual([target.body]);
    expect(next.columns.find(c => c.id === next.cards[0].columnId)?.title).toBe('To Improve');

    // opening the team now lands on the fresh board
    expect(await b.handle('POST', '/api/teams/t-platform/current')).toEqual({ boardId: r.board.id });
  });

  it('refuses writes on an archived board', async () => {
    const { b } = backend();
    const past = (await b.handle('GET', '/api/boards/b-s41')) as BoardStateDto;
    await expect(b.handle('POST', '/api/boards/b-s41/cards', { columnId: past.columns[0].id, body: 'late' })).rejects.toThrow(/archived/);
  });

  it('lets you switch to another person', async () => {
    const { b } = backend();
    const me = (await b.handle('POST', '/api/auth/guest/claim', { userId: 'u-alex' })) as { name: string };
    expect(me.name).toBe('John Wayne');
    expect(b.state.meId).not.toBe(DEMO_ME);
  });

  it('exports markdown without a server', () => {
    const { b } = backend();
    const file = b.exportBoard('b-s42', 'md');
    expect(file.name).toBe('current.md');
    expect(file.text).toContain('## Went Well');
  });
});
