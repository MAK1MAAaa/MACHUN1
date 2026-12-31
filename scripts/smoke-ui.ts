import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { CoverCache } from '../server/coverCache';
import { loadLocalCatalog, openLocalDatabase } from '../server/db/sqlite';
import { SqliteSourceStore } from '../server/db/sqliteSourceStore';
import { createAppServer, type HttpBrowserManager } from '../server/http';
import { SourceManager } from '../server/manager';
import { LxnsProvider } from '../server/providers/lxns';
import { WorkspaceRepository } from '../server/workspace';
import type { WorkspaceResult, WorkspaceSnapshot } from '../src/accountTypes';
import { B30_SIZE, chartKey } from '../src/core/b30';
import { CATALOG_GAME_VERSION } from '../src/core/catalog';
import { catalogCoverFilename } from '../src/core/catalogCoverFilename';
import { encodeChart } from '../src/core/chartCodec';
import { scrollSpeeds } from '../src/core/chartPlayback';
import { rateCounts, rateSource } from '../src/core/chunirecSnapshot';
import { calculateChartRating, calculateRating, formatScore } from '../src/core/rating';
import { cssBackground, GRADE_COLORS, LAMP_COLORS } from '../src/core/scoreColors';
import { STORAGE_KEY } from '../src/core/storage';
import { BROWSER_SOURCES, type BrowserSource, type SourceConnection, type SyncResult } from '../src/syncTypes';
import { DIFFICULTIES, type CatalogChart, type LocalState, type ScoreSource } from '../src/types';

function requiredChart(chart: CatalogChart | undefined): CatalogChart {
  assert(chart, 'A chart fixture is missing from the catalog');
  return chart;
}

const catalog = loadLocalCatalog();
const jpCatalog = loadLocalCatalog('jp');
const chart = requiredChart(catalog.charts.find(item => item.id === '3' && item.difficulty === 'MAS'));
const key = chartKey(chart);
const jpChart = requiredChart(jpCatalog.charts.find(item => chartKey(item) === key));
assert(jpChart.constant !== null);
const jpLxnsChart = requiredChart(jpCatalog.charts.find(item => item.id === '2739' && item.difficulty === 'MAS'));
const jpLxnsKey = chartKey(jpLxnsChart);
assert(jpLxnsChart.constant !== null && jpLxnsChart.constant !== catalog.charts.find(item => chartKey(item) === jpLxnsKey)?.constant);
const basic = requiredChart(catalog.charts.find(item => item.id === chart.id && item.difficulty === 'BAS'));
assert(basic.level && basic.constant !== null);
const basicLevel = basic.level;
const basicKey = chartKey(basic);
const basicScore = 998_765;
const basicConstant = basic.constant.toFixed(1);
const basicRating = calculateRating(basicScore, basic.constant).toFixed(4);
const newSong = {
  id: '2817', title: 'Unwelcome School', ultConstant: '15.0', releaseDate: '2026-09-10',
  scores: [1_007_500, 994_300, 1_006_000, 1_000_500, 1_007_500],
} as const;
const newUltKey = `${newSong.id}:ULT`;
const dataDirectory = await mkdtemp(join(tmpdir(), 'machun-smoke-ui-'));
const coverDirectory = join(dataDirectory, 'cover-cache', 'jp');
const coverFilename = catalogCoverFilename(jpChart.coverUrl);
assert(coverFilename && chart.coverUrl === jpChart.coverUrl);
const coverFile = join(coverDirectory, `${jpChart.id}.jpg`);
const coverPath = `/api/covers/${coverFilename}`;
const coverJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z', 'base64');
const allowCoverDownload = Promise.withResolvers<void>();
let coverFetches = 0;
const distDirectory = fileURLToPath(new URL('../dist/', import.meta.url));
const legacyScore = (target: CatalogChart, score: number, source: ScoreSource) => ({
  id: target.id, title: target.title, difficulty: target.difficulty, constant: target.constant,
  score, rating: calculateChartRating(score, target.constant), source, updatedAt: '2026-10-04T00:00:00Z',
});
const legacy: LocalState = {
  schemaVersion: 2,
  scores: { [basicKey]: legacyScore(basic, 900_000, 'lxns'), [key]: legacyScore(chart, 1_010_000, 'manual') },
  nicknameOverrides: { [chart.id]: ['测试专用别名'] },
};
const panelNames = {
  b30: 'BEST 30', records: '全部成绩', constants: '定数表', titles: '称号', overpower: 'OP', rates: '达成率',
} as const;
const panelHeadings = { ...panelNames, overpower: 'OVER POWER' };
type WorkspacePanel = keyof typeof panelNames;
const browserSyncScore = 1_002_000;
const jpLxnsToken = 'smoke-jp-test-token';
const jpLxnsNickname = '日服落雪测试玩家';
const jpLxnsScore = 1_005_432;
let lxnsNickname = '落雪测试玩家';
let browser: Browser | undefined;
let running: Awaited<ReturnType<typeof startServer>> | undefined;

function testBrowserManager(jpWorkspace: WorkspaceRepository) {
  const initial = (source: BrowserSource): SourceConnection => ({
    source, status: 'unbound', bound: false, identity: null,
    lastAttemptAt: null, lastSuccessAt: null, error: null,
  });
  const connections = new Map(BROWSER_SOURCES.map(source => [source, initial(source)]));
  const manager: HttpBrowserManager = {
    connections: () => [...connections.values()],
    async bind(source) {
      const connection: SourceConnection = { ...initial(source), status: 'binding' };
      connections.set(source, connection);
      return connection;
    },
    async unbind(source) {
      const connection = initial(source);
      connections.set(source, connection);
      return connection;
    },
    async sync(source) {
      const saved = connections.get(source);
      assert(saved?.bound, 'The smoke fixture must be bound before syncing');
      const date = '2026-10-04T00:00:00Z';
      const connection = { ...saved, lastAttemptAt: date, lastSuccessAt: date };
      const result: SyncResult = {
        source, connection, records: [legacyScore(jpChart, browserSyncScore, source)],
        report: { parsedScores: 1, importedScores: 1, updatedScores: 0, skippedScores: 0, unknownCharts: 0, invalidEntries: 0 },
      };
      const workspace = await jpWorkspace.mergeSync(result);
      connections.set(source, connection);
      return { ...result, workspace, report: workspace.report ?? result.report };
    },
  };
  return {
    manager,
    completeBinding(source: BrowserSource) {
      const connection = connections.get(source);
      assert(connection?.status === 'binding');
      connections.set(source, {
        ...connection, status: 'ready', bound: true, identity: { id: 'fake-browser-account', label: '网页登录测试玩家' },
      });
    },
  };
}

function testLxnsProvider(token: string, player: () => { friend_code: number; name: string }, target: CatalogChart, score: number) {
  return new LxnsProvider(async (request, init) => {
    assert.equal(new Headers(init?.headers).get('X-User-Token'), token);
    const path = new URL(String(request)).pathname;
    const playerPath = '/api/v0/user/chunithm/player';
    assert(path === playerPath || path === `${playerPath}/scores`);
    const data = path === playerPath ? player() : [{ id: target.id, level_index: DIFFICULTIES.indexOf(target.difficulty), score }];
    return Response.json({ success: true, data });
  });
}

async function startServer() {
  const connection = openLocalDatabase(dataDirectory);
  const jpDirectory = join(dataDirectory, 'jp');
  const jpConnection = openLocalDatabase(jpDirectory);
  const jpCharts = new Map(jpCatalog.charts.map(chart => [chartKey(chart), chart]));
  const jpWorkspace = new WorkspaceRepository(jpConnection.db, jpCharts, 'jp');
  const browserFixture = testBrowserManager(jpWorkspace);
  const covers = new CoverCache(coverDirectory, [jpChart], async url => {
    assert.equal(url, jpChart.coverUrl);
    coverFetches++;
    await allowCoverDownload.promise;
    return new Response(new Uint8Array(coverJpeg), { headers: { 'Content-Type': 'image/jpeg' } });
  });
  const manager = new SourceManager({
    store: new SqliteSourceStore(connection.db, dataDirectory),
    lxns: testLxnsProvider('smoke-test-token', () => ({ friend_code: 54321, name: lxnsNickname }), chart, 1_006_000),
  });
  const jpManager = new SourceManager({
    store: new SqliteSourceStore(jpConnection.db, jpDirectory), charts: jpCharts,
    lxns: testLxnsProvider(jpLxnsToken, () => ({ friend_code: 12345, name: jpLxnsNickname }), jpLxnsChart, jpLxnsScore),
  });
  const server = createAppServer({
    catalog, distDirectory, covers, workspace: new WorkspaceRepository(connection.db),
    manager: async () => manager,
    regions: { jp: () => ({ catalog: jpCatalog, workspace: jpWorkspace, manager: async () => jpManager, browserManager: async () => browserFixture.manager }) },
  });
  try {
    await Promise.all([manager.initialize(), jpManager.initialize()]);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    await covers.close();
    await Promise.all([manager.close(), jpManager.close()]);
    connection.close();
    jpConnection.close();
    throw error;
  }
  const address = server.address();
  assert(address && typeof address !== 'string');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    completeBrowserBinding: browserFixture.completeBinding,
    async close() {
      try {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      } finally {
        await covers.close();
        try { await Promise.all([manager.close(), jpManager.close()]); } finally { connection.close(); jpConnection.close(); }
      }
    },
  };
}

function workspaceNavigation(page: Page) {
  return page.getByRole('navigation', { name: '工作台导航', exact: true });
}

async function verifyNavigationLayout(navigation: Locator, width: number) {
  const buttons = await navigation.evaluate(async element => {
    await Promise.allSettled(element.getAnimations({ subtree: true }).map(animation => animation.finished));
    const row = element.getBoundingClientRect();
    return Array.from(element.querySelectorAll('button'), button => {
      const box = button.getBoundingClientRect();
      const icon = button.querySelector('svg')!.getBoundingClientRect();
      const label = button.querySelector('span')!;
      const style = getComputedStyle(label);
      const text = label.getBoundingClientRect();
      return {
        current: button.getAttribute('aria-current') === 'page',
        expanded: text.width > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0,
        width: box.width, left: box.left, right: box.right,
        fits: box.left >= row.left - 1 && box.right <= row.right + 1 && icon.width > 0 && icon.height > 0
          && icon.left >= box.left - 1 && icon.right <= box.right + 1
          && (!text.width || (text.right <= box.right + 1 && label.scrollWidth <= label.clientWidth + 1))
          && Math.abs(box.top + box.height / 2 - row.top - row.height / 2) <= 1,
      };
    });
  });
  assert.equal(buttons.length, 6);
  const active = buttons.filter(button => button.current);
  assert.equal(active.length, 1);
  assert(buttons.every((button, index) => button.fits && (!index || button.left >= buttons[index - 1].right - 1)),
    `all six icons and the active label fit in a single row at ${width}px`);
  assert(buttons.every(button => button.current === button.expanded && (button.current || button.width < active[0].width)),
    `only the current navigation item expands to show its label at ${width}px`);
}

async function verifyHeaderBrand(page: Page, catalogDate: string) {
  const stamp = page.locator('.catalog-stamp');
  const switcher = stamp.getByRole('group', { name: '工作台区服', exact: true });
  const date = stamp.locator(':scope > time');
  assert.equal(await stamp.locator(':scope > *').count(), 2);
  assert.equal(await date.getAttribute('datetime'), catalogDate);
  assert.equal(await date.textContent(), catalogDate.replaceAll('-', '.'));
  const [switcherBox, dateBox] = await Promise.all([switcher.boundingBox(), date.boundingBox()]);
  assert(switcherBox && dateBox && dateBox.x >= switcherBox.x + switcherBox.width,
    'the catalog date must be visible immediately to the right of the region switcher');
  assert(await switcher.evaluate(group => {
    const indicator = getComputedStyle(group, '::before');
    const active = group.querySelector('[aria-pressed="true"]')!.getBoundingClientRect();
    return Math.abs(parseFloat(indicator.width) - active.width) < 1;
  }), 'the sliding highlight fits one region button without covering the catalog date');
  assert(Math.abs(dateBox.y + dateBox.height / 2 - switcherBox.y - switcherBox.height / 2) <= 1,
    'the catalog date and region switcher must stay on the same line');

  // The ResizeObserver may update the wordmark and accent after the viewport changes.
  const alignment = await page.waitForFunction(() => {
    const header = document.querySelector('.site-header');
    const wordmark = header?.querySelector('.brand-wordmark')?.getBoundingClientRect();
    const stamp = header?.querySelector('.catalog-stamp')?.getBoundingClientRect();
    if (!header || !wordmark || !stamp) return false;

    const accent = getComputedStyle(header, '::after');
    const accentLeft = header.getBoundingClientRect().left + Number.parseFloat(accent.left);
    const accentWidth = Number.parseFloat(accent.width);
    return wordmark.width > 0 && stamp.width > 0
      && Math.abs(wordmark.left - stamp.left) <= 1
      && Math.abs(wordmark.right - stamp.right) <= 1
      && wordmark.bottom <= stamp.top + 1
      && Math.abs(accentLeft - wordmark.left) <= 1
      && Math.abs(accentWidth - wordmark.width) <= 1;
  }, undefined, { timeout: 3_000 }).catch(error => {
    throw new Error(`the wordmark, catalog stamp and header accent must align at ${page.viewportSize()?.width}px`, { cause: error });
  });
  await alignment.dispose();
}

async function verifyResponsiveHeaderLayout(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  const header = page.locator('header.site-header');
  const navigation = workspaceNavigation(page);
  const settings = header.getByRole('button', { name: '设置', exact: true });
  try {
    const compactSettings = [];
    for (const width of [661, 660, 659, 440, 320]) {
      await page.setViewportSize({ ...viewport, width });
      const box = await settings.evaluate(button => {
        const { width, height, right, top } = button.getBoundingClientRect();
        const { backgroundColor, borderTopColor } = getComputedStyle(button);
        return { width, height, rightInset: innerWidth - right, top, backgroundColor, borderTopColor };
      });
      assert.equal(box.backgroundColor, 'rgba(0, 0, 0, 0)', `settings have a transparent background at ${width}px`);
      assert.equal(box.borderTopColor, 'rgba(0, 0, 0, 0)', `settings have a transparent border at ${width}px`);
      assert(box.height >= 44, `settings keep a 44px touch target at ${width}px`);
      if (width >= 659) compactSettings.push(box);
    }
    const [above, at, below] = compactSettings;
    for (const box of [at, below]) {
      assert(Math.abs(box.width - above.width) <= 1 && Math.abs(box.height - above.height) <= 1
        && Math.abs(box.rightInset - above.rightInset) <= 1 && Math.abs(box.top - above.top) <= 1,
      'settings do not jump when crossing 660px');
    }

    for (const width of [1440, 859, 761, 760, 700, 320]) {
      await page.setViewportSize({ ...viewport, width });
      await verifyNavigationLayout(navigation, width);
      const navBox = await navigation.boundingBox();
      assert(navBox);
      if (width <= 760) {
        const bottom = viewport.height - navBox.y - navBox.height;
        assert(Math.abs(navBox.x + navBox.width / 2 - width / 2) <= 1 && bottom >= 0 && bottom <= 32,
          `navigation is centered along the bottom at ${width}px`);
      } else {
        const settingsBox = await settings.boundingBox();
        assert(settingsBox);
        assert(settingsBox.x >= navBox.x + navBox.width, `settings are to the right of navigation at ${width}px`);
        const settingsCenter = settingsBox.y + settingsBox.height / 2;
        assert(settingsCenter >= navBox.y && settingsCenter <= navBox.y + navBox.height, `settings align with navigation at ${width}px`);
      }
      assert(await header.evaluate(element => element.scrollWidth <= element.clientWidth), `header overflows at ${width}px`);
      await verifyHeaderBrand(page, catalog.date);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function selectWorkspacePanel(page: Page, panel: WorkspacePanel) {
  const navigation = workspaceNavigation(page);
  const item = navigation.getByRole('button', { name: panelNames[panel], exact: true });
  assert.equal(await item.getAttribute('aria-controls'), `workspace-panel-${panel}`);
  await item.click();
  await page.getByRole('heading', { name: panelHeadings[panel], exact: true }).waitFor();
  // Layout assertions compare boxes across frames, so wait for the panel to settle.
  await page.locator(`#workspace-panel-${panel}`).evaluate(async element => {
    const arrivals = element.getAnimations({ subtree: true })
      .filter(animation => animation instanceof CSSAnimation && animation.animationName === 'panel-arrive');
    await Promise.allSettled(arrivals.map(animation => animation.finished));
  });
  assert.deepEqual(
    await page.locator('[id^="workspace-panel-"]:visible').evaluateAll(panels => panels.map(panel => panel.id)),
    [`workspace-panel-${panel}`],
  );
  assert.equal(await item.getAttribute('aria-current'), 'page');
}

async function verifyWorkspaceMotion(page: Page) {
  const main = page.locator('.workspace-main');
  const { interrupted, moving } = await main.evaluate(async element => {
    const records = document.querySelector<HTMLButtonElement>('[aria-controls="workspace-panel-records"]')!;
    const titles = document.querySelector<HTMLButtonElement>('[aria-controls="workspace-panel-titles"]')!;
    records.click();
    await Promise.resolve();
    const moving = records.closest('nav')!.getAnimations({ subtree: true }).length > 0;
    const departure = element.getAnimations({ subtree: true }).find(animation => animation.id === 'panel-depart');
    const incoming = element.querySelector<HTMLElement>('#workspace-panel-records')!;
    const previous = element.querySelector<HTMLElement>('#workspace-panel-b30')!;
    const simultaneous = !incoming.hidden && !incoming.inert && previous.inert && previous.hidden
      && incoming.getBoundingClientRect().width > 0 && previous.getBoundingClientRect().width > 0;
    titles.click();
    await Promise.resolve();
    const interrupted = simultaneous && departure?.playState === 'idle' && !previous.inert && !previous.getClientRects().length;
    return { interrupted, moving };
  });
  assert(moving, 'the navigation animates when changing panels');
  assert(interrupted, 'navigation shows the destination immediately and cancels an interrupted exit');
  await page.locator('#workspace-panel-titles:visible').waitFor();
  await verifyNavigationLayout(workspaceNavigation(page), page.viewportSize()!.width);
  assert.equal(await main.getAttribute('data-direction'), 'forward');
  await selectWorkspacePanel(page, 'records');
  assert.equal(await main.getAttribute('data-direction'), 'backward');
  assert.equal(await main.evaluate(element => element.inert), false);

  const unplayed = page.getByRole('button', { name: '显示未游玩谱面' });
  assert.equal(await unplayed.getAttribute('aria-pressed'), 'true');
  const retainedPosition = await page.locator('#workspace-panel-records').evaluate(async panel => {
    window.scrollTo({ top: 360, behavior: 'instant' });
    const row = panel.querySelector('tbody tr[data-chart-key]')!;
    const before = row.getBoundingClientRect().top;
    const scrolled = window.scrollY > 0;
    document.querySelector<HTMLButtonElement>('[aria-controls="workspace-panel-titles"]')!.click();
    await Promise.resolve();
    return scrolled && window.scrollY === 0 && panel.inert && panel.offsetHeight <= innerHeight
      && Math.abs(row.getBoundingClientRect().top - before) < 1;
  });
  assert(retainedPosition, 'the outgoing list stays in place while the new panel opens at the top');
  await selectWorkspacePanel(page, 'records');
  await verifyVirtualRecords(page);
  const tolerance = page.getByRole('button', { name: '容错表', exact: true });
  await tolerance.click();
  await verifyCalculationList(page, page.locator('#workspace-panel-records'), 'tolerance');
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await tolerance.click();
    await unplayed.click();
    assert.equal(await page.locator('.records-catalog-table tbody tr[data-chart-key]').count(), 1, 'only the migrated score remains');
    await page.getByRole('button', { name: '清除筛选', exact: true }).click();
    assert.equal(await unplayed.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.getByRole('combobox', { name: '跳转页码' }).count(), 0);
    assert.equal(await page.locator('.records-catalog-table').getAttribute('aria-rowcount'), String(catalog.charts.length + 1));
    await selectWorkspacePanel(page, 'b30');
    assert.equal(await main.evaluate(element => element.getAnimations({ subtree: true }).length), 0,
      'reduced motion skips panel transitions');
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
}

async function verifyWorkspacePanelSpacing(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  try {
    for (const [width, height, gap] of [[1440, 900, 12], [702, 736, 12], [501, 736, 8], [320, 480, 4], [568, 320, 4]]) {
      await page.setViewportSize({ width, height });
      let reference: { top: number; left: number; right: number } | undefined;
      for (const panel of Object.keys(panelNames) as WorkspacePanel[]) {
        await selectWorkspacePanel(page, panel);
        const section = page.getByRole('region', { name: panelHeadings[panel], exact: true });
        const { edges, header } = await section.evaluate(element => {
          const { top, left, right } = element.getBoundingClientRect();
          const { bottom, left: headerLeft, right: headerRight } = document.querySelector('.site-header')!.getBoundingClientRect();
          return { edges: { top, left, right }, header: { bottom, left: headerLeft, right: headerRight } };
        });
        const location = `${panelNames[panel]} at ${width}×${height}`;
        assert(Math.abs(edges.top - header.bottom - gap) <= 1, `${location} uses the shared top gap`);
        assert(Math.abs(edges.left - header.left) <= 1 && Math.abs(edges.right - header.right) <= 1,
          `${location} aligns with the header sides`);
        reference ??= edges;
        for (const edge of ['top', 'left', 'right'] as const) {
          assert(Math.abs(edges[edge] - reference[edge]) <= 1, `${location} keeps the ${edge} edge after switching panels`);
        }
      }
    }
  } finally {
    await page.setViewportSize(viewport);
    await selectWorkspacePanel(page, 'b30');
  }
}

async function verifyCloseButton(button: Locator) {
  const sizes = await button.evaluate(element => {
    const icon = element.querySelector('svg')!;
    const outer = element.getBoundingClientRect();
    const inner = icon.getBoundingClientRect();
    const style = getComputedStyle(icon);
    return {
      button: [element.offsetWidth, element.offsetHeight], icon: [style.width, style.height],
      centered: Math.abs(outer.left + outer.right - inner.left - inner.right) <= 1
        && Math.abs(outer.top + outer.bottom - inner.top - inner.bottom) <= 1,
    };
  });
  assert.deepEqual(sizes, { button: [44, 44], icon: ['20px', '20px'], centered: true });
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.waitFor();
  assert(await settings.evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.x === 0 && box.y === 0 && Math.abs(box.width - innerWidth) < 1 && Math.abs(box.height - innerHeight) < 1;
  }), 'settings fills the entire viewport');
  return settings;
}

async function closeSettings(settings: Locator) {
  await settings.getByRole('button', { name: '关闭设置', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
}

async function verifyBottomNavigation(page: Page) {
  const viewport = page.viewportSize()!;
  const navigation = workspaceNavigation(page);
  const session = await page.context().newCDPSession(page);
  const insets = { top: 62, right: 12, bottom: 34, left: 16 };
  try {
    await page.setViewportSize({ width: 402, height: 874 });
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.reload();
    await navigation.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const dock = await navigation.boundingBox();
    assert(dock && dock.x >= insets.left && dock.x + dock.width <= 402 - insets.right
      && dock.y + dock.height <= 874 - insets.bottom, 'the dock stays inside asymmetric safe areas');
    for (const panel of ['records', 'constants', 'titles', 'overpower', 'rates', 'b30'] as const) {
      const item = navigation.getByRole('button', { name: panelNames[panel], exact: true });
      await item.tap();
      await page.getByRole('heading', { name: panelHeadings[panel], exact: true }).waitFor();
      await verifyNavigationLayout(navigation, 402);
      assert.equal(await item.getAttribute('aria-current'), 'page');
      const box = await navigation.boundingBox();
      assert(box && Math.abs(box.y - dock.y) <= 1 && Math.abs(box.x + box.width / 2 - dock.x - dock.width / 2) <= 1,
        'the dock stays centered as the selection moves');
      if (panel === 'records') {
        await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
        assert(await page.evaluate(() => scrollY > 0), 'records are long enough to scroll');
        assert.deepEqual(await navigation.boundingBox(), box, 'scrolling the page leaves the dock in place');
        const total = await page.locator('.record-list-item').first().getAttribute('aria-setsize');
        const last = await page.locator(`.record-list-item[aria-posinset="${total}"]`).boundingBox();
        assert(last && last.y >= 0 && last.y + last.height <= box.y + 1, 'the dock leaves the last record accessible');
        const text = await page.locator('footer p').boundingBox();
        assert(text && text.y + text.height <= box.y + 1, 'the dock leaves the end of the page readable');
      }
    }

    await page.setViewportSize({ width: 568, height: 320 });
    await verifyNavigationLayout(navigation, 568);
    const landscape = await navigation.boundingBox();
    assert(landscape && landscape.y >= insets.top && landscape.y + landscape.height <= 320 - insets.bottom,
      'the dock stays inside the safe area after rotation');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const titles = navigation.getByRole('button', { name: '称号', exact: true });
    await titles.press('Enter');
    await page.getByRole('heading', { name: '称号', exact: true }).waitFor();
    assert.equal(await titles.getAttribute('aria-current'), 'page');
    assert.equal(await navigation.evaluate(element => element.getAnimations({ subtree: true }).length), 0,
      'keyboard activation respects reduced motion');
    await page.setViewportSize({ width: 900, height: 720 });
    await verifyNavigationLayout(navigation, 900);
    assert.equal(await titles.getAttribute('aria-current'), 'page', 'the header retains the selection after resizing');
    await selectWorkspacePanel(page, 'b30');
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await session.detach();
    await page.setViewportSize(viewport);
  }
}

async function verifyIphoneSafeArea(page: Page) {
  const viewport = page.viewportSize()!;
  const height = 874;
  const top = 62;
  const bottom = 34;
  const session = await page.context().newCDPSession(page);
  try {
    await page.setViewportSize({ width: 402, height });
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, right: 0, bottom, left: 0 } });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    assert.match((await page.locator('meta[name="viewport"]').getAttribute('content'))!, /viewport-fit=cover/);
    const header = await page.locator('.site-header').boundingBox();
    const nav = await workspaceNavigation(page).boundingBox();
    const b30 = await page.getByRole('region', { name: 'BEST 30', exact: true }).boundingBox();
    assert(header && Math.abs(header.y - top) <= 1, 'the header starts below the iPhone status area');
    assert(nav && nav.y + nav.height <= height - bottom && nav.y + nav.height >= height - bottom - 32,
      'navigation sits above the home indicator');
    assert(b30 && b30.y + b30.height <= nav.y + 1, 'the full B30 panel fits above navigation');

    const settings = await openSettings(page);
    const heading = await settings.locator('.workspace-settings-heading').boundingBox();
    const content = await settings.locator('.workspace-settings-content').boundingBox();
    assert(heading && content && heading.y >= top && content.y + content.height <= height - bottom,
      'full-screen settings keeps controls between the safe areas');
    assert.equal(await settings.locator('.workspace-settings-content').evaluate(el => getComputedStyle(el).scrollbarWidth), 'none');
    const sync = settings.getByRole('button', { name: '同步成绩', exact: true });
    const notice = page.locator('.sync-notice');
    await sync.click();
    await notice.getByText('成绩无变化', { exact: true }).waitFor();
    const banner = await notice.boundingBox();
    const x = 402 / 2;
    assert(banner && Math.abs(banner.x + banner.width / 2 - x) <= 1 && banner.y >= top && banner.y <= top + 12,
      'sync feedback is centered at the top of the safe area');
    const y = banner.y + banner.height / 2;
    const swipe = async (dx: number) => {
      const time = Date.now() / 1000;
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }], timestamp: time });
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y }], timestamp: time + 0.05 });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: time + 0.08 });
    };
    await swipe(12);
    await notice.evaluate(async element => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.all(element.getAnimations().map(animation => animation.finished));
    });
    const returned = await notice.boundingBox();
    assert(returned && Math.abs(returned.x + returned.width / 2 - x) <= 1, 'a small movement springs back');
    await swipe(-42);
    await notice.waitFor({ state: 'hidden', timeout: 1_000 });
    assert(await settings.isVisible(), 'dismissing sync feedback keeps settings open');

    const failure = '暂时无法同步，请稍后重试。';
    await page.route('**/api/sources/lxns/sync', route => route.fulfill({
      status: 503, json: { code: 'SERVICE_ERROR', error: failure },
    }), { times: 1 });
    await sync.click();
    await notice.getByRole('alert').getByText(failure, { exact: true }).waitFor();
    await swipe(110);
    await notice.waitFor({ state: 'hidden', timeout: 1_000 });
    assert(await settings.isVisible(), 'swiping right dismisses the error without closing settings');
    await settings.getByText(failure, { exact: true }).waitFor();
    await closeSettings(settings);

    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth), 'none');
    const footer = await page.locator('footer p').boundingBox();
    assert(footer && footer.y >= top && footer.y + footer.height <= nav.y + 1, 'the footer fits above the dock');
  } finally {
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 0, bottom: 0, left: 0 } });
    await session.detach();
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  }
}

async function openB30Exports(page: Page) {
  const b30 = page.getByRole('region', { name: 'BEST 30', exact: true });
  const actions = b30.locator('#b30-export-actions');
  if (!(await actions.isVisible())) await b30.getByRole('button', { name: '导出图片', exact: true }).click();
  await actions.waitFor();
  return actions;
}

async function openWorkspace(page: Page, origin: string) {
  const unexpected: string[] = [];
  page.on('pageerror', error => unexpected.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/auth/')) unexpected.push(url.pathname);
    return route.continue();
  });
  await page.goto(origin);
  await page.getByRole('heading', { name: 'MACHUN1', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'BEST 30', exact: true }).waitFor();
  assert.deepEqual(
    await page.locator('[id^="workspace-panel-"]:visible').evaluateAll(panels => panels.map(panel => panel.id)),
    ['workspace-panel-b30'],
  );
  assert.equal(await page.getByRole('region', { name: '本地数据' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '退出登录' }).count(), 0);
  assert.equal(await page.locator('[autocomplete="username"]').count(), 0);
  const nav = workspaceNavigation(page);
  await verifyNavigationLayout(nav, page.viewportSize()!.width);
  assert.deepEqual((await nav.getByRole('button').allTextContents()).map(name => name.trim()), Object.values(panelNames));
  const current = await nav.getByRole('button', { name: 'BEST 30', exact: true }).getAttribute('aria-current');
  assert(current && current !== 'false');
  const settings = await openSettings(page);
  const toolbar = settings.getByRole('region', { name: '本地数据' });
  assert.deepEqual((await toolbar.getByRole('button').allTextContents()).map(name => name.trim()), ['下载封面']);
  assert(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth));
  await closeSettings(settings);
  const b30 = page.getByRole('region', { name: 'BEST 30', exact: true });
  const exportActions = await openB30Exports(page);
  assert.deepEqual(await exportActions.getByRole('button').allTextContents(), [
    '导出 B30 图片', '导出 B30 + 候选20 图片', '导出 AJ B30 图片', '导出 OP B30 图片', '导出 B50 图片',
  ]);
  if (await b30.getByRole('button', { name: '导出图片', exact: true }).isVisible()) {
    await page.keyboard.press('Escape');
    await exportActions.waitFor({ state: 'hidden' });
  }
  assert.equal(await b30.getByLabel('导出昵称', { exact: true }).count(), 0);
  return { unexpected };
}

async function verifyWebPExport(preview: Locator, stem: string) {
  const dimensions = await preview.getByRole('img').evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  assert(dimensions.every(side => side > 0));
  const [download] = await Promise.all([
    preview.page().waitForEvent('download'),
    preview.getByRole('button', { name: '保存图片', exact: true }).click(),
  ]);
  const filename = download.suggestedFilename();
  assert.match(filename, new RegExp(`^machun1-${stem}-\\d{4}-\\d{2}-\\d{2}\\.webp$`));
  assert((await preview.locator('small').innerText()).startsWith(filename));
  const bytes = await readFile(await download.path());
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  return dimensions;
}

async function verifyB30Preview(page: Page, origin: string, viewports: ReadonlyArray<readonly [number, number]>, difficultyVisible: boolean) {
  const charts = catalog.charts.filter((chart): chart is CatalogChart & { constant: number } => chart.constant !== null && chart.constant >= 13
    && ['EXP', 'MAS', 'ULT'].includes(chart.difficulty)).slice(0, B30_SIZE + 5);
  const sample: WorkspaceSnapshot = {
    state: { schemaVersion: 2, nicknameOverrides: {}, scores: Object.fromEntries(charts.map((chart, index) => {
      const score = index % 4 === 0 ? 1_010_000 : 1_008_990 - index * 93;
      return [chartKey(chart), {
        id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant, score,
        rating: calculateRating(score, chart.constant), source: 'lxns', updatedAt: '2026-10-05T00:00:00Z',
        combo: index % 4 === 0 ? 'ajc' : 'fc',
      }];
    })) },
    revision: 1, legacyMigrated: true, exportNickname: '',
  };
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/workspace') return route.fulfill({ json: sample });
    if (url.pathname.startsWith('/api/covers/')) return route.fulfill({ contentType: 'image/jpeg', body: coverJpeg });
    return route.continue();
  });
  await page.goto(origin);
  const preview = page.getByRole('list', { name: 'B30 分表预览', exact: true });
  await preview.waitFor();
  assert.equal(await preview.getByRole('button').count(), B30_SIZE);
  await page.evaluate(() => document.fonts.ready);

  async function verifyLayout(width: number, height: number, top = 0, bottom = 0, minCover = 1) {
    await page.setViewportSize({ width, height });
    const layout = await preview.evaluate((grid, { top, bottom, minCover }) => {
      const slots = Array.from(grid.children);
      const viewportWidth = window.visualViewport?.width ?? document.documentElement.clientWidth;
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const nav = document.querySelector('.workspace-navigation-panel')!.getBoundingClientRect();
      return {
        insideViewport: slots.every(slot => {
          const box = slot.getBoundingClientRect();
          return box.left >= -1 && box.top >= top - 1 && box.right <= viewportWidth + 1 && box.bottom <= viewportHeight - bottom + 1;
        }),
        squareCovers: slots.every(slot => {
          const card = slot.querySelector('.b30-preview-card')?.getBoundingClientRect();
          const cover = slot.querySelector('.b30-preview-cover')?.getBoundingClientRect();
          return card && cover && Math.min(cover.width, cover.height) >= minCover && Math.abs(cover.width - cover.height) <= 1
            && cover.left >= card.left - 1 && cover.top >= card.top - 1
            && cover.right <= card.right + 1 && cover.bottom <= card.bottom + 1;
        }),
        textFits: slots.every(slot => {
          const box = slot.getBoundingClientRect();
          const metrics = slot.querySelectorAll('.b30-preview-score, .b30-preview-rating');
          return metrics.length === 2 && Array.from(metrics).every(metric => {
            const text = document.createRange();
            text.selectNodeContents(metric);
            const rect = text.getBoundingClientRect();
            return rect.width > 0 && rect.left >= box.left - 1 && rect.top >= box.top - 1
              && rect.right <= box.right + 1 && rect.bottom <= box.bottom + 1;
          });
        }),
        navClear: [...slots, ...document.querySelectorAll('footer span, footer p')].every(slot => {
          const box = slot.getBoundingClientRect();
          return nav.left >= box.right || nav.right <= box.left || nav.top >= box.bottom || nav.bottom <= box.top;
        }),
        noScrollToView: window.scrollX === 0 && window.scrollY === 0
          && document.documentElement.scrollHeight <= viewportHeight + 1
          && document.querySelector('footer p')!.getBoundingClientRect().bottom <= viewportHeight - bottom + 1
          && grid.scrollWidth <= grid.clientWidth && grid.scrollHeight <= grid.clientHeight,
      };
    }, { top, bottom, minCover });
    assert.deepEqual(layout, { insideViewport: true, squareCovers: true, textFits: true, navClear: true, noScrollToView: true },
      `B30 preview at ${width}×${height}`);
    assert.equal(await preview.locator('.b30-preview-difficulty:visible').count(), difficultyVisible ? B30_SIZE : 0,
      `B30 difficulty labels at ${width}×${height}`);
  }

  for (const [width, height] of viewports) await verifyLayout(width, height);
  const session = difficultyVisible ? null : await page.context().newCDPSession(page);
  if (session) {
    const insets = { top: 62, right: 0, bottom: 34, left: 0 };
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await verifyLayout(402, 874, insets.top, insets.bottom, 54);
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }

  const lastCard = preview.getByRole('button', { name: /^第 30 位，/ });
  await lastCard.press('Enter');
  const details = page.locator('.song-details-dialog');
  await details.waitFor();
  if (!difficultyVisible) {
    assert.equal(await details.evaluate(dialog => dialog.getAnimations({ subtree: true }).length), 0,
      'reduced motion disables song detail animations');
  }
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  await lastCard.and(page.locator(':focus')).waitFor();
  await verifyImageNickname(page, '神秘游客');
  if (session) {
    // CDP keeps the portrait safe area when only the viewport is rotated.
    await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 44, bottom: 21, left: 44 } });
    await page.setViewportSize({ width: 568, height: 320 });
  }
  const actions = await openB30Exports(page);
  assert(await actions.evaluate(menu => [...menu.querySelectorAll('button')].every(button => {
    const box = button.getBoundingClientRect();
    return box.bottom <= innerHeight && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })), 'all five exports are reachable including on short landscape screens');
  await actions.getByRole('button', { name: '导出 OP B30 图片', exact: true }).click();
  const opPreview = page.getByRole('dialog', { name: 'OP B30 图片预览', exact: true });
  await opPreview.waitFor();
  assert.deepEqual(await verifyWebPExport(opPreview, 'op-b30'), [2360, 1360]);
  await opPreview.getByRole('button', { name: '关闭图片预览' }).click();
  await session?.detach();
  await page.close();
}

async function workspace(page: Page, region: 'cn' | 'jp' = 'cn'): Promise<WorkspaceSnapshot> {
  const response = await page.request.get(`/api/workspace?region=${region}`);
  assert(response.ok());
  return response.json();
}

async function verifyImageNickname(page: Page, nickname: string) {
  await selectWorkspacePanel(page, 'b30');
  const achievements = await page.getByRole('list', { name: 'B30 分表预览', exact: true })
    .locator('.b30-preview-achievement').allTextContents();
  const canvas = await page.evaluateHandle(() => {
    const labels: string[] = [];
    let badgeCount = 0;
    const prototype = CanvasRenderingContext2D.prototype;
    const fillText = prototype.fillText;
    const drawImage = prototype.drawImage;
    prototype.fillText = new Proxy(fillText, {
      apply(target, context, args: Parameters<CanvasRenderingContext2D['fillText']>) {
        Reflect.apply(target, context, args);
        labels.push(args[0]);
      },
    });
    prototype.drawImage = new Proxy(drawImage, {
      apply(target, context, args) {
        Reflect.apply(target, context, args);
        const [image] = args;
        if (image instanceof HTMLImageElement && image.naturalWidth === 64 && image.naturalHeight === 18) badgeCount++;
      },
    });
    return { labels, badgeCount() { return badgeCount; }, restore() { prototype.fillText = fillText; prototype.drawImage = drawImage; } };
  });
  try {
    const exports = await openB30Exports(page);
    await exports.getByRole('button', { name: '导出 B30 图片', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'B30 图片预览', exact: true });
    await preview.waitFor();
    assert.equal(await preview.getByText(/手机可长按图片保存/).count(), 0);
    await verifyWebPExport(preview, 'b30');
    assert(await canvas.evaluate(({ labels }, name) => labels.includes(name), nickname), `expected B30 WebP to show ${nickname}`);
    const labels = await canvas.evaluate(audit => audit.labels);
    assert(!labels.includes('CHUNITHM'), 'the version should appear only once in the export header');
    assert.equal(labels.filter(label => label === 'EMPTY SLOT').length, B30_SIZE - achievements.length);
    const marks = achievements.flatMap(achievement => achievement.split(' · '));
    assert.deepEqual(labels.filter(label => marks.includes(label)), marks);
    assert.equal(await canvas.evaluate(audit => audit.badgeCount()), 0, 'export should draw labels without badge images');
    await verifyCloseButton(preview.getByRole('button', { name: '关闭图片预览' }));
    await preview.getByRole('button', { name: '关闭图片预览', exact: true }).click();
  } finally {
    await canvas.evaluate(({ restore }) => restore());
    await canvas.dispose();
  }
}

async function verifyCoverDownload(page: Page, image: Locator) {
  await image.scrollIntoViewIfNeeded();
  const resumed = await page.context().newPage();
  const jpUrl = new URL(page.url());
  jpUrl.searchParams.set('region', 'jp');
  await resumed.goto(jpUrl.toString());
  const resumedSettings = await openSettings(resumed);
  await resumedSettings.getByRole('button', { name: '下载封面', exact: true }).waitFor();
  await closeSettings(resumedSettings);

  const settings = await openSettings(page);
  await settings.getByRole('button', { name: '下载封面' }).click();
  const progress = settings.getByRole('button', { name: '下载中 0/1' });
  await progress.waitFor();
  assert(await progress.isDisabled());
  assert.equal(await progress.getAttribute('data-complete'), null);
  // Opening Settings in an existing JP tab should pick up the CN download.
  await openSettings(resumed);
  const resumedProgress = resumedSettings.getByRole('button', { name: '下载中 0/1' });
  await resumedProgress.waitFor();
  assert(await resumedProgress.isDisabled());

  const localResponse = page.waitForResponse(response => new URL(response.url()).pathname === coverPath && response.status() === 200);
  allowCoverDownload.resolve();
  await settings.getByText('封面下载完成，已保存 1/1 张。').waitFor();
  await resumedSettings.getByText('封面下载完成，已保存 1/1 张。').waitFor();
  for (const panel of [settings, resumedSettings]) {
    const complete = panel.getByRole('button', { name: '下载封面', exact: true });
    assert.equal(await complete.getAttribute('aria-description'), '已下载全部封面');
    const background = await complete.evaluate(async el => {
      await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
      return getComputedStyle(el).backgroundColor;
    });
    assert(['rgb(4, 120, 87)', 'rgb(6, 95, 70)'].includes(background), `expected a green download button, got ${background}`);
  }
  assert.equal(await settings.getByRole('button', { name: /^导出 MuNET 歌曲数据/ }).count(), 0);
  await resumed.reload();
  await resumed.getByRole('button', { name: '设置', exact: true }).waitFor();
  assert(!await resumedSettings.isVisible(), 'a normal refresh does not reopen Settings');
  await openSettings(resumed);
  await resumedSettings.locator('.account-cover-download[data-complete]').waitFor();
  await resumed.close();
  await closeSettings(settings);
  assert.deepEqual(await readFile(coverFile), coverJpeg);
  const downloaded = await localResponse;
  assert.equal(downloaded.headers()['content-type'], 'image/jpeg');
  assert.deepEqual(await downloaded.body(), coverJpeg);
  assert(await image.evaluate(async element => {
    const cover = element as HTMLImageElement;
    await cover.decode();
    return cover.naturalWidth === 1;
  }));
  assert.equal(coverFetches, 1);
}

function recordRow(page: Page, key: string) {
  const [id, difficulty] = key.split(':');
  const desktop = page.getByRole('row').filter({ has: page.getByText(`ID ${id}`, { exact: true }) })
    .filter({ has: page.getByText(difficulty, { exact: true }) });
  return desktop.or(page.locator(`.record-list-item[data-chart-key="${key}"]`));
}

async function expandRecord(page: Page, key: string) {
  if (page.viewportSize()!.width > 900) return;
  const toggle = recordRow(page, key).locator('.record-list-toggle');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
}

async function chartRow(page: Page, target = chart) {
  await selectWorkspacePanel(page, 'records');
  await page.getByRole('searchbox', { name: '搜索' }).fill(target.title);
  await expandRecord(page, chartKey(target));
  return recordRow(page, chartKey(target));
}

async function confirmMateAction(page: Page, action: () => Promise<unknown>, accept = true) {
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog => {
      if (accept) await dialog.accept(); else await dialog.dismiss();
      assert.equal(dialog.type(), 'confirm');
      assert.match(dialog.message(), /日服/);
    }),
    action(),
  ]);
}

async function verifyMateDataLayout(page: Page, toolbar: Locator) {
  const viewport = page.viewportSize();
  assert(viewport);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  const settingsHeading = settings.locator('.workspace-settings-heading');
  const sources = settings.getByRole('region', { name: '成绩来源', exact: true });
  try {
    for (const width of [1440, 900, 520, 459, 320]) {
      await page.setViewportSize({ ...viewport, width });
      assert.equal((await settingsHeading.innerText()).trim(), '设置');
      assert.equal(await settingsHeading.getByRole('button').count(), 1);
      assert(await settingsHeading.getByRole('button', { name: '关闭设置', exact: true }).isVisible());
      const cards = await sources.getByRole('article').evaluateAll(elements => elements.map(element => {
        const { left, top, right, bottom, width } = element.getBoundingClientRect();
        return { left, top, right, bottom, width };
      }));
      assert.equal(cards.length, 4);
      assert(await sources.evaluate(el => el.scrollWidth <= el.clientWidth), `source cards fit at ${width}px`);
      if (width === 1440) {
        const local = await toolbar.boundingBox();
        const nickname = await settings.locator('.workspace-export-nickname').boundingBox();
        assert(local && nickname && local.x === nickname.x && nickname.y >= local.y + local.height
          && local.x + local.width <= cards[0].left, 'local data and nickname stack on the left of sources');
        const [munet, rin, otogame, lxns] = cards;
        assert(munet.top === rin.top && otogame.top === lxns.top && munet.right <= rin.left
          && munet.left === otogame.left && rin.left === lxns.left && otogame.top >= Math.max(munet.bottom, rin.bottom),
          'all four sources form a two-by-two grid on desktop');
      } else if (width <= 520) {
        assert(cards.every((box, i) => box.left === cards[0].left && box.width === cards[0].width
          && (i === 0 || box.top >= cards[i - 1].bottom)), `all sources stack on mobile at ${width}px`);
      }
      const layout = await toolbar.evaluate(element => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const heading = element.querySelector('h3')!.getBoundingClientRect();
        const buttons = Array.from(element.querySelectorAll('button'), button => {
          const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
          return { left, right, top, bottom, width, height };
        });
        return {
          left: box.left + element.clientLeft + parseFloat(style.paddingLeft),
          right: box.left + element.clientLeft + element.clientWidth - parseFloat(style.paddingRight),
          heading: { right: heading.right, top: heading.top, bottom: heading.bottom },
          buttons,
          overflow: element.scrollWidth > element.clientWidth,
        };
      });
      const { buttons: [first, second, third, fourth, munet], heading, left, right } = layout;
      assert(!layout.overflow, `MATE local data toolbar overflows at ${width}px`);
      assert(layout.buttons.every(button => button.height >= 44), `MATE buttons remain at least 44px high at ${width}px`);
      assert(Math.abs(fourth.right - right) < 1, `MATE buttons align to the right edge at ${width}px`);

      assert(heading.bottom <= first.top && first.top === second.top && third.top === fourth.top && third.top >= first.bottom,
        `MATE buttons form two rows under the heading at ${width}px`);
      assert(Math.abs(first.left - left) < 1 && first.left === third.left && second.left === fourth.left,
        `MATE columns span the available width at ${width}px`);
      assert([second, third, fourth].every(button => Math.abs(button.width - first.width) < 1),
        `MATE columns have equal widths at ${width}px`);
      assert(munet.top >= fourth.bottom && munet.left === first.left && munet.right === fourth.right,
        `the dedicated MuNET export spans both columns at ${width}px`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function verifyMateLocalData(page: Page, row: Locator) {
  await row.getByRole('button', { name: `打开歌曲详情：${jpChart.title}`, exact: true }).click();
  const details = page.getByRole('dialog', { name: jpChart.title });
  await details.getByRole('textbox', { name: '个人别名', exact: true }).fill('MATE 备份测试别名');
  await details.getByRole('button', { name: '保存个人别名', exact: true }).click();
  await details.getByText('个人别名已保存。', { exact: true }).waitFor();
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
  const cnBefore = await workspace(page);
  const jpBefore = await workspace(page, 'jp');

  const settings = await openSettings(page);
  const toolbar = settings.getByRole('region', { name: '本地数据' });
  assert.deepEqual((await toolbar.locator('.account-data-actions button').allTextContents()).map(name => name.trim()),
    ['导入备份', '导出备份', '下载封面', '清除数据']);
  const munet = toolbar.getByRole('button', { name: /^导出 MuNET 歌曲数据/ });
  assert.equal(await settings.getByRole('region').first().getByRole('heading').innerText(), '本地数据');
  assert.equal(await settings.getByText('最近成功同步', { exact: true }).count(), 0);
  const munetCard = settings.getByRole('article', { name: 'MuNET', exact: true });
  const otogame = settings.getByRole('article', { name: '大饼', exact: true });
  const successTime = otogame.getByText(/^最近成功/);
  const latestPlay = otogame.getByText(/^同步全部 · 最近一首/);
  assert.equal(await successTime.innerText(), '最近成功：尚未同步');
  assert.match(await latestPlay.innerText(), /暂无记录/);
  await verifyMateDataLayout(page, toolbar);

  const [songDownload] = await Promise.all([page.waitForEvent('download'), munet.click()]);
  assert.equal(songDownload.suggestedFilename(), 'machun1-munet-scores.json');
  const songData = JSON.parse(await readFile(await songDownload.path(), 'utf8'));
  assert.deepEqual(Object.keys(songData).sort(), ['gameId', 'userMusicDetailList']);
  assert.equal(songData.gameId, 'SDHD');
  assert.equal(songData.userMusicDetailList.length, Object.keys(jpBefore.state.scores).length);
  for (const score of Object.values(jpBefore.state.scores)) {
    const detail = songData.userMusicDetailList.find((entry: { musicId: number; level: number }) =>
      entry.musicId === Number(score.id) && entry.level === DIFFICULTIES.indexOf(score.difficulty));
    assert.equal(detail?.scoreMax, score.score);
  }
  assert.deepEqual(await workspace(page, 'jp'), jpBefore);

  const [download] = await Promise.all([
    page.waitForEvent('download'), toolbar.getByRole('button', { name: '导出备份', exact: true }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'machun1-backup.json');
  const backup = await readFile(await download.path());
  const payload = JSON.parse(backup.toString('utf8'));
  assert.equal(payload.region, 'jp');
  assert.deepEqual(payload.syncHistory.lastSuccessAt, { munet: null, rin: null, otogame: null, lxns: null });
  assert.deepEqual(payload.scores, Object.values(jpBefore.state.scores));
  assert.deepEqual(payload.nicknameOverrides, jpBefore.state.nicknameOverrides);

  const preview = { ...payload, syncHistory: {
    lastSuccessAt: { otogame: '2026-09-21T10:20:30.000Z' },
    otogame: { title: 'GIGA BLAST', playDate: 12345, difficulty: 3, score: 1007571, accountKey: 'a'.repeat(64) },
  } };
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog => {
      await dialog.dismiss();
      assert.match(dialog.message(), /大饼.*2026[\s\S]*GIGA BLAST\s+MAS\s+1,007,571/);
      assert(!dialog.message().includes(preview.syncHistory.otogame.accountKey));
    }),
    toolbar.getByLabel('备份文件').setInputFiles({
      name: 'preview.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(preview)),
    }),
  ]);
  const clearData = toolbar.getByRole('button', { name: '清除数据', exact: true });
  await confirmMateAction(page, () => clearData.click(), false);
  assert.deepEqual(await workspace(page, 'jp'), jpBefore);
  await confirmMateAction(page, () => toolbar.getByLabel('备份文件').setInputFiles({
    name: 'preview.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(preview)),
  }));
  await settings.getByText(/^备份导入完成/).waitFor();
  assert.equal(await munetCard.getByText(/^最近成功/).innerText(), '最近成功：尚未同步');
  assert.equal(await munetCard.getByText(/^同步全部 · 最近一首/).count(), 0);
  assert.match(await successTime.innerText(), /^最近成功：2026/);
  assert.match(await latestPlay.innerText(), /GIGA BLAST\s+MAS\s+1,007,571/);
  assert.deepEqual((await workspace(page, 'jp')).state.syncHistory.otogame, preview.syncHistory.otogame);
  await confirmMateAction(page, () => clearData.click());
  await settings.getByText('本地成绩和个人别名已清空。', { exact: true }).waitFor();
  assert(await munet.isDisabled(), 'an empty JP workspace cannot export song data');
  assert.equal(await successTime.innerText(), '最近成功：尚未同步');
  assert.match(await latestPlay.innerText(), /暂无记录/);
  const cleared = await workspace(page, 'jp');
  assert.deepEqual(cleared.state.scores, {});
  assert.deepEqual(cleared.state.nicknameOverrides, {});
  assert.deepEqual(cleared.state.syncHistory.lastSuccessAt, payload.syncHistory.lastSuccessAt);
  assert.equal(cleared.state.syncHistory.otogame, undefined);
  assert.deepEqual(await workspace(page), cnBefore);

  const changed = await page.request.post('/api/workspace/actions?region=jp', {
    headers: { 'X-Machun-Request': '1' },
    data: { type: 'manual', key, score: '1010000' },
  });
  assert(changed.ok());
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), toolbar.getByRole('button', { name: '导入备份', exact: true }).click(),
  ]);
  await confirmMateAction(page, () => chooser.setFiles({ name: 'machun1-backup.json', mimeType: 'application/json', buffer: backup }));
  await settings.getByText(/^备份导入完成/).waitFor();
  assert.deepEqual((await workspace(page, 'jp')).state, { ...jpBefore.state, syncHistory: payload.syncHistory });
  assert.deepEqual(await workspace(page), cnBefore);

  await toolbar.getByRole('button', { name: '下载封面', exact: true }).click();
  await settings.getByText('封面下载完成，已保存 1/1 张。', { exact: true }).waitFor();
  await closeSettings(settings);
  const cover = await page.request.get(coverPath, { maxRedirects: 0 });
  assert.equal(cover.status(), 200);
  assert.equal(cover.headers()['content-type'], 'image/jpeg');
  assert.deepEqual(await cover.body(), coverJpeg);
  assert.equal(coverFetches, 1);
  const image = row.locator('.record-list-cover img');
  await image.scrollIntoViewIfNeeded();
  assert.deepEqual(await image.evaluate(async element => {
    const coverElement = element as HTMLImageElement;
    await coverElement.decode();
    return { width: coverElement.naturalWidth, path: new URL(coverElement.currentSrc).pathname };
  }), { width: 1, path: coverPath });
}

async function verifyMateSourceImports(page: Page) {
  const cnBefore = await workspace(page);
  const sources = async (region: 'cn' | 'jp') => {
    const response = await page.request.get(`/api/sources?region=${region}`);
    assert(response.ok());
    return (await response.json() as { sources: SourceConnection[] }).sources;
  };
  const cnSourcesBefore = await sources('cn');
  assert.equal(cnSourcesBefore[0]?.identity?.label, lxnsNickname);
  assert.deepEqual((await sources('jp')).map(connection => connection.source), ['munet', 'rin', 'otogame', 'lxns']);
  const viewport = page.viewportSize();
  assert(viewport);
  const settings = await openSettings(page);
  const section = settings.getByRole('region', { name: '成绩来源', exact: true });
  const sourceCard = (title: string) => section.getByRole('article', { name: title, exact: true });
  const level = DIFFICULTIES.indexOf(jpChart.difficulty);
  const rinKey = `${jpChart.id}:EXP`;
  const fixtures = [
    { source: 'munet', title: 'MuNET', button: '选择 MuNET JSON 文件', target: basicKey, score: 1_002_345,
      payload: { gameId: 'SDHD', userMusicDetailList: [{ musicId: jpChart.id, level: 'BAS', scoreMax: 1_002_345 }] } },
    { source: 'rin', title: 'Rin服', button: '选择 Rin JSON 文件', target: rinKey, score: 1_003_456,
      payload: { userMusicDetailList: [{ musicId: jpChart.id, level: 'EXP', scoreMax: 1_003_456 }] } },
    { source: 'otogame', title: '大饼', button: '选择大饼 JSON 文件', target: key, score: 1_004_567,
      payload: { code: 0, data: { old_rating_list: [{
        music: { name: jpChart.title }, difficulty: level, score: 1_004_567, combo: 'aj', clear: 'hard',
      }] } } },
  ] as const;
  const wrongRegionImport = await page.request.post('/api/workspace/actions?region=cn', {
    headers: { 'X-Machun-Request': '1' },
    data: { type: 'import', source: 'munet', filename: 'munet.json', region: 'jp', raw: JSON.stringify(fixtures[0].payload) },
  });
  assert.equal(wrongRegionImport.status(), 400);
  assert.equal((await wrongRegionImport.json()).error, '导入目标与当前区服不匹配。');
  const wrongRegionBind = await page.request.post('/api/sources/munet/bind?region=cn', {
    headers: { 'X-Machun-Request': '1' }, data: {},
  });
  assert.equal(wrongRegionBind.status(), 404);
  assert.deepEqual(await workspace(page), cnBefore);
  const importFile = async (card: Locator, label: string, file: { name: string; mimeType: string; buffer: Buffer }): Promise<WorkspaceResult> => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'), card.getByRole('button', { name: label, exact: true }).click(),
    ]);
    const [response] = await Promise.all([
      page.waitForResponse(res => {
        const url = new URL(res.url());
        return url.pathname === '/api/workspace/actions' && url.searchParams.get('region') === 'jp' && res.request().method() === 'POST';
      }),
      chooser.setFiles(file),
    ]);
    assert(response.ok(), `MATE import failed for ${file.name}`);
    assert.deepEqual(await workspace(page), cnBefore);
    return response.json();
  };

  try {
    await page.setViewportSize({ ...viewport, width: 320 });
    const titles = ['MuNET', 'Rin服', '大饼', '国服 · 落雪'];
    assert.deepEqual(await section.getByRole('article').getByRole('heading').allTextContents(), titles);
    for (const title of titles) {
      const article = sourceCard(title);
      const helpButton = article.getByRole('button', { name: /帮助/ });
      await helpButton.click();
      const help = page.getByRole('dialog', { name: title === '国服 · 落雪' ? '国服 · 落雪同步方法' : `${title} 同步与导入帮助`, exact: true });
      await help.waitFor();
      await page.keyboard.press('Escape');
      await help.waitFor({ state: 'hidden' });
      assert(await settings.isVisible(), 'Escape closes only the source help');
    }

    const munet = sourceCard('MuNET');
    const bind = munet.getByRole('button', { name: '绑定账号', exact: true });
    const sync = munet.getByRole('button', { name: '同步成绩', exact: true });
    await munet.getByText('未绑定', { exact: true }).waitFor();
    assert(await sync.isDisabled());
    await bind.click();
    await munet.getByText('等待网页登录', { exact: true }).waitFor();
    assert(await munet.getByRole('button', { name: '取消绑定', exact: true }).isEnabled());
    assert(running);
    running.completeBrowserBinding('munet');
    await munet.getByText('已绑定', { exact: true }).waitFor();
    await munet.getByText('网页登录测试玩家', { exact: true }).waitFor();
    assert(await munet.getByRole('button', { name: '重新登录', exact: true }).isEnabled());
    assert(await sync.isEnabled());
    const [syncResponse] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/sources/munet/sync'),
      sync.click(),
    ]);
    assert(syncResponse.ok());
    const notice = settings.locator('.sync-notice');
    await notice.getByText('MuNET 同步完成', { exact: true }).waitFor();
    await notice.getByText('新增 0 条 · 更新 1 条', { exact: true }).waitFor();
    assert(await notice.evaluate(element => element.scrollWidth <= element.clientWidth
      && element.getBoundingClientRect().right <= window.innerWidth), 'sync feedback fits at 320px');
    await verifyCloseButton(notice.getByRole('button', { name: '关闭同步提示' }));
    await notice.getByRole('button', { name: '关闭同步提示' }).click();
    assert.equal((await workspace(page, 'jp')).state.scores[key]?.score, browserSyncScore);
    assert.equal((await workspace(page, 'jp')).state.scores[key]?.source, 'munet');
    assert.deepEqual(await workspace(page), cnBefore);
    await munet.getByRole('button', { name: '解绑', exact: true }).click();
    await munet.getByText('未绑定', { exact: true }).waitFor();

    for (const { source, title, button, target, score, payload } of fixtures) {
      const card = sourceCard(title);
      assert(await card.getByRole('button', { name: '绑定账号', exact: true }).isVisible());
      if (source === 'otogame') {
        assert(await card.getByRole('button', { name: '同步 B50', exact: true }).isDisabled());
        assert(await card.getByRole('button', { name: '同步全部', exact: true }).isDisabled());
      } else assert(await card.getByRole('button', { name: '同步成绩', exact: true }).isDisabled());
      const result = await importFile(card, button, { name: `${source}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
      assert.equal(result.state.scores[target]?.score, score);
      assert.equal(result.state.scores[target]?.source, source);
      assert.equal((await workspace(page, 'jp')).state.scores[target]?.score, score);
    }

    const lxns = sourceCard('国服 · 落雪');
    const syncLxns = lxns.getByRole('button', { name: '同步成绩', exact: true });
    const token = lxns.getByLabel('个人 API Token', { exact: true });
    const saveToken = lxns.getByRole('button', { name: '保存 Token', exact: true });
    await lxns.getByText('未绑定', { exact: true }).waitFor();
    assert(await saveToken.isDisabled() && await syncLxns.isDisabled());
    await token.fill(jpLxnsToken);
    await saveToken.click();
    await lxns.getByText(jpLxnsNickname, { exact: true }).waitFor();
    assert(!(await token.isVisible()));
    const [lxnsSync] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/sources/lxns/sync' && url.searchParams.get('region') === 'jp';
      }),
      syncLxns.click(),
    ]);
    assert(lxnsSync.ok());
    await notice.getByText('国服 同步完成', { exact: true }).waitFor();
    await notice.getByText('新增 1 条 · 更新 0 条', { exact: true }).waitFor();
    await notice.getByRole('button', { name: '关闭同步提示' }).click();
    const synced = (await lxnsSync.json() as SyncResult).records.find(record => chartKey(record) === jpLxnsKey);
    assert.equal(synced?.constant, jpLxnsChart.constant);
    assert.equal(synced.rating, calculateChartRating(jpLxnsScore, jpLxnsChart.constant));
    assert.equal((await workspace(page, 'jp')).state.scores[jpLxnsKey]?.score, jpLxnsScore);
    assert.deepEqual(await workspace(page), cnBefore);

    const lxnsLevel = DIFFICULTIES.indexOf(jpLxnsChart.difficulty);
    const csvScore = 1_006_543;
    const csv = await importFile(lxns, '选择落雪 CSV / JSON', {
      name: 'chunithm-scores.csv', mimeType: 'text/csv',
      buffer: Buffer.from(`id,level_index,score\n${jpLxnsChart.id},${lxnsLevel},${csvScore}`),
    });
    assert.equal(csv.state.scores[jpLxnsKey]?.score, csvScore);
    const jsonScore = 1_007_654;
    const raw = JSON.stringify({ success: true, data: [{ id: jpLxnsChart.id, level_index: lxnsLevel, score: jsonScore }] });
    const json = await importFile(lxns, '选择落雪 CSV / JSON', {
      name: 'chunithm-scores.json', mimeType: 'application/json', buffer: Buffer.from(raw),
    });
    assert.equal(json.state.scores[jpLxnsKey]?.score, jsonScore);
    const wrongLxnsRegion = await page.request.post('/api/workspace/actions?region=cn', {
      headers: { 'X-Machun-Request': '1' },
      data: { type: 'import', source: 'lxns', filename: 'chunithm-scores.json', region: 'jp', raw },
    });
    assert.equal(wrongLxnsRegion.status(), 400);
    assert.deepEqual(await workspace(page), cnBefore);

    await lxns.getByRole('button', { name: '解绑', exact: true }).click();
    await lxns.getByText('未绑定', { exact: true }).waitFor();
    assert.deepEqual(await sources('cn'), cnSourcesBefore);
    const records = (await workspace(page, 'jp')).state.scores;
    assert.equal(records[jpLxnsKey]?.source, 'lxns');
    for (const { source, target, score } of fixtures) {
      assert.equal(records[target]?.source, source);
      assert.equal(records[target]?.score, score);
    }
    await closeSettings(settings);
    await page.setViewportSize({ ...viewport, width: 1180 });
    await selectWorkspacePanel(page, 'records');
    await verifyRecordBadgeWidths(
      page.locator('.records-source-cell .score-source'), ['MuNET', 'Rin服', '大饼', '国服', '神秘游客'],
    );
    const panel = page.getByRole('region', { name: '全部成绩', exact: true });
    const difficulty = panel.getByLabel('难度', { exact: true });
    const version = panel.getByLabel('版本', { exact: true });
    const source = panel.getByLabel('成绩来源', { exact: true });
    const unplayed = panel.getByRole('button', { name: '显示未游玩谱面', exact: true });
    await unplayed.click();
    await difficulty.selectOption('MAS');
    await version.selectOption('MATE PLUS');
    await source.selectOption('otogame');
    await page.getByRole('group', { name: '工作台区服' }).getByRole('button', { name: '国服', exact: true }).click();
    await page.waitForURL(url => url.searchParams.get('region') === 'cn');
    await panel.waitFor();
    assert.equal(await difficulty.inputValue(), 'MAS');
    assert.equal(await version.inputValue(), '', 'JP-only version returns to all versions');
    assert.equal(await source.inputValue(), '', 'JP-only source returns to all sources');
    assert(await unplayed.isEnabled());
    assert.equal(await unplayed.getAttribute('aria-pressed'), 'false', 'the explicit played-only choice survives region switches');
    await panel.locator('.records-catalog-table tbody .records-score-value').first().waitFor();
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function verifyDesktopRecordsFilterLayout(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  const filterGrid = page.locator('.records-filters');
  const controls = filterGrid.locator('input, select, .records-filter-actions button');
  assert.equal(await controls.count(), 9);
  try {
    for (const width of [1024, 1180, viewport.width, 1536]) {
      await page.setViewportSize({ ...viewport, width });
      const grid = await filterGrid.boundingBox();
      const boxes = await Promise.all((await controls.all()).map(control => control.boundingBox()));
      assert(grid && boxes.every(box => box !== null));
      const columns = boxes.filter(box => Math.abs(box.y - boxes[0].y) <= 1);
      assert(columns.length > 1);
      if (width === 1180) assert(columns.length < boxes.length, 'the records filter should wrap at 1180px');
      if (width === 1536) assert.equal(columns.length, boxes.length, 'all record filters should fit on one row at 1536px');
      assert(Math.abs(boxes[7].y - boxes[8].y) <= 1, `record filter actions split at ${width}px`);
      const lastColumn = columns[columns.length - 1];
      assert(Math.abs(columns[0].x - grid.x) <= 1 && Math.abs(lastColumn.x + lastColumn.width - grid.x - grid.width) <= 1,
        `record filter columns do not fill their grid at ${width}px`);
      for (const [index, box] of boxes.entries()) {
        assert(Math.abs(box.width - columns[0].width) <= 1 && Math.abs(box.x - columns[index % columns.length].x) <= 1,
          `record filter control ${index + 1} does not fit its grid column at ${width}px`);
      }
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function verifyMobileRecordsFilterLayout(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  const records = page.getByRole('region', { name: '全部成绩', exact: true });
  const advanced = records.locator('#records-advanced-filters');
  const controls = ['难度', '等级'].map(name => records.getByRole('combobox', { name, exact: true }));
  const actions = ['显示未游玩谱面', '清除筛选'].map(name => records.getByRole('button', { name, exact: true }));
  const sort = records.getByRole('group', { name: '成绩排序', exact: true });
  assert.equal(await sort.getByRole('button').count(), 2);
  const sortButtons = ['按分数排序', '按Rating排序'].map(name => sort.getByRole('button', { name, exact: true }));
  try {
    for (const width of [viewport.width, 596, 859]) {
      await page.setViewportSize({ ...viewport, width });
      const [panel, left, right, first, second, score, rating] = await Promise.all(
        [advanced, ...controls, ...actions, ...sortButtons].map(item => item.boundingBox()),
      );
      assert(panel && left && right && first && second && score && rating);
      const topInset = left.y - panel.y;
      const bottomInset = panel.y + panel.height - first.y - first.height;
      assert(Math.abs(topInset - bottomInset) <= 1, `record filters leave room for redundant labels at ${width}px`);
      for (const [filter, action] of [[left, first], [right, second]]) {
        assert(Math.abs(filter.x - action.x) <= 1 && Math.abs(filter.width - action.width) <= 1,
          `record filter actions do not match their columns at ${width}px`);
      }
      assert(Math.abs(first.y - second.y) <= 1, `record filter actions wrap at ${width}px`);
      assert(Math.abs((first.x + first.width + second.x) - (score.x + score.width + rating.x)) / 2 <= 1,
        `record filter and sort column dividers differ at ${width}px`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function verifyRecordsTableWidth(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  const { height } = viewport;
  const scroller = page.locator('.records-browser .record-table-wrap');
  async function measure(width: number) {
    await page.setViewportSize({ width, height });
    return scroller.evaluate(node => {
      const element = node as HTMLElement;
      const style = getComputedStyle(element);
      const scoreHeading = element.querySelector('thead button[aria-label="按分数排序"]')?.closest('th');
      return {
        columns: Array.from(element.querySelectorAll('thead th'), header => header.getBoundingClientRect().width),
        scoreWidth: scoreHeading?.getBoundingClientRect().width,
        overflow: element.scrollWidth - element.clientWidth,
        trackHeight: element.offsetHeight - element.clientHeight - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth),
      };
    });
  }
  async function measureSongColumn() {
    return scroller.evaluate(element => {
      const row = element.querySelector('tbody tr[data-chart-key]')!;
      const songCell = row.querySelector('.records-song-cell')!;
      const items = [
        element.querySelector('thead th:first-child')!, songCell,
        songCell.querySelector('.record-cover')!, songCell.querySelector('.record-title-details')!,
      ];
      const visibleLeft = element.getBoundingClientRect().left + element.clientLeft;
      const visibleRight = visibleLeft + element.clientWidth;
      return items.map(item => {
        const box = item.getBoundingClientRect();
        return {
          left: box.left,
          visible: box.width > 0 && box.left >= visibleLeft - 1 && box.right <= visibleRight + 1
            && item.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)),
        };
      });
    });
  }

  try {
    const wide = await measure(1440);
    const medium = await measure(1180);
    const narrow = await measure(1000);
    assert(wide.columns.length > 1 && wide.overflow === 0);
    const metadataColumns = wide.columns.slice(1, 6);
    assert(metadataColumns.length === 5 && metadataColumns.every(width => Math.abs(width - metadataColumns[0]) <= 1),
      'difficulty, level, constant, genre and version should use equal column widths');
    assert(wide.scoreWidth !== undefined && Math.abs(wide.scoreWidth - 162) <= 1,
      'the desktop score column should be just wide enough for two badges');
    assert(wide.columns[0] > medium.columns[0] && medium.columns[0] >= narrow.columns[0] - 1,
      'the song column should shrink as the table narrows');
    for (const size of [medium, narrow]) {
      assert.equal(size.columns.length, wide.columns.length);
      assert(size.columns.slice(1).every((value, index) => Math.abs(value - wide.columns[index + 1]) <= 1),
        'narrowing the table should preserve every column after the song column');
      assert(size.overflow > 0 && size.trackHeight === 0, 'the overflowing table must not reserve a scrollbar track');
    }
    const visibleRight = await scroller.evaluate(element => {
      element.scrollLeft = 0;
      element.scrollIntoView({ block: 'end', behavior: 'instant' });
      return element.getBoundingClientRect().left + element.clientLeft + element.clientWidth;
    });
    const beforeScroll = await measureSongColumn();
    await scroller.hover();
    await page.mouse.wheel(narrow.overflow + 1, 0);
    await page.waitForFunction(el => el.scrollLeft >= el.scrollWidth - el.clientWidth - 1, await scroller.elementHandle());
    const scroll = await scroller.evaluate(element => ({
      offset: element.scrollLeft,
      songRight: element.querySelector('td.records-song-cell')!.getBoundingClientRect().right,
      scoreLeft: element.querySelector('td.records-score-cell')!.getBoundingClientRect().left,
      ratingRight: element.querySelector('td.records-rating-cell')!.getBoundingClientRect().right,
    }));
    assert(scroll.offset > 0 && scroll.scoreLeft >= scroll.songRight - 1 && scroll.ratingRight <= visibleRight + 1,
      'horizontal scrolling must reveal both score columns beside the pinned song column');
    const afterScroll = await measureSongColumn();
    assert(afterScroll.every(({ left, visible }, index) => visible && Math.abs(left - beforeScroll[index].left) <= 1),
      'the song header, cell, cover and title must stay visible and fixed on the left while scrolling');
  } finally {
    await scroller.evaluate(element => { element.scrollLeft = 0; });
    await page.setViewportSize(viewport);
  }
}

async function verifyRecordBadgeWidths(badges: Locator, expectedLabels: readonly string[]) {
  const measurements = await badges.evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect();
    return {
      label: (element as HTMLElement).innerText.trim(),
      width: box.width,
      fits: text.left >= box.left - 1 && text.right <= box.right + 1,
    };
  }));
  for (const label of expectedLabels) {
    assert(measurements.some(badge => badge.label === label), `record badge ${label} is missing`);
  }
  assert(measurements.every(badge => badge.fits && Math.abs(badge.width - measurements[0].width) <= 1),
    `record badges should have equal widths and fit their labels: ${expectedLabels.join(', ')}`);
  return measurements[0].width;
}

async function verifyRecordsList(page: Page) {
  await selectWorkspacePanel(page, 'records');
  await page.getByRole('searchbox', { name: '搜索' }).fill(newSong.title);
  const items = page.locator('.record-list-item');
  assert.equal(await items.count(), DIFFICULTIES.length);
  assert.deepEqual((await items.locator('.record-list-score').allTextContents()).map(text => text.trim()).sort(),
    newSong.scores.map(score => formatScore(score)).sort());
  const viewport = page.viewportSize()!;
  try {
    for (const width of [319, 320, 390, 402, 482, 760, 761, 859, 900]) {
      await page.setViewportSize({ ...viewport, width });
      await page.evaluate(async () => { await document.fonts.ready; });
      assert(await workspaceNavigation(page).isVisible(), `navigation remains visible on records at ${width}px`);
      await verifyRecordBadgeWidths(items.locator('.score-badge'), ['S+', 'SSS', 'AJ', 'CLEAR', 'CATASTROPHY']);
      await verifyRecordBadgeWidths(items.locator('.score-source'), ['国服']);
      const columns = await items.evaluateAll(rows => rows.map(row => {
        const constant = row.querySelector('.record-list-constant')!;
        const score = row.querySelector('.record-list-score')!;
        const cover = row.querySelector('.record-list-cover')!.getBoundingClientRect();
        const a = constant.getBoundingClientRect();
        const b = score.getBoundingClientRect();
        return {
          edges: [a.left, a.right, b.left, b.right,
            row.querySelector('.score-source')!.getBoundingClientRect().left,
            row.querySelector('.score-grade')!.getBoundingClientRect().left],
          fits: cover.width > 0 && Math.abs(cover.width - cover.height) <= 1
            && [row, constant, score].every(el => el.scrollWidth <= el.clientWidth + 1)
            && a.width > 0 && b.width > 0 && a.right <= b.left + 1 && row.getBoundingClientRect().right <= innerWidth + 1,
        };
      }));
      assert(columns.length === DIFFICULTIES.length && columns.every(({ edges, fits }) =>
        fits && edges.every((x, i) => Math.abs(x - columns[0].edges[i]) <= 1)),
        `record constants and scores must fit fixed aligned columns at ${width}px`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
  const ult = page.locator(`.record-list-item[data-chart-key="${newUltKey}"]`);
  assert.equal(await ult.locator('.rating-cell').getAttribute('data-tier'), 'kiwami');
  assert.equal(await ult.locator('.score-source').textContent(), '国服');
  assert.deepEqual(await ult.locator('.score-badge').allTextContents(), ['SSS', 'AJ']);
  await ult.locator('.record-list-cover').click();
  await page.getByRole('button', { name: '关闭歌曲详情' }).click();
  const toggle = ult.locator('.record-list-toggle');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const details = ult.locator('.record-list-details');
  assert.deepEqual(await details.locator('.record-goal-track span').allTextContents(), ['SS+', 'SSS', 'SSS+']);
  assert.match(await details.locator('.record-goal p').innerText(), /1,500.*SSS\+.*\+0\.1500/s);
  assert.equal(await details.getByRole('button', { name: /^(录入分数|修改分数|删除)$/ }).count(), 0);
  await details.getByRole('button', { name: '容错', exact: true }).click();
  const calculator = page.getByRole('dialog', { name: `${newSong.title} ULT 容错计算` });
  await calculator.getByRole('button', { name: '关闭容错计算' }).click();
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert(!(await details.isVisible()));
}

async function verifyRecordSortingAndTable(page: Page) {
  const viewport = page.viewportSize()!;
  try {
    await page.setViewportSize({ ...viewport, width: 1440 });
    await page.getByRole('columnheader', { name: '歌曲' }).waitFor();
    const rows = page.locator('.records-catalog-table tbody tr[data-chart-key]');
    await verifyRecordBadgeWidths(rows.locator('.score-badges .score-badge:visible'), ['S+', 'SSS', 'CLEAR', 'CATASTROPHY']);
    await verifyRecordBadgeWidths(rows.locator('.records-source-cell .score-source'), ['国服']);
    await verifyRecordBadgeWidths(rows.locator('.records-difficulty-cell .diff-tag'), DIFFICULTIES);
    assert.equal(await rows.locator('.records-chart-value:visible').count(), 0);
    const badgeRows = await rows.locator('.score-badges:visible').evaluateAll(strips => strips.map(strip => {
      const row = strip.closest('tr')!.getBoundingClientRect();
      const group = strip.getBoundingClientRect();
      const badges = Array.from(strip.querySelectorAll('.score-badge'), badge => badge.getBoundingClientRect());
      return {
        count: badges.length,
        fits: badges.every(box => box.left >= Math.max(group.left, row.left) - 1
          && box.right <= Math.min(group.right, row.right) + 1 && box.bottom <= Math.min(group.bottom, row.bottom) + 1
          && Math.abs(box.top - badges[0].top) <= 1),
      };
    }));
    assert(badgeRows.some(row => row.count === 2) && badgeRows.every(row => row.count <= 2 && row.fits),
      'desktop record badges fit on one row with at most two badges');
  } finally {
    await page.setViewportSize(viewport);
  }
  const items = page.locator('.record-list-item');
  await items.first().waitFor();
  const sort = page.getByRole('group', { name: '成绩排序' });
  const scoreSort = sort.getByRole('button', { name: '按分数排序' });
  const ratingSort = sort.getByRole('button', { name: '按Rating排序' });
  const ratings = items.locator('.rating-cell');
  const initial = await ratings.allTextContents();
  assert.equal(initial.length, newSong.scores.length);
  assert.deepEqual(initial, [...initial].sort((a, b) => Number(b) - Number(a)));
  await items.first().locator('.record-list-toggle').click();
  await items.first().locator('.record-list-details').waitFor();
  for (const direction of [-1, 1]) {
    await scoreSort.click();
    assert.equal(await items.locator('.record-list-details').count(), 0);
    assert.equal(await ratings.count(), newSong.scores.length);
    assert.equal(await sort.getAttribute('data-sort'), direction === -1 ? 'score-descending' : 'score-ascending');
    assert.equal(await scoreSort.getAttribute('aria-pressed'), 'true');
    assert.equal(await ratingSort.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await items.locator('.record-list-score').allTextContents(),
      [...newSong.scores].sort((a, b) => direction * (a - b)).map(score => formatScore(score)));
  }
  await ratingSort.click();
  assert.equal(await sort.getAttribute('data-sort'), 'rating-descending');
  assert.equal(await ratingSort.getAttribute('aria-pressed'), 'true');
  assert.equal(await scoreSort.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await ratings.allTextContents(), initial);
}

function titleControls(page: Page) {
  const titles = page.getByRole('region', { name: '称号', exact: true });
  const filters = titles.getByRole('group', { name: '称号筛选', exact: true });
  return {
    titles, filters,
    version: titles.locator('.workspace-section-header').getByLabel('称号版本', { exact: true }),
    difficulty: filters.getByLabel('称号难度', { exact: true }),
    plate: (name: string) => filters.getByRole('button', { name, exact: true }),
    selectedPlate: filters.getByRole('button', { pressed: true }),
    progress: titles.locator('.title-difficulty-progress'),
    byLevel: titles.getByRole('button', { name: '改为按等级分组', exact: true }),
    byProgress: titles.getByRole('button', { name: '改为按进度分组', exact: true }),
  };
}

async function assertNoTitlePlateCaption(trophy: Locator) {
  const captions = trophy.getByText(/^(?:S 及以上|SSS 及以上|AJ|进度预览)$/).filter({ visible: true });
  assert.equal(await captions.count(), 0, 'the title plate has no visible requirement or progress caption');
}

async function assertBundledTitleImage(image: Locator, id: number) {
  await image.waitFor();
  const { sameOrigin, path, width, height } = await image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const url = new URL(element.currentSrc);
    return { sameOrigin: url.origin === location.origin, path: url.pathname, width: element.naturalWidth, height: element.naturalHeight };
  });
  assert(sameOrigin, `title image ${id} is served by this app`);
  assert.match(path, new RegExp(`^/assets/trophy-${id}-[\\w-]+\\.png$`));
  assert.deepEqual([width, height], [608, 74]);
}

async function verifyMateRecordActions(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  const switcher = page.getByRole('group', { name: '工作台区服' });
  const cnBefore = await workspace(page);
  const jpBefore = await workspace(page, 'jp');
  const original = jpBefore.state.scores[key];
  assert(original);
  assert.equal(original.source, 'otogame');
  assert.equal(original.combo, 'aj');
  assert.equal(original.clear, 'hard');

  try {
    await page.setViewportSize({ ...viewport, width: 1180 });
    await switcher.getByRole('button', { name: '日服', exact: true }).click();
    await page.waitForURL(url => url.searchParams.get('region') === 'jp');
    await switcher.getByRole('button', { name: '日服', exact: true, pressed: true }).waitFor();
    const row = await chartRow(page, jpChart);
    const edit = row.getByRole('button', { name: '修改分数', exact: true });
    const remove = row.getByRole('button', { name: '删除', exact: true });
    const actionsHeading = page.getByRole('columnheader', { name: '操作', exact: true });
    await actionsHeading.waitFor();
    assert(await remove.isVisible());
    await edit.click();
    const dialog = page.getByRole('dialog', { name: '修改分数', exact: true });
    const score = dialog.getByLabel('分数', { exact: true });
    assert.equal(await score.inputValue(), String(original.score));
    const lowerScore = original.score - 1_000;
    await score.fill(String(lowerScore));
    await dialog.getByRole('button', { name: '保存分数', exact: true }).click();
    await row.getByText(formatScore(lowerScore), { exact: true }).waitFor();
    const editedSnapshot = await workspace(page, 'jp');
    const edited = editedSnapshot.state.scores[key];
    assert.equal(edited.score, lowerScore);
    assert.equal(edited.rating, calculateChartRating(lowerScore, jpChart.constant));
    assert.equal(edited.source, 'manual');
    assert.equal(edited.combo, original.combo);
    assert.equal(edited.clear, original.clear);
    assert.deepEqual(await workspace(page), cnBefore);

    await page.setViewportSize({ ...viewport, width: 390 });
    await expandRecord(page, key);
    await edit.click();
    assert.equal(await score.inputValue(), String(lowerScore));
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert(!(await actionsHeading.isVisible()));
    assert(await edit.isVisible() && await remove.isVisible());
    const confirmation = page.getByRole('alertdialog', { name: '删除成绩？', exact: true });
    const cancel = confirmation.getByRole('button', { name: '取消', exact: true });
    const confirm = confirmation.getByRole('button', { name: '删除成绩', exact: true });
    await remove.click();
    await cancel.and(page.locator(':focus')).waitFor();
    assert(await confirmation.getByText(jpChart.title, { exact: true }).isVisible());
    assert(await confirmation.getByText(jpChart.difficulty, { exact: true }).isVisible());
    assert(await confirmation.getByText(formatScore(lowerScore), { exact: true }).isVisible());
    assert(await confirmation.evaluate(element => {
      const { left, right } = element.getBoundingClientRect();
      return left >= 0 && right <= innerWidth && element.scrollWidth <= element.clientWidth + 1;
    }), 'delete confirmation fits on a narrow screen');

    await cancel.click();
    await confirmation.waitFor({ state: 'hidden' });
    assert.deepEqual(await workspace(page, 'jp'), editedSnapshot);

    await remove.click();
    await confirmation.waitFor();
    await page.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' });
    assert.deepEqual(await workspace(page, 'jp'), editedSnapshot);

    await remove.click();
    await page.route('**/api/workspace/actions?region=jp', route => route.fulfill({
      status: 500, json: { error: '测试删除失败' },
    }), { times: 1 });
    await confirm.click();
    await confirmation.getByRole('alert').and(confirmation.getByText('测试删除失败', { exact: true })).waitFor();
    assert.deepEqual(await workspace(page, 'jp'), editedSnapshot);
    await confirm.click();
    await confirmation.waitFor({ state: 'hidden' });
    await remove.waitFor({ state: 'detached' });
    const remainingScores = { ...jpBefore.state.scores };
    delete remainingScores[key];
    assert.deepEqual((await workspace(page, 'jp')).state, { ...jpBefore.state, scores: remainingScores });
    assert.deepEqual(await workspace(page), cnBefore);

    await selectWorkspacePanel(page, 'constants');
    const table = page.getByRole('region', { name: '定数表', exact: true });
    const version = table.getByLabel('定数表版本');
    const difficulty = table.getByLabel('定数表难度');
    const constant = table.getByLabel('定数表定数');
    const showScores = table.getByRole('button', { name: '显示成绩', exact: true });
    await version.selectOption('MATE PLUS');
    await difficulty.selectOption('MAS');
    await constant.selectOption('15.1');
    await showScores.click();
    const results = table.locator('[data-constant="15.1"] .constant-table-score-panel');
    await results.first().waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await switcher.getByRole('button', { name: '国服', exact: true }).click();
    await page.waitForURL(url => url.searchParams.get('region') === 'cn');
    await switcher.getByRole('button', { name: '国服', exact: true, pressed: true }).waitFor();
    await table.waitFor();
    assert.equal(await version.inputValue(), '');
    assert.equal(await difficulty.inputValue(), 'MAS');
    assert.equal(await constant.inputValue(), '15.1', 'recheck the constant after resetting the unavailable version');
    assert.equal(await showScores.getAttribute('aria-pressed'), 'true');
    assert.equal(await results.count(), catalog.charts.filter(item => item.difficulty === 'MAS' && item.constant === 15.1).length);
    assert.equal(await page.locator('.region-transition').count(), 0, 'reduced motion skips the transition overlay');
    assert.equal(await page.locator('.app-shell').evaluate(el => el.getAnimations({ subtree: true }).length), 0,
      'reduced motion skips region animations');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const cnRow = await chartRow(page);
    await cnRow.getByText(formatScore(cnBefore.state.scores[key].score), { exact: true }).waitFor();
    assert.equal(await cnRow.getByRole('button', { name: /^(修改分数|删除)$/ }).count(), 0);
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function verifyOverpower(page: Page) {
  const before = await workspace(page);
  await selectWorkspacePanel(page, 'overpower');
  const panel = page.getByRole('region', { name: 'OVER POWER', exact: true });
  const mode = panel.getByRole('combobox', { name: 'OP 筛选方式', exact: true });
  const version = panel.getByRole('combobox', { name: 'OP 版本', exact: true });
  const genre = panel.getByRole('combobox', { name: 'OP 分类', exact: true });
  const level = panel.getByRole('combobox', { name: 'OP 等级', exact: true });
  const filters = panel.getByRole('combobox', { name: /^OP (筛选方式|版本|分类|等级|谱面类型|游玩状态)$/ });
  assert.equal(await filters.count(), 2);
  assert.equal(await mode.inputValue(), 'version');
  assert.equal(await version.inputValue(), '');
  const summary = panel.locator('.op-summary');
  const search = panel.getByRole('searchbox', { name: '搜索 OP 乐曲', exact: true });
  const [left, right, searchBox] = await Promise.all([mode.boundingBox(), version.boundingBox(), search.boundingBox()]);
  assert(left && right && searchBox);
  assert(Math.abs(left.width - right.width) < 1 && left.height === right.height, 'OP filters have equal dimensions');
  assert(Math.abs(searchBox.width - (right.x + right.width - left.x)) < 1, 'OP search spans both columns');
  const rows = panel.locator('button.op-row');
  await verifyCalculationList(page, panel, 'op');
  const sort = panel.getByLabel('OP 降序排序');
  await sort.selectOption('remaining');
  assert.match(await rows.first().locator('.op-contribution strong').innerText(), /^\+/);
  await sort.selectOption('value');
  await search.fill(newSong.title);
  const row = rows.filter({ hasText: newSong.title });
  await version.selectOption('VERSE');
  assert.equal(await row.count(), 0, 'Unwelcome School is not in VERSE');
  await version.selectOption('X-VERSE');
  assert.equal(await row.count(), 1, 'one version takes the best chart per song');
  assert.match(await row.locator('.op-contribution').innerText(), /^86\.00\s+\/ 90\.00$/);

  await mode.selectOption('genre');
  assert.equal(await filters.count(), 2);
  assert.equal(await genre.inputValue(), '');
  await genre.selectOption('原创');
  assert.equal(await row.count(), 0);
  await genre.selectOption('其他游戏');
  assert.equal(await row.count(), 1, 'one genre takes the best chart per song');
  assert.match(await row.locator('.op-contribution').innerText(), /^86\.00\s+\/ 90\.00$/);

  await mode.selectOption('level');
  assert.equal(await filters.count(), 2);
  assert.equal(await level.inputValue(), '');
  await level.selectOption('14+');
  await search.fill('Dreadnought');
  const sameLevel = rows.filter({ hasText: 'Dreadnought' });
  assert.equal(await sameLevel.count(), 1, 'matching MAS and ULT charts contribute only once');
  await sameLevel.click();
  const sameTrial = page.getByRole('dialog', { name: 'Dreadnought OP 试算', exact: true });
  const charts = sameTrial.getByRole('group', { name: '试算谱面' });
  assert.equal(await charts.getByRole('button').count(), 2);
  for (const difficulty of [/^MAS/, /^ULT/]) {
    const button = charts.getByRole('button', { name: difficulty });
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
  }
  await page.keyboard.press('Escape');
  await sameTrial.waitFor({ state: 'hidden' });

  await search.fill(newSong.title);
  await level.selectOption('13+');
  assert.match(await row.innerText(), /MAS 13\.7/);
  assert.match(await row.locator('.op-contribution').innerText(), /^73\.75\s+\/ 83\.50$/);
  await level.selectOption('14');
  assert.equal(await row.count(), 0);
  await level.selectOption('15');
  assert.match(await row.innerText(), /ULT 15\.0/);
  await search.clear();
  const total = await summary.innerText();
  await search.fill(newSong.title);
  assert.equal(await rows.count(), 1, 'only the matching ULTIMA chart remains');
  assert.match(await row.locator('.op-contribution').innerText(), /^86\.00\s+\/ 90\.00$/);
  assert.equal(await summary.innerText(), total, 'search does not change the category total');
  await row.click();
  const trial = page.getByRole('dialog', { name: `${newSong.title} OP 试算`, exact: true });
  const score = trial.getByLabel('试算分数', { exact: true });
  assert.equal(await score.inputValue(), String(newSong.scores[4]));
  await score.fill('1010001');
  assert(await trial.getByRole('alert').isVisible());
  await score.fill('1,009,540');
  assert.equal(await trial.locator('.op-trial-result strong').first().innerText(), '89.0600');
  for (const [name, value] of [['SSS+', 1_009_000], ['SSS', 1_007_500], ['满分', 1_010_000]] as const) {
    await trial.getByRole('button', { name, exact: true }).click();
    assert.equal(await score.inputValue(), String(value));
  }
  assert.match(await trial.locator('.op-trial-result').innerText(), /100\.00%/);
  assert.equal(await trial.locator('.op-forecast b').last().innerText(), '+4.0000');
  await trial.getByRole('button', { name: '关闭 OP 试算', exact: true }).click();
  await trial.waitFor({ state: 'hidden' });
  assert.equal(await summary.innerText(), total, 'trial results leave the category total intact');
  await mode.selectOption('version');
  assert.equal(await version.inputValue(), '', 'returning to version resets the previous selection');
  assert.equal(await rows.count(), 1, 'the five difficulties count only once in all songs');
  await row.click();
  assert.equal(await trial.getByRole('group', { name: '试算谱面' }).getByRole('button').count(), 5);
  await trial.getByRole('button', { name: /^MAS/ }).click();
  assert.equal(await score.inputValue(), String(newSong.scores[3]));
  await trial.getByRole('button', { name: '满分', exact: true }).click();
  assert.equal(await trial.locator('.op-forecast b').last().innerText(), '+0.0000', 'a weaker chart cannot add OP');
  await page.keyboard.press('Escape');
  await trial.waitFor({ state: 'hidden' });
  assert.deepEqual((await workspace(page)).state.scores, before.state.scores, 'OP trials cannot modify saved scores');

  await search.fill(jpLxnsChart.id);
  await mode.selectOption('level');
  await level.selectOption('15+');
  assert.match(await rows.innerText(), /MAS 15\.5/);
  const switcher = page.getByRole('group', { name: '工作台区服' });
  await switcher.getByRole('button', { name: '日服', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('region') === 'jp');
  await panel.waitFor();
  assert.equal(await workspaceNavigation(page).getByRole('button', { name: 'OP', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await search.inputValue(), jpLxnsChart.id);
  assert.equal(await level.inputValue(), '15+');
  assert.match(await rows.innerText(), /MAS 15\.6/);
  assert.match(await rows.locator('.op-contribution').innerText(), /\/ 93\.00$/);
  await rows.click();
  const jpTrial = page.getByRole('dialog', { name: /OP 试算$/ });
  await jpTrial.getByRole('button', { name: 'SSS', exact: true }).click();
  assert.equal(await jpTrial.locator('.op-trial-result strong').first().innerText(), '88.0000');
  await page.keyboard.press('Escape');
  await jpTrial.waitFor({ state: 'hidden' });

  await selectWorkspacePanel(page, 'rates');
  await verifyAchievementRates(page);
  const rates = page.getByRole('region', { name: '达成率', exact: true });
  await rates.getByLabel('达成率难度').selectOption('EXP');
  await rates.getByLabel('达成率定数').selectOption('14.0');
  assert.match(await rates.locator('.rates-stat').innerText(), /8 \/ 8 张有统计/);
  await switcher.getByRole('button', { name: '国服', exact: true }).click();
  await page.waitForURL(url => url.searchParams.get('region') === 'cn');
  await rates.waitFor();
  assert.equal(await workspaceNavigation(page).getByRole('button', { name: '达成率', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await rates.getByLabel('达成率难度').inputValue(), 'EXP');
  assert.equal(await rates.getByLabel('达成率定数').inputValue(), '14.0');
  assert.equal(await rates.getByRole('button', { name: 'SSS+', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.match(await rates.locator('.rates-stat').innerText(), /9 \/ 9 张有统计/);
  assert.equal(await rates.locator('.rates-source').innerText(), rateSource.name);
  await rates.locator('[data-chart-key="180:EXP"] .rate-row').click();
  assert.equal(await rates.locator('[data-chart-key="180:EXP"] .rate-meta b').innerText(), 'EXP 14.0');
  await page.reload();
  await page.locator('#workspace-panel-b30:visible').waitFor();
}

async function verifyAchievementRates(page: Page) {
  const panel = page.getByRole('region', { name: '达成率', exact: true });
  assert.equal(await panel.locator('.rates-source').innerText(), rateSource.name);
  assert.deepEqual(await panel.locator('.rates-legend span').allTextContents(), ['AJ', 'SSS+', 'SSS', 'SS+', '<SS+']);
  const difficulty = panel.getByLabel('达成率难度');
  const level = panel.getByLabel('达成率等级');
  const constant = panel.getByLabel('达成率定数');
  assert.equal(await level.locator('option:checked').innerText(), '14');
  assert.equal(await constant.locator('option:checked').innerText(), '全部定数');
  await difficulty.selectOption('EXP');
  assert.equal(await panel.locator('.rates-stat strong').innerText(), '78.88%');
  const top = panel.locator('.rate-item').first();
  const counts = rateCounts((await top.getAttribute('data-chart-key'))!);
  assert(counts);
  const segments = await top.locator('.rate-band').evaluateAll(bands => bands.map(band => ({
    metric: band.getAttribute('data-metric'), width: parseFloat((band as HTMLElement).style.width),
  })));
  assert.deepEqual(segments.map(segment => segment.metric), ['aj', 'sssPlus', 'sss', 'ssPlus']);
  let cumulative = 0;
  for (const [i, count] of [counts.aj, counts.sssPlus, counts.sss, counts.ssPlus].entries()) {
    cumulative += segments[i].width;
    assert(Math.abs(cumulative - count * 100 / counts.players) < 0.001, 'each boundary matches the cumulative rate');
  }
  await difficulty.selectOption('');
  await constant.selectOption('14.0');
  assert.equal(await constant.locator('option:checked').innerText(), '14.0');
  await constant.selectOption('');
  const target = panel.getByRole('button', { name: 'SSS+', exact: true });
  await target.click();
  await level.selectOption('');
  const total = jpCatalog.charts.filter(item => ['EXP', 'MAS', 'ULT'].includes(item.difficulty)).length;
  await verifyVirtualRows(page, panel, '.rates-list > li[data-chart-key]', total, {
    async middle(item) {
      await item.locator('.rate-cover').click();
      await page.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
      const row = item.locator('.rate-row');
      const top = await item.evaluate(element => element.getBoundingClientRect().top);
      await row.click();
      assert.equal(await row.getAttribute('aria-expanded'), 'true');
      assert.equal(await item.locator('.rate-details:visible dd, .rate-players:visible').count(), 4);
      assert(Math.abs(await item.evaluate(element => element.getBoundingClientRect().top) - top) < 1,
        'expanding the achievement breakdown keeps the selected row in place');
      await row.click();
      assert.equal(await row.getAttribute('aria-expanded'), 'false');
    },
  });
  const firstKey = await panel.locator('.rate-item').first().getAttribute('data-chart-key');
  await panel.getByRole('button', { name: '降序', exact: true }).click();
  assert.notEqual(await panel.locator('.rate-item').first().getAttribute('data-chart-key'), firstKey);
  await panel.getByRole('button', { name: '升序', exact: true }).click();
  await level.selectOption('14');
  const first = panel.locator('.rate-row').first();
  await first.click();
  assert.equal(await first.getAttribute('aria-expanded'), 'true');
  assert.equal(await panel.locator('.rate-details:visible dd, .rate-players:visible').count(), 4);
  await selectWorkspacePanel(page, 'constants');
  await selectWorkspacePanel(page, 'rates');
  assert.equal(await target.getAttribute('aria-pressed'), 'true');
}

async function verifyRegionSwitch(page: Page, origin: string) {
  const switcher = page.getByRole('group', { name: '工作台区服' });
  const cn = switcher.getByRole('button', { name: '国服', exact: true });
  const jp = switcher.getByRole('button', { name: '日服', exact: true });
  const cnScore = (await workspace(page)).state.scores[key];
  assert(cnScore && cnScore.score >= 975_000);
  const cnReleaseDate = catalog.releaseDates?.[key];
  const jpReleaseDate = jpCatalog.releaseDates?.[key];
  assert(cnReleaseDate && jpReleaseDate && cnReleaseDate !== jpReleaseDate);

  async function verifyRegionSongDetails(row: Locator, region: '国服' | '日服', score: number, otherScore: number, releaseDate: string) {
    assert.notEqual(score, otherScore);
    await row.getByRole('button', { name: `打开歌曲详情：${chart.title}`, exact: true }).click();
    const details = page.getByRole('dialog', { name: chart.title, exact: true });
    assert.equal(await details.locator('span.song-details-region').textContent(), region);
    const chartDetails = details.locator(`.song-details-${chart.difficulty.toLowerCase()}`);
    assert.equal(await chartDetails.getByLabel(`${chart.difficulty} 成绩`, { exact: true }).textContent(), formatScore(score));
    assert.equal(await details.getByText(formatScore(otherScore), { exact: true }).count(), 0);
    const date = details.locator('.song-details-metadata time');
    assert.equal(await date.getAttribute('datetime'), releaseDate);
    assert.equal(await date.textContent(), releaseDate.replaceAll('-', '/'));
    assert.equal(await chartDetails.locator('.song-details-designer bdi').textContent(),
      region === '国服' ? chart.noteDesigner : jpChart.noteDesigner);
    await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
  }

  await cn.and(switcher.getByRole('button', { pressed: true })).waitFor();
  const allowWorkspace = Promise.withResolvers<void>();
  await page.route('**/api/workspace?region=jp', async route => {
    await allowWorkspace.promise;
    await route.continue();
  }, { times: 1 });
  const wordmark = page.locator('.brand-wordmark');
  const transition = page.locator('.region-transition');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  const before = await wordmark.boundingBox();
  try {
    await jp.click();
    await page.waitForURL(url => url.searchParams.get('region') === 'jp');
    await page.getByRole('status').filter({ hasText: '正在读取本地数据…' }).waitFor();
    assert.equal(await transition.getAttribute('data-region'), 'jp');
    assert(await transition.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.left === 0 && box.top === 0 && box.width === innerWidth && box.height === innerHeight
        && getComputedStyle(el).backdropFilter.includes('blur(');
    }), 'the destination blur covers the viewport while its workspace loads');
    const mark = transition.locator('img.region-mark');
    assert(await mark.evaluate(async (el: HTMLImageElement) => {
      await el.decode();
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return right > left && bottom > top && left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
    }), 'the destination mark fits inside the viewport');
    assert.deepEqual(await wordmark.boundingBox(), before, 'the wordmark stays in place while the next workspace loads');
    assert.equal(await page.locator('.workspace-main').count(), 0, 'no previous scores during a slow region change');
    assert(!await page.locator('.catalog-stamp time').isVisible(), 'no date from the previous catalog');
  } finally {
    allowWorkspace.resolve();
  }
  await page.locator('.workspace-main').waitFor();
  await transition.waitFor({ state: 'detached' });
  await jp.and(switcher.getByRole('button', { pressed: true })).waitFor();
  assert.equal(await page.locator('#b30-export-actions button').count(), 4);
  assert.equal(await page.locator('#b30-export-actions').getByText('导出 OP B30 图片').count(), 0);
  assert.deepEqual(await wordmark.boundingBox(), before, 'entering the next region keeps the header aligned');
  await verifyHeaderBrand(page, jpCatalog.date);
  assert.deepEqual((await page.locator('.workspace-navigation-panel button').allTextContents()).map(name => name.trim()),
    Object.values(panelNames));
  assert.equal(await page.locator('#workspace-panel-overpower').count(), 1);
  assert.deepEqual((await workspace(page, 'jp')).state.scores, {});

  const { titles, filters, difficulty, version, plate, selectedPlate, progress, byLevel, byProgress } = titleControls(page);
  const masterCharts = titles.locator('.constant-table-results[data-difficulty="MAS"]');
  const titleChart = masterCharts.locator(`[data-chart-key="${key}"]`);
  const countCharts = (gameVersion: string) => jpCatalog.charts.filter(item => item.version === gameVersion && item.difficulty === 'MAS').length;
  const latestCompletedVersion = 'MATE';
  const mateChart = requiredChart(jpCatalog.charts.find(item => item.version === 'MATE' && item.difficulty === 'MAS'));
  const mateTitleChart = masterCharts.locator(`[data-chart-key="${chartKey(mateChart)}"]`);

  await titles.waitFor();
  assert.equal(await difficulty.inputValue(), 'EXP');
  assert.equal(await version.inputValue(), 'PLUS');
  assert.equal(await selectedPlate.textContent(), 'TRIBUTE');
  assert(await byProgress.isVisible(), 'the level view is preserved when switching region');
  await page.reload();
  await page.locator('#workspace-panel-b30:visible').waitFor();
  assert.equal(await transition.count(), 0, 'ordinary reload consumes no region transition');
  await selectWorkspacePanel(page, 'rates');
  await verifyAchievementRates(page);
  await selectWorkspacePanel(page, 'titles');
  assert.equal(await difficulty.inputValue(), 'MAS');
  assert.equal(await difficulty.locator('option[value="ULT"]').count(), 0);
  assert.equal(await version.inputValue(), latestCompletedVersion);
  assert.equal(await version.locator('option[value="MATE PLUS"]').count(), 1);
  assert.equal(await selectedPlate.textContent(), 'SPIRIT');
  assert(await byLevel.isVisible(), 'ordinary reload starts with the progress view');
  const trophy = titles.locator('.title-plate');
  const plateSizes = new Set<string>();
  const plateColors = new Set<string>();
  for (const gameVersion of [latestCompletedVersion, 'X-VERSE', 'X-VERSE-X', 'MATE PLUS']) {
    await version.selectOption(gameVersion);
    const chartTotal = countCharts(gameVersion);
    assert(chartTotal > 0);
    await progress.getByText(`0/${chartTotal}`, { exact: true }).waitFor();
    assert.equal(await masterCharts.locator('[data-chart-key]').count(), chartTotal);
    const bundled = jpCatalog.charts.filter(item => item.version === gameVersion && item.difficulty === 'MAS'
      && item.coverUrl && !catalogCoverFilename(item.coverUrl));
    for (const item of bundled) {
      const image = masterCharts.locator(`[data-chart-key="${chartKey(item)}"] img`);
      await image.scrollIntoViewIfNeeded();
      assert.match(await image.getAttribute('src') ?? '', /^\/assets\/.+\.jpg$/);
      await image.evaluate((img: HTMLImageElement) => img.decode());
    }
    for (const [selection, name] of [
      ['SPIRIT', 'Spirit'], ['TRIBUTE', 'Tribute'], ['LEGEND', 'Legend'],
    ] as const) {
      await plate(selection).click();
      const badge = trophy.locator(`strong.title-plate-name[data-plate="${selection}"]`);
      await badge.and(trophy.getByText(`${name} of ${gameVersion}`, { exact: true })).waitFor();
      const fill = await badge.evaluate(el => getComputedStyle(el).backgroundImage);
      assert.notEqual(fill, 'none');
      assert.equal(await selectedPlate.evaluate(el => getComputedStyle(el).backgroundImage), fill);
      assert(await filters.getByRole('button', { pressed: false }).evaluateAll(buttons =>
        buttons.length === 2 && buttons.every(button => getComputedStyle(button).backgroundImage === 'none')));
      plateColors.add(fill);
      plateSizes.add(await badge.evaluate(el => `${el.clientWidth}x${el.clientHeight}`));
      await assertNoTitlePlateCaption(trophy);
    }
  }
  assert.equal(plateSizes.size, 1, 'text plates keep the same size across tiers and versions');
  assert.equal(plateColors.size, 3, 'each tier has its own color');

  for (const [gameVersion, title, id] of [['CHUNITHM', 'ORIGIN', 8754], ['VERSE', 'VERSE', 9705]] as const) {
    await version.selectOption(gameVersion);
    for (const [offset, selection, name] of [[0, 'SPIRIT', 'Spirit'], [1, 'TRIBUTE', 'Tribute'], [2, 'LEGEND', 'Legend']] as const) {
      await plate(selection).click();
      const image = trophy.getByRole('img', { name: `${name} of ${title}`, exact: true });
      await assertBundledTitleImage(image, id + offset);
      await assertNoTitlePlateCaption(trophy);
    }
  }

  await version.selectOption(jpChart.version);
  await plate('SPIRIT').click();
  const sharedTotal = countCharts(jpChart.version);
  assert.equal(await titleChart.getAttribute('data-achieved'), 'false', 'The CN score must not count for the same MATE chart');
  await progress.getByText(`0/${sharedTotal}`, { exact: true }).waitFor();
  await trophy.getByRole('img', { name: 'Spirit of ORIGIN', exact: true }).waitFor();

  await selectWorkspacePanel(page, 'records');
  const showFilters = page.getByRole('button', { name: '展开筛选', exact: true });
  if (await showFilters.isVisible()) await showFilters.click();
  await verifyMobileRecordsFilterLayout(page);
  assert.equal(await page.getByRole('button', { name: '显示未游玩谱面' }).getAttribute('aria-pressed'), 'true');
  const unplayed = page.locator('.record-list-item').first();
  await unplayed.locator('.record-list-toggle').click();
  assert(await unplayed.getByRole('button', { name: '录入分数', exact: true }).isVisible());
  const row = await chartRow(page, jpChart);
  async function enterScore(target: Locator, score: number) {
    await target.getByRole('button', { name: '录入分数' }).click();
    const dialog = page.getByRole('dialog', { name: '录入分数' });
    await dialog.getByLabel('分数', { exact: true }).fill(String(score));
    await dialog.getByRole('button', { name: '保存分数' }).click();
    await target.getByText(formatScore(score), { exact: true }).waitFor();
  }
  const jpScore = 1_001_234;
  await enterScore(row, jpScore);
  const saved = (await workspace(page, 'jp')).state.scores[key];
  assert.equal(saved.score, jpScore);
  assert.equal(saved.constant, jpChart.constant);
  assert.deepEqual((await workspace(page)).state.scores[key], cnScore);
  await verifyRegionSongDetails(row, '日服', jpScore, cnScore.score, jpReleaseDate);

  await selectWorkspacePanel(page, 'titles');
  assert.equal(await version.inputValue(), jpChart.version);
  await progress.getByText(`1/${sharedTotal}`, { exact: true }).waitFor();
  assert.equal(await titleChart.getAttribute('data-achieved'), 'true');
  assert(await masterCharts.locator(`[data-group="achieved"] [data-chart-key="${key}"]`).isVisible());
  await plate('TRIBUTE').click();
  await progress.getByText(`0/${sharedTotal}`, { exact: true }).waitFor();
  assert.equal(await titleChart.getAttribute('data-achieved'), 'false');
  assert.equal((await titleChart.locator('.title-chart-meta').innerText()).replace(/\s/g, ''), '差6,266');

  await enterScore(await chartRow(page, mateChart), jpScore);
  await selectWorkspacePanel(page, 'titles');
  await version.selectOption('MATE');
  await plate('SPIRIT').click();
  await progress.getByText(`1/${countCharts('MATE')}`, { exact: true }).waitFor();
  assert.equal(await mateTitleChart.getAttribute('data-achieved'), 'true');
  assert.equal((await workspace(page, 'jp')).state.scores[chartKey(mateChart)]?.score, jpScore);
  assert.equal((await workspace(page)).state.scores[chartKey(mateChart)], undefined);
  await plate('TRIBUTE').click();
  await progress.getByText(`0/${countCharts('MATE')}`, { exact: true }).waitFor();
  assert.equal(await mateTitleChart.getAttribute('data-achieved'), 'false');

  await verifyMateLocalData(page, await chartRow(page, jpChart));

  await page.goto(origin);
  await jp.and(switcher.getByRole('button', { pressed: true })).waitFor();
  await verifyMateSourceImports(page);
  await cn.and(switcher.getByRole('button', { pressed: true })).waitFor();
  await verifyHeaderBrand(page, catalog.date);
  const cnRow = await chartRow(page);
  await cnRow.getByText(formatScore(cnScore.score), { exact: true }).waitFor();
  const importedJpScore = (await workspace(page, 'jp')).state.scores[key];
  assert(importedJpScore);
  await verifyRegionSongDetails(cnRow, '国服', cnScore.score, importedJpScore.score, cnReleaseDate);
  await verifyMateRecordActions(page);
}

async function verifyBasicFilter(page: Page) {
  const section = page.getByRole('region', { name: '全部成绩' });
  const showFilters = section.getByRole('button', { name: '展开筛选' });
  if (await showFilters.isVisible()) await showFilters.click();
  const difficulty = section.getByLabel('难度', { exact: true });
  assert.deepEqual(await difficulty.locator('option').allTextContents(), ['全部难度', 'BAS', 'ADV', 'EXP', 'MAS', 'ULT']);
  await difficulty.selectOption('BAS');
  await section.getByLabel('等级', { exact: true }).selectOption(basicLevel);
  const constant = section.getByLabel('定数', { exact: true });
  assert.deepEqual(await constant.locator('option').allTextContents(), ['全部定数', basicConstant]);
  await constant.selectOption(basicConstant);
  const row = recordRow(page, basicKey);
  await row.getByText(formatScore(basicScore), { exact: true }).waitFor();
  if (page.viewportSize()!.width > 900) assert.equal(await row.locator('[data-label="等级"]').textContent(), basicLevel);
  assert.equal(await row.locator('[data-label="定数"], .record-list-constant').textContent(), basicConstant);
  assert.equal(await row.locator('[data-label="Rating"], .record-list-toggle .rating-cell').textContent(), basicRating);
  await row.getByRole('button', { name: `打开歌曲详情：${basic.title}`, exact: true }).click();
  const details = page.getByRole('dialog', { name: basic.title });
  await details.waitFor();
  assert.equal(await details.locator('.song-details-bas .score-combo-fc').count(), 1);
  assert.equal(await details.locator('.song-details-adv .score-badge, .song-details-exp .score-badge').count(), 0);
  await verifySongDetailsCardLayout(page, details);
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
}

async function importNewSong(page: Page, settings: Locator) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), settings.getByRole('button', { name: '选择落雪 CSV / JSON', exact: true }).click(),
  ]);
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/actions' && res.request().method() === 'POST'),
    chooser.setFiles({ name: 'chunithm-scores.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      success: true, code: 0,
      data: newSong.scores.map((score, difficulty) => ({
        id: newSong.id, level_index: difficulty, score,
        ...(difficulty === 0 ? { clear: 'clear' } : {}),
        ...(difficulty === 2 || difficulty === 4 ? { full_combo: 'alljustice' } : {}),
        ...(difficulty === 1 ? { clear: 'catastrophy', full_chain: 'gold' } : {}),
      })),
    })) }),
  ]);
  assert(response.ok());
  const result = await response.json() as WorkspaceResult;
  assert.equal(result.report?.importedScores, 5);
  assert.equal(result.report?.invalidEntries, 0);
  assert.equal(result.report?.unknownCharts, 0);
  const saved = (await workspace(page)).state.scores;
  for (const [index, difficulty] of DIFFICULTIES.entries()) {
    const record = saved[`${newSong.id}:${difficulty}`];
    assert.equal(record?.source, 'lxns');
    assert.equal(record.score, newSong.scores[index]);
  }
  assert.equal(saved[`${newSong.id}:ADV`].fullChain, 'gold');
  assert.equal(saved[newUltKey].constant, 15.0);
  assert.equal(saved[newUltKey].rating, 17.0);
  assert.equal(saved[newUltKey].combo, 'aj');
}

async function verifyOpenSongDetails(page: Page) {
  const details = page.getByRole('dialog', { name: newSong.title });
  await details.waitFor();
  assert.deepEqual(await details.locator('.song-details-designer bdi').allTextContents(),
    ['じゃこレモン', 'そらいろカリン（アルバイト）', 'ポコポコヘルメット団']);
  await verifyCloseButton(details.getByRole('button', { name: '关闭歌曲详情', exact: true }));
  for (const [index, difficulty] of DIFFICULTIES.entries()) {
    const row = details.locator(`.song-details-${difficulty.toLowerCase()}`);
    const score = row.locator(`[aria-label="${difficulty} 成绩"]`);
    await score.waitFor();
    assert((await score.textContent())?.startsWith(formatScore(newSong.scores[index])));
  }
  const ultDetails = details.locator('.song-details-ult');
  assert.equal(await ultDetails.locator('[aria-label="ULT 定数"]').textContent(), newSong.ultConstant);
  const time = details.locator('.song-details-metadata > div:nth-child(2) time');
  assert.equal(await time.getAttribute('datetime'), newSong.releaseDate);
  assert.equal(await time.textContent(), newSong.releaseDate.replaceAll('-', '/'));
  assert.equal(await details.locator('.song-details-charts time').count(), 0);
  assert(await ultDetails.evaluate(element => element.scrollWidth <= element.clientWidth));
  await details.getByRole('textbox', { name: '个人别名', exact: true }).waitFor();
  await details.getByRole('button', { name: '保存个人别名', exact: true }).waitFor();
  return details;
}

async function verifyNewSongDetails(page: Page) {
  const records = page.getByRole('region', { name: '全部成绩' });
  await records.getByRole('button', { name: '清除筛选', exact: true }).click();
  await records.getByRole('searchbox', { name: '搜索' }).fill(newSong.title);
  const ult = recordRow(page, newUltKey);
  await ult.getByText(formatScore(newSong.scores[4]), { exact: true }).waitFor();
  assert.equal(await ult.locator('[data-label="定数"], .record-list-constant').textContent(), newSong.ultConstant);
  await ult.getByRole('button', { name: `打开歌曲详情：${newSong.title}`, exact: true }).click();
  const details = await verifyOpenSongDetails(page);
  assert.deepEqual(await details.locator('.song-details-adv .score-badge').allTextContents(),
    ['S+', 'CATASTROPHY']);
  await verifySongDetailsCardLayout(page, details);
  for (const difficulty of ['EXP', 'MAS', 'ULT']) {
    const chart = requiredChart(catalog.charts.find(c => c.id === newSong.id && c.difficulty === difficulty));
    const tolerance = details.getByRole('button', { name: `${difficulty} 容错计算` });
    assert.equal(await tolerance.textContent(), '容错');
    await tolerance.click();
    const calculator = page.getByRole('dialog', { name: `${newSong.title} ${difficulty} 容错计算` });
    await calculator.getByText(`${formatScore(chart.notes.total)} NOTES`, { exact: true }).waitFor();
    const limits = calculator.getByRole('table', { name: 'ATTACK 容错上限' });
    assert.deepEqual(await limits.getByRole('columnheader').allTextContents(), ['目标', 'ATK 上限']);
    if (difficulty === 'ULT') assert.deepEqual(await limits.getByRole('cell').allTextContents(), ['2–3', '9–10']);
    await calculator.getByRole('button', { name: '指定小 J' }).click();
    await calculator.getByRole('spinbutton').fill('0');
    await calculator.getByText('1,010,000', { exact: true }).waitFor();
    assert.equal(await calculator.getByRole('table').count(), 1);
    assert.doesNotMatch(await calculator.innerText(), /MISS|混合容错/);
    if (difficulty === 'ULT') {
      assert.deepEqual(await limits.getByRole('cell').allTextContents(), ['4', '10']);
      await calculator.getByRole('spinbutton').fill('217');
      assert.equal(await limits.getByRole('cell').first().innerText(), '0');
      await calculator.getByRole('button', { name: '增加小 J' }).click();
      assert.equal(await limits.getByRole('cell').first().innerText(), '已超限');
    }
    await page.keyboard.press('Escape');
    await calculator.waitFor({ state: 'hidden' });
    assert(await details.isVisible());
  }
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
  const toggle = records.getByRole('button', { name: '容错表', exact: true });
  await toggle.click();
  const table = records.getByRole('group', { name: '谱面容错表' });
  assert.equal(await table.getByRole('button').count(), 3);
  assert(await table.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const ultRow = table.getByRole('button', { name: `计算 ${newSong.title} ULT 容错` });
  assert.doesNotMatch(await table.innerText(), /MISS/);
  assert.equal(await ultRow.getAttribute('aria-description'), '小 J 22–65，SSS ATTACK 上限 9–10，SSS+ ATTACK 上限 2–3');
  await ultRow.click();
  await page.getByRole('button', { name: '关闭容错计算' }).click();
  await toggle.click();
  assert.equal(await records.getByRole('searchbox').inputValue(), newSong.title);
}

async function verifySongDetailsCardLayout(page: Page, details: Locator) {
  const viewport = page.viewportSize();
  assert(viewport);
  assert.equal(await details.evaluate(el => getComputedStyle(el).scrollbarWidth), 'none');
  const viewports = viewport.width < 600 ? [viewport, { width: 476, height: 736 }, { width: 320, height: 568 }] : [viewport];
  try {
    for (const size of viewports) {
      if (size !== viewport) await page.setViewportSize(size);
      await page.evaluate(async () => { await document.fonts.ready; });
      const aligned = await details.locator('.song-details-metadata > div').evaluateAll(cells =>
        cells.length === 3 && cells.every(cell => {
          const icon = cell.querySelector('dt svg')!.getBoundingClientRect();
          const value = document.createRange();
          value.selectNodeContents(cell.querySelector('dd')!);
          return Math.abs(icon.left - value.getBoundingClientRect().left) <= 1
            && icon.left - cell.getBoundingClientRect().left <= 20 && cell.scrollWidth <= cell.clientWidth + 1;
        }));
      assert(aligned, `song metadata is left aligned in each column at ${size.width}px`);
      const layout = await details.locator('.song-details-chart').evaluateAll(cards => cards.map(card => {
        const bounds = card.getBoundingClientRect();
        const summary = card.querySelector('.song-details-chart-summary')!.getBoundingClientRect();
        const score = card.querySelector('.song-details-score')!.getBoundingClientRect();
        const constant = card.querySelector('.song-details-constant')!.getBoundingClientRect();
        const result = card.querySelector('.song-details-chart-info')!.getBoundingClientRect();
        const credit = card.querySelector('.song-details-designer bdi');
        const lines = credit ? Array.from(credit.getClientRects()) : [];
        const badges = Array.from(card.querySelectorAll('.score-badge'), badge => {
          const box = badge.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(badge);
          const text = range.getBoundingClientRect();
          return { box, fits: summary.right <= box.left + 1 && box.right <= bounds.right + 1 && score.bottom <= box.top + 1
            && lines.every(line => line.top >= box.bottom || line.bottom <= box.top || line.right <= box.left + 1)
            && text.left >= box.left - 1 && text.right <= box.right + 1 };
        });
        return {
          height: bounds.height,
          constantRight: constant.right - bounds.left,
          fits: card.scrollWidth <= card.clientWidth + 1 && summary.right <= score.left + 1
            && score.right <= bounds.right + 1 && badges.every(badge => badge.fits),
          resultHeight: result.height,
          scoreAlignment: Math.abs(summary.top + summary.height / 2 - result.top - result.height / 2),
          badgeWidths: badges.map(badge => badge.box.width),
        };
      }));
      assert.equal(layout.length, DIFFICULTIES.length);
      const [first] = layout;
      const badgeWidths = layout.flatMap(card => card.badgeWidths);
      assert(badgeWidths.every(width => Math.abs(width - badgeWidths[0]) < 1),
        `song details badge widths differ at ${size.width}px`);
      for (const card of layout.slice(0, 2)) {
        assert(card.height - card.resultHeight <= 27, `BAS or ADV reserves too much space at ${size.width}px`);
      }
      for (const card of layout) {
        assert(card.fits, `song details contents overlap or overflow at ${size.width}px`);
        assert(Math.abs(card.constantRight - first.constantRight) < 1, `constants misalign at ${size.width}px`);
        assert(card.scoreAlignment < 1, `song details score block misaligns at ${size.width}px`);
      }
    }
  } finally {
    if (viewports.length > 1) await page.setViewportSize(viewport);
  }
}

async function verifyGroupedRecordsLevels(page: Page) {
  const records = page.getByRole('region', { name: '全部成绩' });
  const difficulty = records.getByLabel('难度', { exact: true });
  const level = records.getByLabel('等级', { exact: true });
  const constant = records.getByLabel('定数', { exact: true });
  await records.getByRole('searchbox', { name: '搜索' }).fill(newSong.title);
  await difficulty.selectOption('ULT');
  assert.equal(await level.locator('option[value="16"]').count(), 0);
  assert.equal(await level.locator('option[value="8+"]').count(), 0);
  await level.selectOption('15');
  await constant.selectOption(newSong.ultConstant);
  const row = recordRow(page, newUltKey);
  await row.waitFor();
  if (page.viewportSize()!.width > 900) assert.equal(await row.locator('[data-label="等级"]').textContent(), '15');
  assert.equal(await row.locator('[data-label="定数"], .record-list-constant').textContent(), newSong.ultConstant);
  await difficulty.selectOption('BAS');
  assert.equal(await level.inputValue(), '');
  assert.equal(await constant.inputValue(), '');
  assert.equal(await level.locator('option[value="15"]').count(), 0);
  assert.equal(await level.locator('option[value="7+"]').count(), 1);
}

async function verifyNewSongConstantTable(page: Page, gridColumns: { covers: number; scores: number }, extraWidths: number[] = []) {
  await selectWorkspacePanel(page, 'constants');
  const table = page.getByRole('region', { name: '定数表' });
  const exportButton = table.locator('.workspace-section-header').getByRole('button', { name: '导出图片', exact: true });
  const showScores = table.locator('.constant-table-filters').getByRole('button', { name: '显示成绩', exact: true });
  const version = table.getByLabel('定数表版本', { exact: true });
  const constants = table.getByLabel('定数表定数', { exact: true });
  const results = table.locator('.constant-table-results');
  const defaultGrid = table.getByRole('list', { name: '14.0 定数谱面', exact: true });
  const countColumns = () => defaultGrid.evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(/\s+/).length);
  const scorePanel = defaultGrid.locator('.constant-table-score-panel').first();
  const viewport = page.viewportSize();
  assert(viewport);

  async function verifyStats() {
    const groups = await results.locator('.constant-table-group[data-constant]').evaluateAll(elements => elements.map(group => {
      const count = group.querySelectorAll('.constant-table-card').length;
      const stats = group.querySelector('h3 + .constant-table-stats[role="group"]');
      const sections = Array.from(group.querySelectorAll<HTMLElement>('.constant-stat'), section => {
        const rect = section.getBoundingClientRect();
        const bar = section.querySelector('.constant-stat-bar')?.getBoundingClientRect();
        const entries = Array.from(section.querySelectorAll<HTMLElement>('.constant-stat-bar > [data-band]'), segment =>
          [segment.dataset.band!, Number(segment.style.flexGrow)] as const);
        return {
          kind: section.dataset.stat, title: section.querySelector('.constant-stat-heading')!.textContent!, counts: Object.fromEntries(entries),
          fits: bar && bar.width > 0 && bar.height > 0 && rect.left >= -1 && rect.right <= innerWidth + 1
            && section.scrollWidth <= section.clientWidth + 1,
          top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height,
        };
      });
      return { constant: group.getAttribute('data-constant'), count, sections,
        placed: stats?.nextElementSibling?.matches('.constant-table-grid') && stats.scrollWidth <= stats.clientWidth + 1 };
    }));
    assert(groups.length > 0);
    for (const { constant, count, sections, placed } of groups) {
      if (!count) {
        assert.equal(sections.length, 0);
        continue;
      }
      assert(placed, `statistics precede the ${constant} chart grid without overflow`);
      assert.deepEqual(sections.map(section => section.kind), ['grade', 'lamp']);
      const [grade, lamp] = sections;
      assert(grade.title.includes('分数达成') && lamp.title.includes('完成情况'));
      for (const section of sections) {
        assert(section.fits, `${constant} ${section.kind} bar is visible and fits its column`);
        const values = Object.values(section.counts);
        assert(values.every(value => Number.isInteger(value) && value > 0));
        assert.equal(values.reduce((sum, value) => sum + value, 0), count, `${constant} ${section.kind} counts only this group`);
      }
      const width = page.viewportSize()!.width;
      assert(Math.abs(grade.width - lamp.width) <= 1 && Math.abs(grade.height - lamp.height) <= 1,
        `constant-table statistics have equal dimensions at ${width}px`);
      assert(width > 760 ? Math.abs(grade.top - lamp.top) <= 1 && grade.right <= lamp.left + 1
        : grade.bottom <= lamp.top + 1 && Math.abs(grade.left - lamp.left) <= 1,
        `constant-table statistics layout at ${width}px`);
    }
    return groups.map(group => group.sections.map(section => section.counts));
  }

  for (const width of [viewport.width, ...extraWidths]) {
    if (width !== viewport.width) await page.setViewportSize({ ...viewport, width });
    const exportAlignment = await exportButton.evaluate(button => {
      const header = button.parentElement!;
      const h2 = header.querySelector('h2')!.getBoundingClientRect();
      const action = button.getBoundingClientRect();
      const innerRight = header.getBoundingClientRect().right - parseFloat(getComputedStyle(header).paddingRight);
      return Math.abs(action.right - innerRight) <= 1 && Math.abs(action.y + action.height / 2 - h2.y - h2.height / 2) <= 1;
    });
    assert(exportAlignment, `constant-table export is right-aligned with the title at ${width}px`);
    const [versionBox, toggleBox] = await Promise.all([version.boundingBox(), showScores.boundingBox()]);
    assert(versionBox && toggleBox && Math.abs(versionBox.y - toggleBox.y) <= 1
      && Math.abs(versionBox.width - toggleBox.width) <= 1 && versionBox.x + versionBox.width < toggleBox.x,
    `constant-table version and score toggle share one row at ${width}px`);
    assert.equal(await countColumns(), gridColumns.covers, `cover columns at ${width}px`);
    const stats = await verifyStats();
    await showScores.click();
    await scorePanel.waitFor();
    assert.deepEqual(await verifyStats(), stats, 'displaying scores preserves the group statistics');
    assert.equal(await countColumns(), gridColumns.scores, `score columns at ${width}px`);
    await showScores.click();
    await scorePanel.waitFor({ state: 'detached' });
    assert.equal(await countColumns(), gridColumns.covers, `cover columns after toggling scores at ${width}px`);
  }
  if (extraWidths.length > 0) {
    for (const width of [320, 760, 761]) {
      await page.setViewportSize({ ...viewport, width });
      await verifyStats();
    }
    await page.setViewportSize(viewport);
  }

  const difficulty = table.getByLabel('定数表难度', { exact: true });
  const level = table.getByLabel('定数表等级', { exact: true });
  await difficulty.selectOption('ULT');
  assert.equal(await constants.inputValue(), '14.0');
  await defaultGrid.waitFor();
  const displayedDifficulties = await defaultGrid.locator('[data-difficulty]').evaluateAll(cards => cards.map(card => card.getAttribute('data-difficulty')));
  assert.deepEqual([...new Set(displayedDifficulties)], ['ULT']);
  assert(await exportButton.isEnabled());

  await constants.selectOption('');
  await results.waitFor({ state: 'detached' });
  assert(await exportButton.isDisabled());
  assert.equal(await level.locator('option[value="16"]').count(), 0);
  await level.selectOption('15');
  await version.selectOption(CATALOG_GAME_VERSION);
  assert.equal(await constants.inputValue(), '');
  assert.equal(await results.count(), 0);
  assert.deepEqual(await constants.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)), ['', 'all', newSong.ultConstant]);
  await constants.selectOption(newSong.ultConstant);
  const card = table.locator(`[data-chart-key="${newUltKey}"]`);
  await card.waitFor();
  assert.equal(await table.locator('[data-chart-key]').count(), 1);
  const [[grade, lamp]] = await verifyStats();
  assert.equal(grade.SSS, 1);
  assert.equal(lamp.aj, 1);
  const stats = results.locator('.constant-table-stats');
  const gradeToggle = stats.getByRole('button', { name: '分数达成' });
  const lampToggle = stats.getByRole('button', { name: '完成情况' });
  const gridTop = await card.evaluate(el => el.offsetTop);
  async function checkLegend(kind: 'grade' | 'lamp' | null, pinned = false) {
    const legends = stats.getByRole('tooltip');
    if (kind) {
      await stats.locator(`[data-stat="${kind}"]`).getByRole('tooltip').waitFor();
      const box = await legends.boundingBox();
      const viewportSize = page.viewportSize()!;
      assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewportSize.width && box.y + box.height <= viewportSize.height);
      const labels = await legends.locator('.constant-stat-label').allTextContents();
      assert.deepEqual(labels, kind === 'grade' ? ['SSS+', 'SSS', 'SS+', 'SS', 'S+', 'S', '<S', '未打']
        : ['AJC', 'AJ', 'FC', 'CLEAR', '未打']);
      const counts = await legends.locator('strong').allTextContents();
      assert.equal(counts[1], '1');
      assert.equal(counts.filter(value => value === '0').length, labels.length - 1);
    } else {
      await legends.waitFor({ state: 'hidden' });
    }
    assert.equal(await legends.count(), kind ? 1 : 0);
    assert.equal(await stats.locator('[aria-pressed="true"]').count(), pinned ? 1 : 0);
    assert.equal(await card.evaluate(el => el.offsetTop), gridTop, 'floating counts do not shift covers');
  }
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  await page.mouse.move(0, 0);
  await checkLegend(null);
  if (!touch) {
    await gradeToggle.hover();
    await checkLegend('grade');
    await lampToggle.hover();
    await checkLegend('lamp');
    await page.mouse.move(0, 0);
    await checkLegend(null);
  }
  const pressStats = (toggle: Locator) => touch ? toggle.tap() : toggle.click();
  await pressStats(gradeToggle);
  if (!touch) await page.mouse.move(0, 0);
  await checkLegend('grade', true);
  await verifyStats();
  for (const [band, colors] of [['SSS', GRADE_COLORS.sss], ['aj', LAMP_COLORS.aj]] as const) {
    if (band === 'aj') {
      await pressStats(lampToggle);
      await checkLegend('lamp', true);
    }
    const segment = stats.locator(`.constant-stat-bar > [data-band="${band}"]`);
    const label = stats.getByRole('tooltip').locator(`[data-band="${band}"] .constant-stat-label`);
    assert(await segment.isVisible());
    const expected = await page.evaluate(({ background, color, borderColor }) => {
      const style = document.createElement('span').style;
      Object.assign(style, { background, color, borderColor });
      return [style.backgroundImage, style.color, style.borderColor];
    }, { background: cssBackground(colors.background), color: colors.color, borderColor: colors.border });
    assert.deepEqual(await label.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundImage, style.color, style.borderTopColor];
    }), expected);
    assert.equal(await segment.evaluate(el => getComputedStyle(el).backgroundImage), expected[0]);
  }
  await pressStats(lampToggle);
  await checkLegend(null);
  await pressStats(gradeToggle);
  await page.keyboard.press('Escape');
  await checkLegend(null);
  await pressStats(lampToggle);
  await table.getByRole('heading', { name: '定数表', exact: true }).click();
  await checkLegend(null);
  assert.equal(await card.getAttribute('data-release-date'), newSong.releaseDate);
  assert.equal(await card.getAttribute('title'), `${newSong.title} · ULT ${newSong.ultConstant} · ${newSong.releaseDate}`);
  const cover = card.getByRole('button', { name: `查看歌曲详情：${newSong.title}`, exact: true });
  await cover.click();
  const coverDetails = await verifyOpenSongDetails(page);
  await coverDetails.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
  await coverDetails.waitFor({ state: 'hidden' });
  assert.equal(await showScores.getAttribute('aria-pressed'), 'false');

  await showScores.click();
  const score = card.getByText(formatScore(newSong.scores[4]), { exact: true });
  await score.waitFor();
  await card.getByText('ALL JUSTICE', { exact: true }).waitFor();
  await cover.press('Enter');
  const scoreDetails = await verifyOpenSongDetails(page);
  await page.keyboard.press('Escape');
  await scoreDetails.waitFor({ state: 'hidden' });
  await cover.and(page.locator(':focus')).waitFor({ timeout: 5000 });
  await selectWorkspacePanel(page, 'b30');
  await selectWorkspacePanel(page, 'constants');
  assert.equal(await showScores.getAttribute('aria-pressed'), 'true');
  assert.equal(await difficulty.inputValue(), 'ULT');
  assert.equal(await level.inputValue(), '15');
  assert.equal(await version.inputValue(), CATALOG_GAME_VERSION);
  assert.equal(await constants.inputValue(), newSong.ultConstant);
  assert.equal(await table.locator('[data-chart-key]').count(), 1);
  assert(await score.isVisible());

  await exportButton.click();
  const preview = page.getByRole('dialog', { name: '定数表 图片预览', exact: true });
  await preview.waitFor();
  await verifyWebPExport(preview, 'constant-table-scores');
  await preview.getByRole('button', { name: '关闭图片预览', exact: true }).click();
  await preview.waitFor({ state: 'hidden' });

  await version.selectOption('');
  await difficulty.selectOption('');
  await level.selectOption('15+');
  await constants.selectOption('all');
  await table.locator('[data-constant="15.7"] [data-chart-key]').first().waitFor();
  assert.deepEqual(await table.locator('[data-constant]').evaluateAll(groups => groups.map(group => group.getAttribute('data-constant'))),
    ['15.7', '15.6', '15.5']);
  await verifyStats();
  await difficulty.selectOption('BAS');
  assert.equal(await level.inputValue(), '');
  assert.equal(await constants.inputValue(), '');
  assert.equal(await results.count(), 0);
  assert(await exportButton.isDisabled());
  assert.equal(await level.locator('option[value="15+"]').count(), 0);
  assert(await constants.locator('option[value="all"]').evaluate(option => (option as HTMLOptionElement).disabled));
}

async function verifyTitleProgress(page: Page) {
  await selectWorkspacePanel(page, 'titles');
  const { titles, filters, difficulty, version, plate, selectedPlate, progress, byLevel, byProgress } = titleControls(page);
  const heading = titles.getByRole('heading', { name: '称号', exact: true });
  assert.deepEqual(await difficulty.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)),
    ['MAS', 'EXP', 'ADV', 'BAS']);
  assert.deepEqual(await filters.getByRole('button').allTextContents(), ['SPIRIT', 'TRIBUTE', 'LEGEND']);
  assert.equal(await selectedPlate.textContent(), 'SPIRIT');
  assert.match((await progress.textContent())?.trim() ?? '', /^\d+\/\d+$/);
  assert.equal(await titles.getByRole('button', { name: /生成|导出|显示成绩/ }).count(), 0);
  assert.equal(await difficulty.inputValue(), 'MAS');
  assert.equal(await version.inputValue(), CATALOG_GAME_VERSION);
  assert.equal(await version.locator('option[value="X-VERSE-X"]').count(), 0);
  assert.equal(await titles.locator(`[data-chart-key="${newUltKey}"]`).count(), 0);

  const viewport = page.viewportSize();
  assert(viewport);
  try {
    for (const width of viewport.width <= 700 ? [320, 377, 418] : [701, 702, 859, viewport.width]) {
      await page.setViewportSize({ ...viewport, width });
      const [nameBox, versionBox, progressBox, filtersBox, legendBox, difficultyBox] = await Promise.all(
        [heading, version, progress, filters, plate('LEGEND'), difficulty].map(locator => locator.boundingBox()),
      );
      assert(nameBox && versionBox && progressBox && filtersBox && legendBox && difficultyBox);
      assert(nameBox.x + nameBox.width <= versionBox.x
        && Math.abs(nameBox.y + nameBox.height / 2 - versionBox.y - versionBox.height / 2) <= 1,
        `the title and version share the header at ${width}px`);
      assert(versionBox.y + versionBox.height <= progressBox.y && progressBox.y + progressBox.height <= filtersBox.y,
        `the progress summary sits between the header and filters at ${width}px`);
      const tiers = await filters.getByRole('button').evaluateAll(buttons => buttons.map(button => {
        const { width, height, y } = button.getBoundingClientRect();
        return { width, height, y, fits: button.scrollWidth <= button.clientWidth + 1 };
      }));
      assert(tiers.every(tier => tier.fits && Math.abs(tier.width - legendBox.width) < 1
        && tier.height === legendBox.height && tier.y === difficultyBox.y) && legendBox.x + legendBox.width <= difficultyBox.x,
      `equal title buttons fit beside the difficulty at ${width}px`);
      assert(await titles.evaluate(element => element.scrollWidth <= element.clientWidth + 1),
        `the title view fits without horizontal scrolling at ${width}px`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }

  async function checkProgress(groupDifficulty: 'MAS' | 'BAS' | 'EXP', expected: number) {
    const group = titles.locator(`.constant-table-results[data-difficulty="${groupDifficulty}"]`);
    const charts = catalog.charts.filter(chart => chart.difficulty === groupDifficulty && chart.version === CATALOG_GAME_VERSION);
    await progress.getByText(`${expected}/${charts.length}`, { exact: true }).waitFor();
    assert.equal(await group.locator('[data-achieved="true"]').count(), expected);
    assert.equal(await group.locator('[data-chart-key]').count(), charts.length);
  }

  async function checkConstantOrder(group: Locator, charts: CatalogChart[]) {
    const keys = await group.locator('[data-chart-key]').evaluateAll(cards => cards.map(card => card.getAttribute('data-chart-key')!));
    const constants = new Map(charts.map(chart => [chartKey(chart), chart.constant]));
    assert.deepEqual([...keys].sort(), [...constants.keys()].sort());
    assert.deepEqual(keys.map(key => constants.get(key)),
      [...constants.values()].sort((left, right) => (right ?? 0) - (left ?? 0)),
      'charts are ordered by descending constant, with unknown constants last');
  }

  const trophy = titles.locator('.title-plate');
  const spiritBadge = trophy.locator('strong.title-plate-name[data-plate="SPIRIT"]');
  await spiritBadge.and(titles.getByText(`Spirit of ${CATALOG_GAME_VERSION}`, { exact: true })).waitFor();
  await assertNoTitlePlateCaption(trophy);
  await checkProgress('MAS', 1);
  const achieved = titles.locator('[data-group="achieved"]');
  assert(await achieved.locator(`[data-chart-key="${newSong.id}:MAS"]`).isVisible(), 'achieved charts start expanded');
  assert.equal(await achieved.getByRole('button', { name: /收起|展开/ }).count(), 0);
  assert.equal(await titles.locator('[data-group="remaining"]').count(), 0);
  const unplayed = catalog.charts.filter(chart => chart.version === CATALOG_GAME_VERSION
    && chart.difficulty === 'MAS' && chart.id !== newSong.id);
  await checkConstantOrder(titles.locator('[data-group="unplayed"]'), unplayed);

  await byLevel.click();
  const levelGroups = titles.locator('[data-difficulty="MAS"] [data-level]');
  assert.deepEqual(await levelGroups.locator('h3 strong').allTextContents(), ['15+', '15', '14+', '14', '13+', '13', '12+']);
  const level15Charts = catalog.charts.filter(chart => chart.difficulty === 'MAS'
    && chart.level === '15' && chart.version === CATALOG_GAME_VERSION);
  await checkConstantOrder(titles.getByRole('list', { name: 'MAS 15 称号谱面', exact: true }), level15Charts);
  const master = titles.locator(`[data-level="13+"] [data-chart-key="${newSong.id}:MAS"]`);
  assert.equal(await master.getAttribute('data-achieved'), 'true');
  const overlay = master.locator('.title-cover-achieved');
  assert(await overlay.isVisible());
  const tint = await overlay.evaluate(element => {
    const [red, green, blue, alpha] = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    return green > red && green > blue && alpha > 0 && alpha < 1;
  });
  assert(tint, 'an achieved chart must show a translucent green overlay');
  await master.getByRole('button').click();
  const details = await verifyOpenSongDetails(page);
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();

  await plate('TRIBUTE').click();
  await assertNoTitlePlateCaption(trophy);
  await checkProgress('MAS', 0);
  assert.equal(await master.getAttribute('data-achieved'), 'false');
  assert.equal(await overlay.count(), 0);
  await byProgress.click();
  await checkProgress('MAS', 0);
  assert.equal(await selectedPlate.textContent(), 'TRIBUTE');
  const remaining = titles.locator(`[data-group="remaining"] [data-chart-key="${newSong.id}:MAS"]`);
  assert.equal((await remaining.locator('.title-chart-meta').innerText()).replace(/\s/g, ''), '差7,000');
  assert.equal(await achieved.count(), 0);
  await difficulty.selectOption('BAS');
  await checkProgress('BAS', 1);

  await plate('LEGEND').click();
  await assertNoTitlePlateCaption(trophy);
  await checkProgress('BAS', 0);
  await difficulty.selectOption('EXP');
  await checkProgress('EXP', 1);
  assert.equal(await titles.locator(`[data-chart-key="${newSong.id}:EXP"]`).getAttribute('data-achieved'), 'true');

  await version.selectOption('CHUNITHM');
  assert.equal(await titles.locator(`[data-chart-key="${newSong.id}:EXP"]`).count(), 0);
  for (const [selection, name, id] of [
    ['LEGEND', 'Legend of ORIGIN', 8756], ['SPIRIT', 'Spirit of ORIGIN', 8754], ['TRIBUTE', 'Tribute of ORIGIN', 8755],
  ] as const) {
    await plate(selection).click();
    const image = titles.getByRole('img', { name, exact: true });
    await assertBundledTitleImage(image, id);
  }

  await version.selectOption('PLUS');
  await byLevel.click();
  await selectWorkspacePanel(page, 'b30');
  await selectWorkspacePanel(page, 'titles');
  assert.equal(await difficulty.inputValue(), 'EXP');
  assert.equal(await version.inputValue(), 'PLUS');
  assert.equal(await selectedPlate.textContent(), 'TRIBUTE');
  assert(await byProgress.isVisible(), 'the selected grouping survives panel changes');
  await assertBundledTitleImage(titles.getByRole('img', { name: 'Tribute of ORIGIN PLUS', exact: true }), 8758);
}

async function verifyVirtualRows(page: Page, panel: Locator, selector: string, total: number, options: {
  table?: boolean;
  middle: (item: Locator, key: string) => Promise<void>;
  last?: (item: Locator) => Promise<void>;
}) {
  const position = options.table ? 'aria-rowindex' : 'aria-posinset';
  const items = panel.locator(selector);
  const row = (n: number) => panel.locator(`${selector}[${position}="${options.table ? n + 1 : n}"]`);
  const first = row(1);
  const last = row(total);
  const firstKey = await first.getAttribute('data-chart-key');
  assert(firstKey);
  if (!options.table) assert.equal(await first.getAttribute('aria-setsize'), String(total));
  else assert.equal(await panel.locator('.records-catalog-table').getAttribute('aria-rowcount'), String(total + 1));
  assert.equal(await panel.getByRole('navigation', { name: /分页/ }).count(), 0);

  async function checkWindow() {
    const keys = await items.evaluateAll(rows => rows.map(item => item.getAttribute('data-chart-key')));
    assert(keys.length > 0 && keys.length < 100, `only visible and buffered records mount, got ${keys.length}/${total}`);
    assert(keys.every(Boolean) && new Set(keys).size === keys.length);
    assert(await items.locator('img').evaluateAll(images => images.length > 0 && images.every(image => image.getAttribute('loading') === 'lazy')));
  }
  await checkWindow();
  const jump = await panel.evaluate(async (root, selector) => {
    const height = document.documentElement.scrollHeight;
    const batches: number[] = [];
    const observer = new MutationObserver(changes => {
      const added = changes.flatMap(change => Array.from(change.addedNodes))
        .filter(node => node instanceof Element && node.matches(selector));
      if (added.length) batches.push(added.length);
    });
    observer.observe(root, { childList: true, subtree: true });
    window.scrollTo({ top: height / 2, behavior: 'instant' });
    const gap = Array.from(root.querySelectorAll('.record-spacer')).find(el => {
      const box = el.getBoundingClientRect();
      return box.top < innerHeight / 2 && box.bottom > innerHeight / 2;
    });
    const tile = gap?.querySelector('td') ?? gap;
    const skeleton = gap?.getAttribute('aria-hidden') === 'true' && !!tile && getComputedStyle(tile).backgroundImage !== 'none';
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline && !document.elementFromPoint(innerWidth / 2, innerHeight * 0.75)?.closest(selector)) {
      await new Promise(requestAnimationFrame);
    }
    observer.disconnect();
    return { skeleton, batches, stable: height === document.documentElement.scrollHeight };
  }, selector);
  assert(jump.skeleton && jump.stable, `expected equal-height skeletons for ${selector} during a jump`);
  assert(jump.batches.length && jump.batches.every(size => size <= 10),
    `expected batches of at most 10 rows in ${selector}, got ${jump.batches.join(', ')}`);
  await first.waitFor({ state: 'detached' });
  await checkWindow();
  const middleKey = await items.evaluateAll((rows, { position, total }) => rows.find(item => {
    const index = Number(item.getAttribute(position));
    const box = item.getBoundingClientRect();
    return index > total * 0.4 && index < total * 0.6 && box.top >= 175 && box.bottom < innerHeight - 180;
  })?.getAttribute('data-chart-key'), { position, total });
  assert(middleKey, 'scrolling halfway brings records near the middle into view');
  const middle = panel.locator(`${selector}[data-chart-key="${middleKey}"]`);
  const top = await middle.evaluate(item => item.getBoundingClientRect().top);
  await options.middle(middle, middleKey);
  assert(Math.abs(await middle.evaluate(item => item.getBoundingClientRect().top) - top) < 2,
    `returning from details preserves the row position in ${selector}`);

  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await last.waitFor();
  await checkWindow();
  assert(await last.evaluate(item => {
    const box = item.getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight + 1;
  }), `the last row of ${selector} is reachable by scrolling the document`);
  await options.last?.(last);
  const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  assert.equal(await first.getAttribute('data-chart-key'), firstKey);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), scrollHeight,
    'moving the window preserves the list height, including any expanded row');
  if (!options.last) assert.equal(await last.count(), 0);
  return { items, first, last };
}

async function verifyCalculationList(page: Page, panel: Locator, kind: 'tolerance' | 'op') {
  const viewport = page.viewportSize()!;
  const tolerance = kind === 'tolerance';
  const selector = tolerance ? '.tolerance-table li[data-chart-key]' : '.op-list > li[data-chart-key]';
  const total = tolerance
    ? catalog.charts.filter(item => ['EXP', 'MAS', 'ULT'].includes(item.difficulty)).length
    : new Set(catalog.charts.filter(item => (item.constant ?? 0) > 0).map(item => item.id)).size;
  try {
    for (const size of [viewport, { width: 390, height: 844 }]) {
      if (size !== viewport) {
        await page.setViewportSize(size);
        // Let the list remeasure responsive rows before comparing the document height.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      }
      await verifyVirtualRows(page, panel, selector, total, {
        async middle(item) {
          await item.locator(tolerance ? '.tolerance-row' : '.op-row').click();
          const close = tolerance ? '关闭容错计算' : '关闭 OP 试算';
          await page.getByRole('button', { name: close, exact: true }).click();
        },
      });
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function verifyVirtualRecords(page: Page) {
  const panel = page.locator('#workspace-panel-records');
  const viewport = page.viewportSize()!;
  const mobile = viewport.width <= 900;
  if (mobile) await panel.getByLabel('难度', { exact: true }).selectOption('MAS');
  const total = mobile ? catalog.charts.filter(item => item.difficulty === 'MAS').length : catalog.charts.length;
  const selector = mobile ? '.record-list-item' : '.records-catalog-table tbody tr[data-chart-key]';
  const { items, first, last } = await verifyVirtualRows(page, panel, selector, total, {
    table: !mobile,
    async middle(middle, middleKey) {
      const top = await middle.evaluate(item => item.getBoundingClientRect().top);
      await middle.locator(mobile ? '.record-list-cover' : '.record-cover').click();
      await page.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
      assert(Math.abs(await middle.evaluate(item => item.getBoundingClientRect().top) - top) < 2,
        'closing song details returns to the same record');
      if (mobile) {
        const toggle = middle.locator('.record-list-toggle');
        await toggle.click();
        await middle.locator('.record-list-details').waitFor();
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
        assert(Math.abs(await middle.evaluate(item => item.getBoundingClientRect().top) - top) < 2);
        for (const size of [{ width: viewport.height, height: viewport.width }, { width: 1440, height: 900 }, viewport]) {
          await page.setViewportSize(size);
          const layout = size.width > 900 ? '.records-catalog-table tr' : '.record-list-item';
          const current = panel.locator(`${layout}[data-chart-key="${middleKey}"]`);
          await current.waitFor();
          const box = await current.boundingBox();
          assert(box && box.y + box.height > 0 && box.y < size.height,
            'switching between portrait, landscape and desktop keeps the same chart in view deep in the list');
        }
      }
    },
    last: mobile ? async last => {
      await last.locator('.record-list-toggle').click();
      const detail = await last.locator('.record-list-details').boundingBox();
      const anchor = await last.locator('.record-list-toggle').boundingBox();
      assert(detail && anchor && detail.y >= anchor.y + anchor.height - 1, 'the last row expands inline below its summary');
    } : undefined,
  });
  if (mobile) {
    await first.locator('.record-list-toggle').click();
    await first.locator('.record-list-details').waitFor();
    assert.equal(await last.count(), 0, 'the old expanded row is released when another opens');
    await panel.getByRole('searchbox').fill(chart.title);
    assert((await items.count()) > 0 && (await items.count()) < 10);
    assert.equal(await items.locator('.record-list-details').count(), 0);
    await panel.getByRole('button', { name: '清除筛选', exact: true }).click();
  }
}

async function verifyChartPreview(page: Page) {
  // Synthetic notes keep this test independent of the private MATE files.
  await page.route('**/api/covers/**', route => route.fulfill({ contentType: 'image/jpeg', body: coverJpeg }));
  const block = gzipSync(encodeChart({
    resolution: 384, bpmDef: [120, 120, 240, 80], metDef: [4, 4], total: 10, finalTick: 384 * 16,
    rows: [['SFL', 384, 384, 0.5], ['ALD', 384, 7, 2, 0, 4, 384, 11, 2, 8, 'VLT'],
      ['ALD', 384, 2, 2, 0, 1, 384, 4, 2, 5, 'DEF'],
      ['TAP', 768, 0, 4], ['HLD', 960, 4, 4, 384], ['AUL', 1344, 4, 4, 'HLD'],
      ['BPM', 384 * 4 + 48, 80], ['SFL', 384 * 4 + 48, 384, 2],
      ['BPM', 384 * 5 + 48, 240], ['BPM', 384 * 6 + 48, 120],
      ['CHR', 384 * 7, 6, 4, 'UP'], ['ASD', 384 * 7, 6, 4, 'CHR', 5, 384, 6, 4, 5, 'DEF'],
      // The join at 16.75 s must leave the previous segment below judgment.
      ['ALD', 384 * 8, 1, 2, 0, 5, 144, 1, 2, 5, 'BLK'],
      ['ALD', 384 * 8 + 144, 1, 2, 0, 5, 240, 1, 2, 5, 'BLK'],
      ['ALD', 384 * 8, 13, 2, 0, 5, 384, 13, 2, 5, 'RED'],
      ['SFL', 384 * 9, 384 * 2, 0],
      // Three adjacent slide ends with AIR triggers spanning all 16 lanes.
      ['SLD', 384 * 12, 0, 5, 384, 0, 5], ['SLD', 384 * 12, 5, 6, 384, 5, 6], ['SLD', 384 * 12, 11, 5, 384, 11, 5],
      ['AIR', 384 * 13, 0, 5, 'SLD'], ['AIR', 384 * 13, 5, 6, 'SLD'], ['AIR', 384 * 13, 11, 5, 'SLD'],
      ['TAP', 384 * 14, 1, 4], ['ASD', 384 * 14, 1, 4, 'TAP', 5, 54, 11, 4, 5, 'DEF'],
      ['CHR', 384 * 15, 2, 4, 'UP'], ['AUR', 384 * 15, 2, 4, 'CHR'],
      ['TAP', 384 * 15, 10, 4], ['ADL', 384 * 15, 10, 4, 'TAP'],
      ['TAP', 384 * 16, 0, 16]],
  }));
  const ranges: string[] = [];
  await page.route('**/chart-preview/index.json', route => route.fulfill({
    json: { version: 1, entries: {
      [key]: [0, block.length], [`${chart.id}:EXP`]: [block.length, block.length], [newUltKey]: [block.length * 2, block.length],
    } },
  }));
  await page.route('**/chart-preview/charts.bin', route => {
    const range = route.request().headers().range;
    ranges.push(range);
    return route.fulfill({
      status: 206, body: block, headers: { 'Content-Range': `${range.replace('=', ' ')}/${block.length * 3}` },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await selectWorkspacePanel(page, 'records');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  if (await button('展开筛选').isVisible()) await button('展开筛选').click();
  assert.equal(await button('显示未游玩谱面').getAttribute('aria-pressed'), 'true');
  const search = page.getByRole('searchbox', { name: '搜索' });
  await verifyVirtualRecords(page);
  await search.tap();
  assert.deepEqual(await search.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.outlineStyle, style.boxShadow];
  }), ['none', 'none'], 'touching a search field does not add a focus halo');
  await search.fill(chart.title);
  await recordRow(page, key).locator('.record-list-cover').click();
  await button('预览 MAS 谱面').waitFor();
  assert.equal(await button('预览 MAS 谱面').textContent(), '谱面');
  assert.equal(await button('预览 ULT 谱面').count(), 0);
  assert.equal(ranges.length, 0);
  await button('预览 MAS 谱面').click();
  const dialog = page.getByRole('dialog', { name: `${chart.title} 谱面预览` });
  const canvas = dialog.locator('.chart-preview-stage canvas');
  await canvas.waitFor();
  const position = dialog.getByRole('slider', { name: '谱面进度' });
  assert.equal(await position.inputValue(), '0', 'opening a chart keeps the two empty measures before the first note');
  assert(await button('上一段').isDisabled());
  assert.equal(await dialog.locator('.chart-preview-timeline span').first().textContent(), '00:00');
  const intervals = dialog.getByRole('switch', { name: '节奏', exact: true });
  const aid = (root: Locator, name: string) => root.getByRole('switch', { name, exact: true });
  const scroll = aid(dialog, '变速');
  const mirror = aid(dialog, '镜像');
  const airHeight = aid(dialog, 'AIR 高度');
  const bpm = aid(dialog, 'BPM 变化');
  const descriptions = { off: '关闭', on: '打开', effects: '打开特效提示' };
  const assertAid = async (control: Locator, mode: keyof typeof descriptions) => {
    assert.equal(await control.getAttribute('data-mode'), mode);
    assert.equal(await control.getAttribute('aria-checked'), String(mode !== 'off'));
    assert.equal(await control.getAttribute('aria-description'), descriptions[mode]);
  };
  const cycleAid = async (control: Locator, mode: keyof typeof descriptions) => {
    await control.click();
    await assertAid(control, mode);
  };
  const trackColor = (control: Locator) => control.locator('i').evaluate(async el => {
    await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
    return getComputedStyle(el).backgroundColor;
  });
  const hasColor = (layer: Locator, ...colors: number[][]) => layer.evaluate((el, colors) => {
    const canvas = el as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return colors.every(([r, g, b]) => {
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === r && data[i + 1] === g && data[i + 2] === b) return true;
      }
      return false;
    });
  }, colors);
  assert.equal(await dialog.locator('header').getByRole('switch').count(), 3);
  assert.equal(await airHeight.count(), 0, 'AIR height is a playback aid only');
  assert(await mirror.isVisible());
  assert(await hasColor(canvas, [238, 130, 238], [236, 245, 255]), 'violet and default white decorations in static view');
  await assertAid(bpm, 'off');
  assert.equal(await hasColor(canvas, [116, 244, 209]), false);
  await bpm.press('Space');
  await assertAid(bpm, 'on');
  assert.equal(await position.inputValue(), '0', 'toggling BPM with Space must not page the chart');
  assert(await hasColor(canvas, [116, 244, 209]), 'BPM markers in the score gutter');
  assert.equal(await intervals.getAttribute('aria-checked'), 'false');
  await assertAid(scroll, 'off');
  await intervals.click();
  await assertAid(scroll, 'off');
  const timeline = dialog.locator('.chart-preview-timeline canvas');
  assert.equal(await hasColor(timeline, [2, 132, 199]), false);
  await cycleAid(scroll, 'on');
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert(await dialog.locator('.chart-preview-aids, .chart-preview-controls, .chart-preview-range').evaluateAll(nodes =>
      nodes.every(el => el.scrollWidth <= el.clientWidth + 1)), `static controls fit at ${width}px`);
    const rhythm = await intervals.boundingBox();
    const mode = await button('播放谱面').boundingBox();
    assert(rhythm && mode && rhythm.x + rhythm.width <= mode.x + 1 &&
      Math.abs(rhythm.y + rhythm.height / 2 - mode.y - mode.height / 2) < 2,
      'rhythm switch sits to the left of the playback button');
  }
  assert.equal(await button('下一处变速').count(), 0);
  const speedStrip = () => timeline.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d')!;
    return [1.5, 4.5, 9.25, 10.75, 11.5].map(measure => {
      const { data } = ctx.getImageData(Math.floor(measure * el.width / 16), Math.floor(el.height * 0.91), 1, 1);
      return data[3] ? Array.from(data.slice(0, 3)) : null;
    });
  });
  const expectedStrip = [[2, 132, 199], [217, 119, 6], [224, 52, 96], [224, 52, 96], null];
  assert.deepEqual(await speedStrip(), expectedStrip, 'slow, fast and multi-measure stop spans below the waveform');
  const ordinaryColor = await trackColor(bpm);
  await cycleAid(bpm, 'effects');
  assert.notEqual(await trackColor(bpm), ordinaryColor, 'the effects track is distinct from the ordinary blue track');
  assert(await hasColor(canvas, [116, 244, 209]), 'effects retain the static BPM markers');
  await cycleAid(bpm, 'off');
  assert.deepEqual(await speedStrip(), expectedStrip, 'hiding BPM preserves the speed strip');
  await cycleAid(bpm, 'on');
  await cycleAid(scroll, 'effects');
  assert.deepEqual(await speedStrip(), expectedStrip, 'effects retain the static speed strip');
  await cycleAid(scroll, 'off');
  assert.equal(await hasColor(timeline, [224, 52, 96]), false);
  assert(await hasColor(timeline, [0, 135, 119]), 'hiding the speed strip preserves BPM ticks');
  await cycleAid(scroll, 'on');
  await position.press('ArrowRight');
  assert.equal(await position.inputValue(), '1');
  await button('上一段').click();
  const jacket = dialog.locator('.chart-preview-cover img');
  await verifyCloseButton(button('关闭谱面预览'));
  const originalCover = await page.locator('.song-details-cover img').getAttribute('src');
  assert(originalCover?.startsWith(coverPath));
  assert.equal(await jacket.getAttribute('src'), originalCover);
  await jacket.evaluate((image: HTMLImageElement) => image.decode());
  await button('下一段').click();
  assert.match((await canvas.getAttribute('aria-label'))!, /MAS 小节 6 至 11/);
  await mirror.click();
  assert.equal(await mirror.getAttribute('aria-checked'), 'true');
  await button('放大').click();
  assert.equal(await button('重置缩放').textContent(), '150%');
  await dialog.getByRole('button', { name: /^EXP / }).click();
  await canvas.waitFor();
  assert.match((await canvas.getAttribute('aria-label'))!, /EXP 小节/);
  const selectedMeasure = await position.inputValue();
  const scoreLayer = await canvas.elementHandle();
  await button('播放谱面').click();
  await button('暂停').click();
  assert.equal(await scoreLayer.evaluate(el => (el as HTMLCanvasElement).width), 0, 'release the hidden static canvas');
  await scoreLayer.dispose();
  assert(await dialog.evaluate(el => [el, el.closest('.song-details-dialog')!].every(layer =>
    getComputedStyle(layer, '::backdrop').backdropFilter === 'none')), 'playback avoids full-window backdrop blurs');
  assert.equal(await intervals.count(), 0, 'note intervals are a static preview aid only');
  const trigger = button('播放设置');
  const panel = dialog.locator('.chart-player-settings');
  const openSettings = async () => {
    await trigger.click();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    await panel.waitFor();
  };
  const closeSettings = async () => {
    await button('收起播放设置').click();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await panel.waitFor({ state: 'hidden' });
  };
  const motion = panel.getByRole('combobox', { name: '谱面运动' });
  const bpmHint = panel.getByRole('combobox', { name: 'BPM 提示' });
  const scrollHint = panel.getByRole('combobox', { name: '变速提示' });
  const brightness = panel.getByRole('group', { name: '背景亮度' });
  const wall = dialog.getByRole('slider', { name: '挡板' });
  const speed = panel.getByRole('slider', { name: '流速' });
  const speedText = () => speed.getAttribute('aria-valuetext');
  const setSpeed = (value: number) => speed.fill(String(scrollSpeeds.indexOf(value)));
  assert.equal(await dialog.locator('.chart-player-measure').textContent(), '#' + selectedMeasure.padStart(3, '0'));
  for (const [width, height] of [[320, 735], [335, 735], [568, 320], [844, 390], [1000, 521], [1180, 735], [1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await verifyCloseButton(button('关闭谱面预览'));
    assert(await dialog.evaluate(el => el.scrollHeight <= el.clientHeight + 1), `playback controls fit at ${width}×${height}`);
    assert(await dialog.locator('.chart-preview-aids, .chart-preview-stats').evaluateAll(nodes =>
      nodes.every(el => el.scrollWidth <= el.clientWidth + 1)), 'top controls and stats fit the header');
    const coverBox = await jacket.boundingBox();
    assert(coverBox && coverBox.width > 30 && Math.abs(coverBox.width - coverBox.height) < 1);
    assert.equal(await jacket.getAttribute('src'), originalCover, 'switching difficulty and mode keeps the song cover');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await panel.count(), 0);
    const layers = await canvas.evaluateAll(nodes => nodes.map(node => {
      const layer = node as HTMLCanvasElement;
      const rect = layer.getBoundingClientRect();
      const viewport = layer.closest('.chart-player-viewport')!.getBoundingClientRect();
      return {
        width: rect.width, height: rect.height, pixels: [layer.width, layer.height],
        available: Math.min(viewport.width, viewport.height * 16 / 9),
        clipped: rect.left < viewport.left - 1 || rect.top < viewport.top - 1 ||
          rect.right > viewport.right + 1 || rect.bottom > viewport.bottom + 1,
      };
    }));
    assert.equal(layers.length, 2);
    assert.deepEqual(layers[0], layers[1], 'lane and note layers must remain aligned');
    const layer = layers[0];
    assert(layer.height > 100 && Math.abs(layer.width - layer.available) < 1 && !layer.clipped);
    assert(Math.abs(layer.width * 9 / 16 - layer.height) < 1, 'playback must fit at 16:9');
    assert.equal(layer.pixels[0] * 9, layer.pixels[1] * 16);
    await openSettings();
    const settings = await panel.boundingBox();
    const live = await canvas.first().boundingBox();
    const seek = await dialog.locator('.chart-player-progress').boundingBox();
    const controls = await dialog.locator('.chart-player-controls').boundingBox();
    assert(settings && live && seek && controls && live.height > 100 && live.y + live.height <= seek.y + 1,
      `settings preserve the live preview above the seek bar at ${width}×${height}`);
    assert(Math.abs(live.width * 9 / 16 - live.height) < 1, 'opening settings preserves the 16:9 playfield');
    assert(width > height ? settings.x >= live.x + live.width - 1 : settings.y >= controls.y + controls.height - 1,
      'settings sit beside the picture in landscape and below the controls in portrait');
    assert(await dialog.locator('.chart-settings-list, .chart-player-controls').evaluateAll(nodes =>
      nodes.length === 2 && nodes.every(el => el.scrollWidth <= el.clientWidth + 1)), `controls fit at ${width}×${height}`);
    await closeSettings();
  }
  const progress = dialog.getByRole('slider', { name: '播放进度' });
  assert.equal(await progress.getAttribute('max'), '32', 'playback ends on the final judgment');
  await progress.tap();
  assert.equal(await progress.evaluate(el => getComputedStyle(el.parentElement!).outlineStyle), 'none');
  await progress.press('Home');
  const cue = dialog.locator('.chart-player-bpm');
  const directions = () => dialog.locator('.chart-player-cue[data-visible]').evaluateAll(
    nodes => nodes.map(el => [el.getAttribute('data-kind'), el.getAttribute('data-direction')]));
  assert.equal(await cue.textContent(), 'BPM120→ 80');
  const cueKinds = () => dialog.locator('.chart-player-cue').evaluateAll(nodes => nodes.map(el => el.getAttribute('data-kind')));
  assert.deepEqual(await cueKinds(), [], 'ordinary display modes do not enable effects');
  await openSettings();
  assert.equal(await motion.count(), 0, 'advanced controls start collapsed');
  assert.equal(await airHeight.count(), 0, 'AIR height is in more settings');
  assert.deepEqual(await panel.locator('.chart-setting-heading strong').allTextContents(), ['流速', '挡板', '轨道等分', '背景亮度']);
  assert.equal(await speedText(), '8.00');
  assert.equal(await wall.inputValue(), '0');
  assert.equal(await button('4 等分').getAttribute('aria-pressed'), 'true');
  assert.equal(await brightness.getByRole('button').count(), 6);
  assert.equal(await button('背景亮度 0').getAttribute('aria-pressed'), 'true');
  await panel.locator('summary').press('Space');
  assert(await button('播放').isVisible(), 'expanding more options with Space keeps the player paused');
  assert.equal(await panel.getByText(/视角|背景色/).count(), 0);
  assert.equal(await airHeight.getAttribute('aria-checked'), 'true');
  assert.equal(await motion.inputValue(), 'original');
  await bpmHint.selectOption('effects');
  assert.deepEqual(await cueKinds(), ['tempo']);
  await scrollHint.selectOption('effects');
  assert.deepEqual(await cueKinds(), ['tempo', 'scroll']);
  for (let i = 0; i < 4; i++) await button('下一小节').click();
  assert.deepEqual(await directions(), [], 'jumping over earlier speed changes does not trigger a pulse');
  await button('播放').click();
  await cue.getByText('80', { exact: true }).waitFor();
  assert.deepEqual(await directions(), [['tempo', 'down'], ['scroll', 'up']]);
  await button('暂停').click();
  assert.deepEqual(await directions(), []);
  assert.equal(await cue.textContent(), 'BPM80→ 240', 'a mid-bar tempo change immediately updates the cue');
  await progress.fill('11.05');
  await button('播放').click();
  await cue.getByText('240', { exact: true }).waitFor();
  assert.deepEqual(await directions(), [['tempo', 'up'], ['scroll', 'down']]);
  await button('暂停').click();
  await progress.press('Home');
  await button('下一小节').click();
  assert.equal(await progress.inputValue(), '2');
  assert.equal(await cue.textContent(), 'BPM120→ 80', 'seeking back restores the previous tempo');
  await bpmHint.selectOption('off');
  assert.equal(await cue.count(), 0);
  assert.equal(await dialog.locator('.chart-player-cue[data-kind="tempo"]').count(), 0);
  await bpmHint.selectOption('on');
  assert.equal(await cue.textContent(), 'BPM120→ 80');
  assert.equal(await dialog.locator('.chart-player-velocity').textContent(), '×0.5');
  const foreground = canvas.last();
  assert(await hasColor(foreground, [238, 130, 238], [236, 245, 255]), 'violet and default white decorations in playback');
  const frame = () => foreground.evaluate(el => (el as HTMLCanvasElement).toDataURL());
  const slowed = await frame();
  await airHeight.click();
  assert.equal(await airHeight.getAttribute('aria-checked'), 'false');
  assert.equal(await progress.inputValue(), '2');
  assert((await frame()) !== slowed, 'flattening the AIR path redraws the paused frame');
  await airHeight.click();
  assert((await frame()) === slowed, 'restoring AIR height preserves the projection and playback position');
  await scrollHint.selectOption('off');
  assert.equal(await dialog.locator('.chart-player-velocity').count(), 0);
  assert.equal(await dialog.locator('.chart-player-cue[data-kind="scroll"]').count(), 0);
  assert.equal(await frame(), slowed, 'hiding the readout preserves the original motion');
  await motion.selectOption('flat');
  const fixed = await frame();
  assert.notEqual(fixed, slowed, 'constant practice changes motion even with the readout off');
  await scrollHint.selectOption('on');
  assert.equal(await dialog.locator('.chart-player-velocity').textContent(), '×0.5', 'readout reports the original scroll');
  assert.equal(await frame(), fixed, 'enabling the readout does not re-enable original motion');
  await motion.selectOption('original');
  assert((await frame()) === slowed, 'the same paused frame can be restored without seeking');
  assert.deepEqual(await cueKinds(), []);
  await scrollHint.selectOption('effects');
  assert.deepEqual(await cueKinds(), ['scroll'], 'scroll effects work independently of BPM effects');
  assert.equal(await progress.inputValue(), '2');
  assert((await frame()) === slowed, 'enabling effects preserves the paused notes and scroll profile');
  await progress.fill('19');
  assert.equal(await dialog.locator('.chart-player-velocity').textContent(), '停止');
  const stopped = await frame();
  await progress.fill('21');
  assert.equal(await frame(), stopped, 'a stop must not draw moving streaks beside the lanes');
  const airSpan = async (time: string) => {
    await progress.fill(time);
    const { widths, span, track } = await foreground.evaluate((el: HTMLCanvasElement) => {
      const { width, height } = el;
      const { data } = el.getContext('2d')!.getImageData(0, 0, width, height);
      // Find the widest row of three distinct green bases, ignoring antialiased edges.
      let widths: number[] = [], span = 0, row = 0;
      for (let y = 0; y < height; y++) {
        const runs: number[] = [];
        let run = 0;
        for (let x = 0; x <= width; x++) {
          const i = (y * width + x) * 4;
          const green = data[i + 1];
          if (x < width && data[i + 3] > 145 && green > 145 && green - data[i] > 60 && green - data[i + 2] > 80) {
            run++;
          } else {
            if (run > 2) runs.push(run);
            run = 0;
          }
        }
        if (runs.length !== 3) continue;
        const total = runs[0] + runs[1] + runs[2];
        if (total > span) {
          widths = runs;
          span = total;
          row = y;
        }
      }
      const depth = ((row + 0.5) * 1080 / height - 176) / (1001 - 176);
      return { widths, span, track: width * (282 + depth * (1173 - 282)) / 1920 };
    });
    assert.equal(widths.length, 3, 'all three AIR bases are visible at ' + time);
    const [left, center, right] = widths;
    assert(Math.abs(left - right) <= 2 && center > left && Math.abs(center - (left + right) * 0.6) < 3,
      'AIR bases retain the 5:6:5 lane ratio at ' + time + 's: ' + widths);
    assert(span > track * 0.9 && span < track * 1.03, 'AIR bases span their slide ends');
    return span;
  };
  const farSpan = await airSpan('25.7');
  assert(await airSpan('25.95') > farSpan, 'AIR bases widen with the track as they approach judgment');
  // Compare the green trigger itself. The line connected to it can move independently.
  const triggerShape = () => foreground.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
    const pixels: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 114 && data[i + 1] === 245 && data[i + 2] === 37 && data[i + 3] === 255) {
        pixels.push(i / 4);
      }
    }
    return { pixels, tipY: Math.floor(pixels[0] / el.width) / el.height };
  });
  for (const time of ['7', '13.8']) {
    await progress.fill(time);
    const raised = await triggerShape();
    assert(raised.pixels.length > 50, 'the angled hold end and the long AIR start both have trigger heads');
    if (time === '7') assert(raised.tipY > 0.77 && raised.tipY < 0.90, 'the angled AIR head sits just above the hold at judgment');
    await airHeight.click();
    assert.deepEqual(await triggerShape(), raised, 'AIR height does not move or reshape the trigger at ' + time);
    await airHeight.click();
  }
  // Sample the bright green rail independently of the trigger and the lane.
  const sampleRail = (row: number) => foreground.evaluate((el: HTMLCanvasElement, row) => {
    const { data } = el.getContext('2d')!.getImageData(0, Math.floor(el.height * row), el.width, 1);
    const xs: number[] = [];
    let opacity = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > 230 && data[i + 2] < 110 && data[i + 3] > 100) {
        xs.push(i / 4);
        opacity = Math.max(opacity, data[i + 3] / 255);
      }
    }
    if (!xs.length) throw new Error('Missing AIR rail at relative height ' + row);
    return { x: (xs[0] + xs[xs.length - 1]) / 2, opacity };
  }, row);
  await progress.fill('15.5');
  assert((await sampleRail(0.62)).opacity > 0.95, 'the raised rail retains its brightness');
  const stem = await sampleRail(0.99);
  assert(stem.opacity > 0.5 && stem.opacity < 0.75, 'only the stem below the active rail is translucent');
  await airHeight.click();
  assert((await sampleRail(0.99)).opacity > 0.95, 'the flat rail stays opaque through judgment');
  await airHeight.click();
  // Crossing the trigger must not pivot an already visible diagonal rail.
  for (const speed of [8, 4]) {
    await setSpeed(speed);
    for (const mode of ['raised', 'flat']) {
      await progress.fill('27.9999');
      const before = await sampleRail(0.62);
      if (mode === 'raised') assert((await sampleRail(0.7)).opacity > 0.95, 'the approaching trigger stem stays opaque');
      await progress.fill('28.0001');
      const after = await sampleRail(0.62);
      assert(Math.abs(before.x - after.x) <= 2 && after.opacity > 0.95,
        `${mode} AIR at ${speed} moved from ${before.x} to ${after.x} at judgment`);
      if (mode === 'raised') {
        // The upright follows the mirrored lane without pulling down the airborne joint.
        const width = await foreground.evaluate((el: HTMLCanvasElement) => el.width);
        for (const elapsed of [0, 0.05, 0.12]) {
          await progress.fill(String(28 + elapsed));
          const lane = 5 - 10 * elapsed / (54 / 192);
          const center = width * (0.5 + lane * 1173 / 1920 / 16);
          const upper = await sampleRail(0.7), lower = await sampleRail(0.99);
          assert(Math.abs(upper.x - center) < 3 && Math.abs(upper.x - lower.x) <= 1,
            'vertical AIR stem follows the contact at +' + elapsed);
          // The trigger sheen still overlaps the upper sample on the exact hit frame.
          assert(lower.opacity > 0.5 && lower.opacity < 0.75, 'only the post-judgment stem fades at +' + elapsed);
        }
      }
      await airHeight.click();
    }
  }
  await setSpeed(8);
  await progress.fill('30');
  const upperGuides = () => foreground.evaluate((el: HTMLCanvasElement) => {
    // The two bare arrows sit below this band. Each raised cue has a slim
    // center line and a wider white trail on either side of it.
    const { width, height } = el;
    const unit = width * 1173 / 1920 / 16;
    const ctx = el.getContext('2d')!;
    return [-4, 4].map(lane => {
      const x = Math.round(width / 2 + lane * unit);
      const y = Math.floor(height * 0.67), rows = Math.floor(height * 0.12);
      return [x, Math.round(x + unit * 0.7)].map(column => {
        const { data } = ctx.getImageData(column, y, 1, rows);
        let count = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 25) count++;
        return count / rows;
      });
    });
  });
  const raisedGuides = await upperGuides();
  for (const [stem, trail] of raisedGuides) {
    assert(stem > 0.9 && trail > 0.1, 'both UP and DOWN draw an upper trail and a centered vertical stem');
  }
  await airHeight.click();
  assert.deepEqual(await upperGuides(), [[0, 0], [0, 0]], 'flat mode hides the raised cues');
  await airHeight.click();
  assert.deepEqual(await upperGuides(), raisedGuides, 'redrawing the paused frame restores both AIR guides');
  await progress.fill('16.75');
  // The rounded cap clips the silver rim at the last pixel on some Canvas
  // backends. Check coverage there and both sides one row above it.
  const [last, bottom, far] = await foreground.evaluate((el: HTMLCanvasElement) =>
    [el.height - 1, el.height - 2, Math.floor(el.height * 0.35)].map(y => {
      const { data } = el.getContext('2d')!.getImageData(0, y, el.width, 1);
      const colors: string[] = [];
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 35) continue;
        if (data[i] > 220 && data[i + 1] < 20) colors.push('red');
        else if (data[i] < 20 && data[i + 2] < 20) colors.push('black');
        else if (data[i] > 65 && data[i + 2] > 65) colors.push('edge');
      }
      return colors;
    }));
  assert(last.includes('black') && last.includes('red'), 'both decorations reach the bottom edge');
  const core = bottom.indexOf('black');
  assert(core > 0 && bottom.lastIndexOf('edge') > core && bottom.indexOf('edge') < core,
    'black decoration has a light edge on both sides below judgment');
  assert(bottom.includes('red') && far.includes('red'), 'colored lines keep their own hue through judgment');
  assert(bottom.filter(c => c === 'black').length > far.filter(c => c === 'black').length,
    'the black core narrows toward the horizon');
  await progress.fill('7');
  const background = canvas.first();
  const sample = (x: number, y: number) => background.evaluate((el: HTMLCanvasElement, [x, y]) =>
    Array.from(el.getContext('2d')!.getImageData(el.width * x, el.height * y, 1, 1).data.slice(0, 3)), [x, y]);
  const exterior = await sample(0.05, 0.6);
  let previous = await sample(0.46, 0.6);
  for (const level of [-1, -2, -3, -4, -5]) {
    await button('背景亮度 ' + level).click();
    const current = await sample(0.46, 0.6);
    assert(current.every((value, i) => value < previous[i]), 'each brightness step darkens the lane');
    previous = current;
  }
  assert.deepEqual(await sample(0.05, 0.6), exterior, 'brightness changes only the track');
  assert.deepEqual(await sample(0.46, 0.6), [0, 0, 0]);
  assert.notDeepEqual(await sample(0.5, 0.6), [0, 0, 0]);
  await button('关闭等分').click();
  assert.deepEqual(await sample(0.5, 0.6), [0, 0, 0]);
  const hit = 1001 / 1080;
  const lineColor = await sample(0.46, hit);
  assert(lineColor.every(value => value >= 230), 'the judgment stripe is at the reference height');
  for (const level of ['14', '15', '16']) {
    await wall.fill(level);
    assert(await hasColor(foreground, [114, 245, 37]), 'AIR remains visible at judgment with cover ' + level);
    assert.equal((await sample(0.46, hit)).every(value => value >= 230), level !== '16',
      'only the final cover hides the judgment stripe');
  }
  await wall.fill('0');
  await progress.fill('2');
  await setSpeed(14.75);
  await speed.press('PageUp');
  assert.equal(await speedText(), '15.00');
  await button('流速提高一档').click();
  assert.equal(await speedText(), '16.00');
  await button('流速降低一档').click();
  assert.equal(await speedText(), '15.00');
  await speed.press('PageDown');
  assert.equal(await speedText(), '14.00');
  await speed.press('End');
  assert.equal(await speedText(), 'SONIC');
  await setSpeed(6.5);
  await button('流速提高一档').click();
  assert.equal(await speedText(), '6.75');
  await wall.fill('5');
  await dialog.getByRole('combobox', { name: '播放倍速' }).selectOption('0.5');
  assert.equal(await progress.inputValue(), '2', 'display options must not seek the playback clock');
  assert.equal(await mirror.getAttribute('aria-checked'), 'true');
  await mirror.press('m');
  assert.equal(await mirror.getAttribute('aria-checked'), 'false');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  await button('全屏播放').click();
  await button('退出全屏').waitFor();
  assert.equal(await button('关闭谱面预览').isVisible(), false);
  assert.equal(await progress.inputValue(), '2');
  await button('退出全屏').click();
  await button('播放设置').waitFor();
  assert.equal(await progress.inputValue(), '2', 'fullscreen never resets transport');
  await button('播放').click();
  await openSettings();
  await button('4 等分').click();
  await button('关闭等分').click();
  await trigger.click();
  await panel.waitFor({ state: 'hidden' });
  assert(await button('暂停').isVisible(), 'adjusting settings and folding the panel keeps playback running');
  await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('[aria-label="播放进度"]')?.value) > 2.05);
  await button('暂停').click();
  await button('上一小节').click();
  const playerLayers = await canvas.elementHandles();
  await button('返回静态谱面').click();
  for (const layer of playerLayers) {
    assert.equal(await layer.evaluate(el => (el as HTMLCanvasElement).width), 0, 'release both playback buffers');
    await layer.dispose();
  }
  assert.equal(await intervals.getAttribute('aria-checked'), 'true', 'the static setting survives playback');
  assert.match((await canvas.getAttribute('aria-label'))!, /EXP 小节 0 至/);
  await button('播放谱面').click();
  await progress.press('End');
  assert.equal(await dialog.locator('.chart-player-measure').textContent(), '#015');
  assert(await button('下一小节').isDisabled());
  const endFrame = await frame();
  assert(await foreground.evaluate((el: HTMLCanvasElement) =>
    !el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data.some(v => v !== 0)),
    'seeking to the end leaves no note stuck on the judgment line');
  await button('上一小节').click();
  await button('下一小节').click();
  assert.equal(await progress.inputValue(), '30');
  await progress.fill('30.25');
  await button('返回静态谱面').click();
  assert.equal(await position.inputValue(), '15', 'the final page keeps its selected measure');
  assert.match((await canvas.getAttribute('aria-label'))!, /小节 12 至 15/);
  await canvas.press('ArrowUp');
  await dialog.getByRole('button', { name: /^定位小节/ }).click();
  await dialog.getByRole('spinbutton', { name: '定位小节' }).press('Enter');
  await button('缩小').click();
  await page.setViewportSize({ width: 844, height: 390 });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await position.inputValue(), '15');
  await button('播放谱面').click();
  await button('暂停').click();
  assert(Number(await progress.inputValue()) >= 30.25 && Number(await progress.inputValue()) < 31,
    'a round trip at the last bar preserves the exact sub-measure time across zoom and resize');
  await progress.fill('31.8');
  assert((await frame()) !== endFrame, 'the final chord is visible before the judgment');
  await button('播放').click();
  await button('重新播放').waitFor();
  assert.equal(await progress.inputValue(), '32');
  assert((await frame()) === endFrame, 'the final judgment clears immediately without a hit flash');
  await button('重新播放').click();
  await button('暂停').waitFor();
  await openSettings();
  assert.equal(await wall.inputValue(), '5');
  await closeSettings();
  assert.deepEqual(ranges, [`bytes=0-${block.length - 1}`, `bytes=${block.length}-${block.length * 2 - 1}`]);
  await progress.press('End');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert(await button('关闭歌曲详情').isVisible());
  await button('预览 MAS 谱面').click();
  assert.equal(await position.inputValue(), '0', 'reopening a preview starts at the beginning');
  assert.equal(await intervals.getAttribute('aria-checked'), 'true');
  await assertAid(bpm, 'on');
  await assertAid(scroll, 'effects');
  await intervals.click();
  await dialog.getByRole('button', { name: /^定位小节/ }).click();
  const measureInput = dialog.getByRole('spinbutton', { name: '定位小节' });
  await measureInput.fill('15');
  await measureInput.press('Enter');
  assert.equal(await position.inputValue(), '15');
  await button('播放谱面').click();
  await button('暂停').click();
  assert.equal(await dialog.locator('.chart-player-measure').textContent(), '#015');
  assert.equal(await dialog.getByRole('combobox', { name: '播放倍速' }).inputValue(), '1', 'rate is per preview');
  await openSettings();
  assert.equal(await speedText(), '6.75');
  assert.equal(await wall.inputValue(), '5');
  assert.equal(await button('关闭等分').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('背景亮度 -5').getAttribute('aria-pressed'), 'true');
  await button('重置播放设置').click();
  assert.equal(await speedText(), '8.00');
  assert.equal(await wall.inputValue(), '0');
  assert.equal(await button('4 等分').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('背景亮度 0').getAttribute('aria-pressed'), 'true');
  await panel.locator('summary').click();
  assert.equal(await bpmHint.inputValue(), 'off');
  assert.equal(await scrollHint.inputValue(), 'off');
  assert.equal(await dialog.locator('.chart-player-bpm, .chart-player-velocity, .chart-player-cue').count(), 0);
  await closeSettings();
  await button('关闭谱面预览').tap();
  await button('关闭歌曲详情').tap();
  await search.fill(newSong.title);
  await recordRow(page, newUltKey).locator('.record-list-cover').click();
  await button('预览 ULT 谱面').click();
  const other = page.getByRole('dialog', { name: `${newSong.title} 谱面预览` });
  await other.getByRole('slider', { name: '谱面进度' }).waitFor();
  assert.equal(await other.getByRole('switch', { name: '节奏' }).getAttribute('aria-checked'), 'false');
  await assertAid(aid(other, 'BPM 变化'), 'off');
  await assertAid(aid(other, '变速'), 'off');
  assert.equal(await other.getByRole('slider', { name: '谱面进度' }).inputValue(), '0');
  await button('关闭谱面预览').tap();
  await button('关闭歌曲详情').tap();
  const direct = page.locator(`.record-list-item[data-chart-key="${newUltKey}"]`);
  await direct.locator('.record-list-toggle').click();
  await direct.getByRole('button', { name: '谱面预览', exact: true }).click();
  await other.getByRole('slider', { name: '谱面进度' }).waitFor();
  assert.equal(await other.locator('.chart-preview-switch button[aria-pressed="true"]').getAttribute('data-difficulty'), 'ULT');
  assert.equal(await page.locator('dialog[open]').count(), 1, 'list preview bypasses song details');
  await button('关闭谱面预览').tap();
  assert(await direct.locator('.record-list-details').isVisible());
  const missing = page.locator(`.record-list-item[data-chart-key="${newSong.id}:MAS"]`);
  await missing.locator('.record-list-toggle').click();
  assert(await missing.getByRole('button', { name: '谱面预览', exact: true }).isDisabled());
  assert(!(await direct.locator('.record-list-details').isVisible()));
  await button('设置').tap();
  await verifyCloseButton(button('关闭设置'));
  assert.equal(await button('关闭设置').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineWidth), '2px',
    'keyboard navigation still shows the focus position after a tap');
  await button('查看国服落雪同步帮助').tap();
  await verifyCloseButton(button('关闭帮助'));
  assert.equal(await button('关闭帮助').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await button('关闭帮助').tap();
  await button('关闭设置').tap();
}

try {
  running = await startServer();
  browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--host-resolver-rules=MAP assets2.lxns.net ~NOTFOUND, MAP otoge-db.net ~NOTFOUND'],
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  const clean = await browser.newPage({ baseURL: running.origin, hasTouch: true });
  const cleanStart = await openWorkspace(clean, running.origin);
  assert.equal((await workspace(clean)).legacyMigrated, false, 'an empty browser must not consume the legacy migration');
  await verifyChartPreview(clean);
  assert.deepEqual(cleanStart.unexpected, []);
  await clean.close();

  const previewDesktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await verifyB30Preview(previewDesktop, running.origin, [[1440, 900], [1366, 768], [1280, 720], [859, 736], [768, 600]], true);
  const previewPhone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await verifyB30Preview(previewPhone, running.origin, [[430, 932], [390, 844], [386, 736], [376, 735], [360, 640], [320, 568], [320, 480], [844, 390], [568, 320]], false);

  const desktop = await browser.newContext({ baseURL: running.origin, viewport: { width: 1440, height: 900 } });
  await desktop.addInitScript(({ storageKey, snapshot }) => localStorage.setItem(storageKey, JSON.stringify(snapshot)), { storageKey: STORAGE_KEY, snapshot: legacy });
  const page = await desktop.newPage();
  const { unexpected } = await openWorkspace(page, running.origin);
  await verifyResponsiveHeaderLayout(page);
  await verifyWorkspaceMotion(page);
  await verifyWorkspacePanelSpacing(page);
  const migrated = await workspace(page);
  assert(migrated.legacyMigrated);
  assert.deepEqual(migrated.state.nicknameOverrides, legacy.nicknameOverrides);
  assert.deepEqual(Object.keys(migrated.state.scores), [basicKey]);
  assert.equal(migrated.state.scores[basicKey]?.source, 'lxns');
  assert.equal(migrated.state.scores[basicKey]?.score, legacy.scores[basicKey].score);
  const initialSettings = await openSettings(page);
  const cards = initialSettings.locator('.source-card');
  assert.equal(await cards.count(), 1);
  const card = cards.locator('h3');
  assert.equal(await card.textContent(), '国服 · 落雪');
  await cards.getByText('未绑定', { exact: true }).waitFor();
  assert(await cards.getByRole('button', { name: '保存 Token', exact: true }).isDisabled());
  await closeSettings(initialSettings);

  const row = await chartRow(page);
  await verifyDesktopRecordsFilterLayout(page);
  await verifyRecordsTableWidth(page);
  await row.getByText('未游玩', { exact: true }).first().waitFor();
  assert.equal(await row.getByRole('button', { name: '录入分数', exact: true }).count(), 0);
  const sourceFilter = page.getByRole('combobox', { name: '成绩来源', exact: true });
  assert.deepEqual(await sourceFilter.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)), ['', 'lxns']);
  const score = 1_005_000;
  const scoreImportSettings = await openSettings(page);
  const [scoreChooser] = await Promise.all([
    page.waitForEvent('filechooser'), scoreImportSettings.getByRole('button', { name: '选择落雪 CSV / JSON', exact: true }).click(),
  ]);
  const [scoreResponse] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/workspace/actions' && response.request().method() === 'POST'),
    scoreChooser.setFiles({ name: 'scores.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([
      { id: chart.id, level_index: DIFFICULTIES.indexOf(chart.difficulty), score },
    ])) }),
  ]);
  assert(scoreResponse.ok());
  await closeSettings(scoreImportSettings);
  await row.getByText(formatScore(score), { exact: true }).waitFor();
  assert.equal(await row.getByRole('button', { name: /^(修改分数|录入分数|删除)$/ }).count(), 0);
  assert.equal((await workspace(page)).state.scores[key].score, score);
  assert.equal((await workspace(page)).state.scores[key].source, 'lxns');
  await verifyCoverDownload(page, row.locator('.record-cover img'));

  await verifyImageNickname(page, '神秘游客');

  const syncSettings = await openSettings(page);
  await syncSettings.getByLabel('个人 API Token', { exact: true }).fill('smoke-test-token');
  await syncSettings.getByRole('button', { name: '保存 Token', exact: true }).click();
  await syncSettings.getByText(lxnsNickname, { exact: true }).waitFor();
  lxnsNickname = '落雪改名玩家';
  await syncSettings.getByRole('button', { name: '同步成绩', exact: true }).click();
  await syncSettings.getByText(lxnsNickname, { exact: true }).waitFor();
  const syncNotice = page.locator('.sync-notice');
  await syncNotice.getByRole('status').getByText('新增 0 条 · 更新 1 条', { exact: true }).waitFor();
  await closeSettings(syncSettings);
  await syncNotice.waitFor();
  await syncNotice.waitFor({ state: 'hidden', timeout: 3_000 });
  await selectWorkspacePanel(page, 'records');
  assert.equal(await page.getByRole('searchbox', { name: '搜索' }).inputValue(), chart.title);
  await row.getByText(formatScore(1_006_000), { exact: true }).waitFor();
  assert.equal((await workspace(page)).state.scores[key].source, 'lxns');
  await verifyImageNickname(page, lxnsNickname);
  const customNickname = '分表测试玩家';
  const nicknameSettings = await openSettings(page);
  const nicknameInput = nicknameSettings.getByRole('textbox', { name: '导出昵称', exact: true });
  assert.equal(await nicknameInput.getAttribute('placeholder'), lxnsNickname);
  await nicknameInput.fill(`  ${customNickname}  `);
  await nicknameSettings.getByRole('button', { name: '保存昵称', exact: true }).click();
  await nicknameSettings.getByText('导出昵称已保存。', { exact: true }).waitFor();
  await closeSettings(nicknameSettings);
  assert.equal((await workspace(page, 'jp')).exportNickname, '');
  await verifyImageNickname(page, customNickname);

  const importSettings = await openSettings(page);
  const [sourceChooser] = await Promise.all([
    page.waitForEvent('filechooser'), importSettings.getByRole('button', { name: '选择落雪 CSV / JSON', exact: true }).click(),
  ]);
  const [csvResponse] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/workspace/actions' && response.request().method() === 'POST'),
    sourceChooser.setFiles({ name: 'scores.csv', mimeType: 'text/csv', buffer: Buffer.from(
      `id,level_index,score,combo\n${basic.id},0,${basicScore},fc`,
    ) }),
  ]);
  assert(csvResponse.ok());
  await importNewSong(page, importSettings);
  await closeSettings(importSettings);
  await selectWorkspacePanel(page, 'records');
  await verifyBasicFilter(page);
  assert.equal((await workspace(page)).state.scores[basicKey].combo, 'fc');
  await verifyNewSongDetails(page);
  await verifyGroupedRecordsLevels(page);
  await verifyNewSongConstantTable(page, { covers: 10, scores: 5 });
  await verifyTitleProgress(page);
  await verifyOverpower(page);
  console.log('PASS: OP and achievement rates keep their panels and filters across regions and use the selected catalog for trials and rankings');
  assert.deepEqual(unexpected, []);
  await desktop.close();

  await running.close();
  running = undefined;
  running = await startServer();
  const phone = await browser.newPage({ baseURL: running.origin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await openWorkspace(phone, running.origin);
  await verifyIphoneSafeArea(phone);
  const cachedCover = await phone.request.get(coverPath, { maxRedirects: 0 });
  assert.equal(cachedCover.status(), 200);
  assert.equal(cachedCover.headers()['content-type'], 'image/jpeg');
  assert.deepEqual(await cachedCover.body(), coverJpeg);
  assert.equal(coverFetches, 1);
  await verifyRecordsList(phone);
  const mobileRow = await chartRow(phone);
  await mobileRow.getByText(formatScore(1_006_000), { exact: true }).waitFor();
  assert(await phone.locator('.records-browser .record-table-wrap').evaluate(element => element.scrollWidth <= element.clientWidth + 1),
    'mobile record rows must fit without horizontal scrolling');
  assert.equal(await mobileRow.getByRole('button', { name: /^(修改分数|录入分数|删除)$/ }).count(), 0);
  const mobileSettings = await openSettings(phone);
  await mobileSettings.getByText(lxnsNickname, { exact: true }).waitFor();
  const savedNickname = mobileSettings.getByRole('textbox', { name: '导出昵称', exact: true });
  assert.equal(await savedNickname.inputValue(), customNickname);
  await savedNickname.fill('');
  await mobileSettings.getByRole('button', { name: '保存昵称', exact: true }).click();
  await mobileSettings.getByText('已恢复默认导出昵称。', { exact: true }).waitFor();
  await closeSettings(mobileSettings);
  await verifyImageNickname(phone, lxnsNickname);
  await selectWorkspacePanel(phone, 'records');
  assert.equal(await phone.getByRole('searchbox', { name: '搜索' }).inputValue(), chart.title);
  await verifyBasicFilter(phone);
  await verifyNewSongDetails(phone);
  await verifyRecordSortingAndTable(phone);
  await verifyGroupedRecordsLevels(phone);
  await verifyNewSongConstantTable(phone, { covers: 4, scores: 2 }, [463, 639]);
  await verifyTitleProgress(phone);
  assert.deepEqual((await workspace(phone)).state.nicknameOverrides, legacy.nicknameOverrides);
  assert.deepEqual(mobile.unexpected, []);
  await verifyRegionSwitch(phone, running.origin);
  await verifyBottomNavigation(phone);
  assert.deepEqual(mobile.unexpected, []);
  console.log('PASS: only the current label expands and all six navigation items stay accessible after scrolling, reload and rotation');
  console.log('PASS: all 30 B30 preview cards, scores, Ratings and footer fit without scrolling on desktop and phone, including landscape');
  console.log('PASS: the iPhone safe area keeps the header, B30 panel, navigation, settings, and footer accessible');
  console.log('PASS: the wordmark and header accent align with the region and date row; navigation works on desktop and mobile');
  console.log('PASS: the catalog stamp shows only the region switcher and the current region’s catalog date side by side');
  console.log('PASS: desktop and bottom mobile navigation switch one panel at a time, preserve filters and generated results, and keep downloads and syncing in Settings');
  console.log('PASS: desktop and mobile tolerance, OP and achievement rates virtualize long lists and preserve interactions');
  console.log('PASS: desktop and mobile records virtualize scrolling, lazy-load covers and preserve detail positions');
  console.log('PASS: panel transitions follow the latest selection and respect reduced motion');
  console.log('PASS: desktop records filters and actions share equal grid columns at 1024px, 1180px, 1440px and 1536px');
  console.log('PASS: expanded records filters align their bottom actions with both columns at 390px and 859px');
  console.log('PASS: the desktop records table uses equal metadata columns and a compact score column, shrinks the song column first, and scrolls to its right edge');
  console.log('PASS: record rows align constants and scores, fit badges down to 319px and sort scores both ways before restoring Rating order');
  console.log('PASS: CN migrates only LXNS scores, hides manual score entry and filters, imports LXNS files, and persists after SQLite restart');
  console.log('PASS: custom export nicknames persist by region and override LXNS in B30 WebP images until cleared, with a guest fallback');
  console.log('PASS: LXNS token binding, score sync and JSON import of all five chart difficulties, including ULT 15.0 with its release date');
  console.log('PASS: song details use compact BAS and ADV rows, aligned constants and equal badge widths down to 320px');
  console.log('PASS: difficulty-specific level options, stale filter reset and current 15+ constants on desktop and mobile');
  console.log('PASS: constant-table filters update immediately, clear an empty constant selection, and export the current table on desktop and mobile');
  console.log('PASS: title progress, descending unplayed constants, score gaps, expanded achievements and level grouping work from 320px through desktop');
  console.log('PASS: cover download progress is shared across regions and the JP JPEG is stored once by song ID and reused after restart');
  console.log('PASS: 国服 / 日服 switches the catalog and preserves separate scores for the same chart, including after reload and JP manual entry');
  console.log('PASS: switching regions keeps the active panel and valid filters, clears unavailable versions and sources, and leaves ordinary reloads on BEST 30');
  console.log('PASS: JP records can be edited from the desktop table and deleted from mobile cards without changing CN scores');
  console.log('PASS: song details show the selected workspace region, its score, and its release date after switching');
  console.log('PASS: full-screen Settings adapts local actions and expanded source cards from 320px to 1440px and exports only JP song data for MuNET');
  console.log('PASS: MATE Settings exports a region-marked backup, confirms clearing and replacing local data without affecting CN, and reuses the shared JP cover');
  console.log('PASS: MATE Settings opens help for each source at 320px, binds/syncs/unbinds via the browser fixture, and isolates JP imports and sync from CN');
  console.log('PASS: JP Settings binds, syncs, imports CSV and JSON and unbinds LXNS independently, with scores from all four sources coexisting');
  console.log('PASS: X-VERSE and X-VERSE-X show their three title badges and progress for each available regional catalog');
  console.log('PASS: CN and JP display bundled trophy images with external requests blocked');
} finally {
  allowCoverDownload.resolve();
  try {
    await browser?.close();
  } finally {
    try { await running?.close(); } finally { await rm(dataDirectory, { recursive: true, force: true }); }
  }
}
