import { afterEach, describe, expect, it } from 'vitest';
import type { ActionItemDto } from '@retro/shared';
import { addMember, makeApp, teamWithBoard, type TestApp } from './helpers';

let t: TestApp;
afterEach(async () => t?.close());

describe('action item details', () => {
  it('keeps a description and a dated progress log, in the order things happened', async () => {
    t = await makeApp();
    const { owner, team } = await teamWithBoard(t.app);
    const member = await addMember(t.app, owner.client, team.id, 'member', 'Greg');
    const a = (await owner.client.post(`/api/teams/${team.id}/actions`, { title: 'Stub the payments sandbox' })).body as ActionItemDto;
    expect(a).toMatchObject({ description: null, progress: [] });

    const described = (await member.client.patch(`/api/actions/${a.id}`, { description: 'CI stops calling the real sandbox' })).body as ActionItemDto;
    expect(described.description).toBe('CI stops calling the real sandbox');

    await member.client.post(`/api/actions/${a.id}/progress`, { body: 'Wired it into CI', doneOn: '2026-11-28' });
    const logged = (await member.client.post(`/api/actions/${a.id}/progress`, { body: 'Drafted the stub', doneOn: '2026-11-26' })).body as ActionItemDto;
    expect(logged.progress.map(p => [p.doneOn, p.body, p.author?.name])).toEqual([
      ['2026-11-26', 'Drafted the stub', 'Greg'],
      ['2026-11-28', 'Wired it into CI', 'Greg'],
    ]);
    expect((await member.client.post(`/api/actions/${a.id}/progress`, { body: '  ' })).status).toBe(400);

    // only whoever wrote an entry (or a team admin) takes it out
    const other = await addMember(t.app, owner.client, team.id, 'member', 'Sam');
    expect((await other.client.del(`/api/actions/${a.id}/progress/${logged.progress[0].id}`)).status).toBe(403);
    const after = (await member.client.del(`/api/actions/${a.id}/progress/${logged.progress[0].id}`)).body as ActionItemDto;
    expect(after.progress.map(p => p.body)).toEqual(['Wired it into CI']);

    const done = (await member.client.patch(`/api/actions/${a.id}`, { status: 'done' })).body as ActionItemDto;
    expect(done).toMatchObject({ status: 'done', description: 'CI stops calling the real sandbox' });
    expect(done.progress).toHaveLength(1);
  });
});
