import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_VERSION } from '@retro/shared';
import { Client, makeApp, signUp, type TestApp } from './helpers';

let t: TestApp;
let github: Server | null = null;
afterEach(async () => {
  await t?.close();
  await new Promise<void>(done => (github ? github.close(() => done()) : done()));
  github = null;
});

/** A stand-in for GitHub's "latest release" endpoint, counting how often it's asked */
async function fakeGitHub(status: number, body: unknown) {
  const seen = { requests: 0 };
  github = createServer((_req, res) => {
    seen.requests++;
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>(done => github!.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(github!.address() as AddressInfo).port}/latest`, seen };
}

describe('updates (Admin > Customize > Updates)', () => {
  it('are off from the start, and asking for the status asks nobody', async () => {
    const gh = await fakeGitHub(200, { tag_name: 'v99.0.0' });
    t = await makeApp({ env: { UPDATE_CHECK_URL: gh.url } });
    const admin = await signUp(t.app);
    expect((await admin.client.get('/api/admin/settings')).body.settings.updateCheck).toBe(false);
    const status = (await admin.client.get('/api/admin/updates')).body;
    expect(status).toMatchObject({ current: APP_VERSION, latest: null, available: false, checkedAt: null });
    expect(gh.seen.requests).toBe(0);
  });

  it('Check for Updates finds a newer release, with its notes', async () => {
    const gh = await fakeGitHub(200, { tag_name: 'v99.1.0', html_url: 'https://github.com/x/y/releases/tag/v99.1.0', body: '## New\n- things' });
    t = await makeApp({ env: { UPDATE_CHECK_URL: gh.url } });
    const admin = await signUp(t.app);
    const res = await admin.client.post('/api/admin/updates/check');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ available: true, error: null, latest: { version: '99.1.0', notes: '## New\n- things' } });
    // remembered: the status now says so without asking again
    expect((await admin.client.get('/api/admin/updates')).body.latest.version).toBe('99.1.0');
    expect(gh.seen.requests).toBe(1);
  });

  it('says plainly when there is nothing newer, or no release yet', async () => {
    let gh = await fakeGitHub(200, { tag_name: `v${APP_VERSION}` });
    t = await makeApp({ env: { UPDATE_CHECK_URL: gh.url } });
    let admin = await signUp(t.app);
    expect((await admin.client.post('/api/admin/updates/check')).body).toMatchObject({ available: false, error: null });
    await t.close(); await new Promise<void>(done => github!.close(() => done()));

    gh = await fakeGitHub(404, { message: 'Not Found' });
    t = await makeApp({ env: { UPDATE_CHECK_URL: gh.url } });
    admin = await signUp(t.app);
    expect((await admin.client.post('/api/admin/updates/check')).body).toMatchObject({ available: false, error: 'No versions have been released yet.' });
  });

  it('turning the daily check on looks right away', async () => {
    const gh = await fakeGitHub(200, { tag_name: 'v99.0.0' });
    t = await makeApp({ env: { UPDATE_CHECK_URL: gh.url } });
    const admin = await signUp(t.app);
    await admin.client.patch('/api/admin/settings', { updateCheck: true });
    for (let i = 0; i < 50 && gh.seen.requests === 0; i++) await new Promise(r => setTimeout(r, 20));
    expect(gh.seen.requests).toBe(1);
  });

  it('is for site admins only', async () => {
    t = await makeApp();
    await signUp(t.app);
    const someone = await signUp(t.app);
    expect((await someone.client.get('/api/admin/updates')).status).toBe(403);
    expect((await someone.client.post('/api/admin/updates/check')).status).toBe(403);
  });
});
