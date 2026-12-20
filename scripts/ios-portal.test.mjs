import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { buildIosPortal } from './build-ios-portal.mjs';

const munet = 'https://portal.mumur.net';
const rin = 'https://portal.naominet.live';
const otogame = 'https://u.otogame.net';
const score = { musicId: 100, level: 3, scoreMax: 1_009_000 };
let directory;
let script;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'machun-ios-portal-'));
  await buildIosPortal(directory);
  script = await readFile(join(directory, 'portal-adapter.js'), 'utf8');
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function portal(origin, storageEntries, routes) {
  const storage = new Map(Object.entries(storageEntries));
  const events = new EventTarget();
  const fetch = vi.fn(async (input, options) => {
    const endpoint = new URL(input);
    const reply = routes[endpoint.pathname];
    if (reply === undefined) throw new Error('Unexpected portal request');
    return typeof reply === 'function' ? reply(endpoint, options) : Response.json(reply);
  });
  const context = {
    location: new URL(origin),
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    fetch, URL, URLSearchParams, atob, TextDecoder, TextEncoder, crypto: globalThis.crypto, AbortController, setTimeout, clearTimeout,
  };
  runInNewContext(script, context);
  return { adapter: context.machunPortal, fetch };
}

it('exposes the adapter only on approved portal origins and validates the selected source', async () => {
  expect(portal('https://example.com', {}, {}).adapter).toBeUndefined();
  const { adapter, fetch } = portal(munet, {}, {});
  await expect(adapter.run('rin', 'identify', null)).resolves.toMatchObject({ ok: false, code: 'AUTH_REQUIRED' });
  await expect(adapter.run('munet', 'scores', null)).resolves.toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
  expect(fetch).not.toHaveBeenCalled();
});

it('identifies MuNET and uses the current V3 export from the bundled portal script', async () => {
  const subject = Buffer.from(JSON.stringify({ sub: '42' })).toString('base64url');
  const token = `header.${subject}.signature`;
  const badRequest = () => new Response(null, { status: 400 });
  const { adapter, fetch } = portal(munet, {
    token, refreshToken: 'private-refresh', environmentKey: 'test-env',
  }, {
    '/api/v3/UserHome': { user: { username: 'Player' } },
    '/api/v2/game/chu3/export': badRequest,
    '/api/v3/chu3/FullDataTransfer/ExportJson': (url, request) => {
      const headers = new Headers(request.headers);
      if (url.href !== 'https://apidashboard3-cf.mumur.net/api/v3/chu3/FullDataTransfer/ExportJson'
        || request.method !== 'GET' || request.body != null || request.referrerPolicy !== 'no-referrer'
        || headers.get('Authorization') !== `Bearer ${token}` || headers.get('X-Env-Key') !== 'test-env') {
        return badRequest();
      }
      return Response.json({ gameId: 'SDHD', userMusicDetailList: [score] });
    },
  });
  const bound = await adapter.run('munet', 'identify', null);
  expect(bound).toEqual({ ok: true, value: { id: '42', label: 'Player' } });
  await expect(adapter.run('munet', 'scores', { ...bound.value, id: '99' })).resolves.toMatchObject({ ok: false, code: 'IDENTITY_CHANGED' });
  expect(fetch).toHaveBeenCalledTimes(2);
  await expect(adapter.run('munet', 'scores', bound.value)).resolves.toEqual({
    ok: true, value: { gameId: 'SDHD', userMusicDetailList: [score] },
  });
});

it('identifies Rin and exports scores for the bound card using same-origin requests', async () => {
  const { adapter, fetch } = portal(rin, {
    currentAccount: JSON.stringify({ accessToken: 'private-access', tokenType: 'Bearer', refreshToken: 'private-refresh' }),
  }, {
    '/api/user/me': { status: { code: 92001 }, data: { id: 42, username: 'Player', cards: [{ extId: 12345678, default: true }] } },
    '/api/game/chuni/v2/export': { userMusicDetailList: [score] },
  });
  const bound = await adapter.run('rin', 'identify', null);
  expect(bound).toEqual({ ok: true, value: { id: '42', cardId: '12345678', label: 'Player · 卡尾号 5678' } });
  await expect(adapter.run('rin', 'scores', bound.value)).resolves.toEqual({
    ok: true, value: { userMusicDetailList: [score] },
  });
  expect(fetch).toHaveBeenLastCalledWith(new URL('/api/game/chuni/v2/export?aimeId=12345678', rin), expect.objectContaining({
    credentials: 'same-origin', redirect: 'manual',
  }));
});

it('identifies Otogame and syncs history for the bound main card', async () => {
  const expires = (value) => JSON.stringify({ value, expire: Date.now() + 3_600_000, time: Date.now() });
  const reply = (data) => ({ code: 0, data });
  const play = { music: { music_id: '100', name: 'A Song' }, difficulty: 3, score: 1_005_000, play_date: 200, track: 1 };
  const { adapter, fetch } = portal(otogame, {
    TOKEN: expires('private-access'), ID_TOKEN: expires('old-card-token'), REFRESH_TOKEN: expires('private-refresh'),
  }, {
    '/api/aime/user/me': reply({ user: { net_id: 42, name: 'Player' } }),
    '/api/aime/card': reply([{ id: 7, is_main: true }]),
    '/api/aime/token/id': reply({ id_token: 'current-card-token' }),
    '/api/game/chunithm/playlog': reply({ data: [play], pagination: { page: 1, total_page: 1, total: 1 } }),
    '/api/game/chunithm/rating': reply({ base_rating_list: [play], new_rating_list: [], next_rating_list: [play] }),
  });
  const bound = await adapter.run('otogame', 'identify', null);
  expect(bound).toEqual({ ok: true, value: { id: '42', cardId: '7', label: 'Player · 主卡 7' } });
  const first = await adapter.run('otogame', 'scores', bound.value);
  expect(first).toEqual({
    ok: true, value: {
      scores: [{ music: { name: 'A Song' }, difficulty: 3, score: 1_005_000 }],
      checkpoint: { title: 'A Song', musicId: '100', difficulty: 3, score: 1_005_000, playDate: 200, track: 1,
        accountKey: expect.stringMatching(/^[a-f0-9]{64}$/) },
    },
  });
  const history = () => fetch.mock.calls.filter(([endpoint]) => endpoint.pathname === '/api/game/chunithm/playlog');
  expect(history()).toHaveLength(1);
  expect(history()[0][1]).toMatchObject({ headers: { Authorization: 'Bearer current-card-token' } });
  fetch.mockClear();
  const { checkpoint } = first.value;
  await expect(adapter.run('otogame', 'scores', bound.value, checkpoint)).resolves.toEqual({
    ok: true, value: { scores: [], checkpoint },
  });
  expect(history()).toHaveLength(1);
  await expect(adapter.run('otogame', 'scores', bound.value, { ...checkpoint, accountKey: 'invalid' })).resolves.toEqual(first);
  fetch.mockClear();
  await expect(adapter.run('otogame', 'b50', bound.value)).resolves.toEqual({
    ok: true, value: [{ musicId: '100', music: { name: 'A Song' }, difficulty: 3, score: 1_005_000 }],
  });
  expect(fetch.mock.calls.map(([url]) => url.pathname).filter(path => path.startsWith('/api/game/')))
    .toEqual(['/api/game/chunithm/rating']);
});
