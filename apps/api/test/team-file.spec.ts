import { gunzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { BoardStateDto } from '@retro/shared';
import { TEAM_MANIFEST } from '../src/lib/team-transfer';
import { untar } from '../src/lib/tar';
import { Client, addMember, makeApp, multipart, signUp, teamWithBoard, type TestApp } from './helpers';

let t: TestApp;
let t2: TestApp | undefined;
afterEach(async () => { await t?.close(); await t2?.close(); t2 = undefined; });

async function post(app: TestApp['app'], cookie: string, url: string, name: string, data: Buffer, mime = 'application/gzip') {
  const { payload, contentType } = multipart('file', name, mime, data);
  const res = await app.inject({ method: 'POST', url, payload, headers: { cookie, 'x-retro-csrf': '1', 'content-type': contentType } });
  return { status: res.statusCode, body: res.json() };
}

async function manifestOf(gz: Buffer) {
  for await (const e of untar(Readable.from([gunzipSync(gz)]))) if (e.name === TEAM_MANIFEST) return JSON.parse(e.data.toString('utf8'));
  return null;
}

describe('team file: export a whole team, import it as a new team', () => {
  it('moves boards, history, people, likes, replies, actions and uploads to another site', async () => {
    t = await makeApp();
    const { owner, team, board, state } = await teamWithBoard(t.app);
    const member = await addMember(t.app, owner.client, team.id, 'member', 'Grace');
    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#00ff00' } }).png().toBuffer();
    const up = await post(t.app, member.client.cookie, `/api/boards/${board.id}/attachments`, 'green.png', png, 'image/png');
    const card = (await member.client.post(`/api/boards/${board.id}/cards`, { columnId: state.columns[0].id, body: 'ship it', attachmentIds: [up.body.id] })).body;
    expect((await owner.client.post(`/api/cards/${card.id}/vote`, {})).status).toBe(200);
    expect((await owner.client.post(`/api/cards/${card.id}/replies`, { body: 'agreed' })).status).toBe(200);
    expect((await owner.client.post(`/api/teams/${team.id}/actions`, { title: 'Write docs', boardId: board.id })).status).toBe(200);
    // an anonymous card: who wrote it never leaves the site
    await owner.client.patch(`/api/teams/${team.id}`, { settings: { allowAnonymous: true } });
    expect((await member.client.post(`/api/boards/${board.id}/cards`, { columnId: state.columns[1].id, body: 'secret', anonymous: true })).status).toBe(200);
    // and the board goes to history, so there's a past board and a current one
    expect((await owner.client.post(`/api/boards/${board.id}/archive`, {})).status).toBe(200);

    const res = await owner.client.get(`/api/teams/${team.id}/team-file`);
    expect(res.status).toBe(200);
    expect(res.raw.headers['content-disposition']).toMatch(/attachment; filename="platform-.*\.retro-team\.tar\.gz"/);
    const file = res.raw.rawPayload;
    const m = await manifestOf(file);
    expect(m.kind).toBe('team');
    expect(m.tables.boards).toHaveLength(2);
    expect(m.tables.cards.find((c: { body: string }) => c.body === 'secret').authorId).toBeNull();
    expect(JSON.stringify(m)).not.toMatch(/passwordHash|argon2/);

    // a different site: Grace already has an account there (same email); the owner doesn't
    t2 = await makeApp();
    const admin2 = await signUp(t2.app, 'Importer');
    const grace2 = new Client(t2.app);
    await grace2.post('/api/auth/signup', { email: member.email, name: 'Grace Again', password: 'correct horse battery' });
    const r = await post(t2.app, admin2.client.cookie, '/api/teams/import', 'team.tar.gz', file);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ boards: 2, people: 1, files: 1 });
    const newTeam = (await admin2.client.get(`/api/teams/${r.body.teamId}`)).body;
    expect(newTeam.name).toBe('Platform');
    // Grace is matched by email, so the team is in her list
    expect((await grace2.get(`/api/teams/${r.body.teamId}`)).status).toBe(200);

    const history = (await admin2.client.get(`/api/teams/${r.body.teamId}/boards`)).body;
    const boards = history;
    expect(boards.length).toBe(2);
    const past = boards.find((b: { status: string }) => b.status !== 'open');
    const s = (await admin2.client.get(`/api/boards/${past.id}`)).body as BoardStateDto;
    const shipped = s.cards.find(c => c.body === 'ship it')!;
    expect(shipped.author?.name).toBe('Grace Again');
    expect(shipped.replies[0]).toMatchObject({ body: 'agreed' });
    const img = await admin2.client.get(shipped.attachments[0].url);
    expect(img.status).toBe(200);
    expect((await sharp(img.raw.rawPayload).metadata()).width).toBe(64);
    expect(shipped.likes).toBe(1);
    expect(s.cards.find(c => c.body === 'secret')!.author).toBeFalsy();
    const actions = (await admin2.client.get(`/api/teams/${r.body.teamId}/actions`)).body;
    expect(JSON.stringify(actions)).toContain('Write docs');
  });

  it('imports into the same site as a copy, and only team admins can download the file', async () => {
    t = await makeApp();
    const { owner, team } = await teamWithBoard(t.app);
    const member = await addMember(t.app, owner.client, team.id, 'member');
    expect((await member.client.get(`/api/teams/${team.id}/team-file`)).status).toBe(403);
    const file = (await owner.client.get(`/api/teams/${team.id}/team-file`)).raw.rawPayload;
    const r = await post(t.app, owner.client.cookie, '/api/teams/import', 'team.tar.gz', file);
    expect(r.status).toBe(200);
    expect(r.body.teamId).not.toBe(team.id);
    expect(r.body.people).toBe(0);
    // the original is untouched
    expect((await owner.client.get(`/api/teams/${team.id}`)).body.name).toBe('Platform');
    // only site admins import: a team admin who doesn't run the site can't
    const teamAdmin = await addMember(t.app, owner.client, team.id, 'admin');
    expect((await post(t.app, teamAdmin.client.cookie, '/api/teams/import', 'team.tar.gz', file)).status).toBe(403);
    const bad = await post(t.app, owner.client.cookie, '/api/teams/import', 'x.tar.gz', Buffer.from('nope'));
    expect(bad.status).toBe(400);
  });
});
