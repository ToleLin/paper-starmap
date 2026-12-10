// End-to-end test: drives the real desktop app the way a person would, with offline demo data.
//   node scripts/e2e/run.mjs                 test the development build (./app)
//   node scripts/e2e/run.mjs --exe <path>    test a packaged executable
// Screenshots and exported files land in .tmp/e2e/.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const exeArg = args.includes('--exe') ? path.resolve(args[args.indexOf('--exe') + 1]) : null;
const outDir = path.join(root, '.tmp', 'e2e', exeArg ? 'packaged' : 'dev');
const userData = path.join(outDir, 'userdata');
const saveDir = path.join(outDir, 'exports');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(saveDir, { recursive: true });

const results = [];
let current = '';
const ok = (name, cond, detail = '') => {
  results.push({ name, pass: Boolean(cond), detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};
const step = async (name, fn) => {
  current = name;
  try { await fn(); } catch (err) { ok(name, false, String(err?.message || err).split('\n')[0]); }
};

const launchOptions = {
  env: { ...process.env, STARMAP_AI_MOCK: '1', STARMAP_MOCK: '1', STARMAP_USER_DATA: userData, STARMAP_SAVE_DIR: saveDir, ELECTRON_ENABLE_LOGGING: '0' },
  timeout: 90000,
};
const app = exeArg
  ? await electron.launch({ ...launchOptions, executablePath: exeArg, args: [] })
  : await electron.launch({ ...launchOptions, executablePath: require('electron'), args: [path.join(root, 'app')] });
const page = await app.firstWindow();
const problems = [];
page.on('console', msg => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
page.on('pageerror', err => problems.push(`pageerror: ${err.message}`));
await page.waitForSelector('.app');
// The app follows the system language on first run; the checks below are written for the Chinese UI.
const systemLang = await page.evaluate(() => document.documentElement.lang);
await page.evaluate(() => localStorage.setItem('starmap.settings', JSON.stringify({ lang: 'zh-TW' })));
await page.reload();
await page.waitForSelector('.app');
const shot = name => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const count = sel => page.locator(sel).count();
// Effects (highlighting, closing a dialog) land a moment after the state change, and noticeably later
// when the window is in the background - so assertions about them wait instead of sampling once.
const until = (fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false);
const dialogsClosed = () => until(() => !document.querySelector('dialog[open]'));
const text = async sel => (await page.locator(sel).first().textContent())?.trim() || '';
const setWindow = (width, height) => app.evaluate(({ BrowserWindow }, size) => {
  const w = BrowserWindow.getAllWindows()[0];
  w.unmaximize();
  w.setContentSize(size.width, size.height);
}, { width, height });

await setWindow(1440, 900);
await page.waitForTimeout(300);

await step('home screen', async () => {
  ok('home: heading is shown in Traditional Chinese', (await text('h1')).includes('星圖'), await text('h1'));
  ok('home: light theme is the default', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
  ok('home: desktop bridge is available', await page.evaluate(() => typeof window.desktop === 'object' && typeof window.desktop.saveFile === 'function'));
  ok('home: six classic papers are offered', (await count('[data-classic]')) === 6);
  await shot('01-home-light');
  await page.click('[data-action="sample"]');
  await page.waitForSelector('.node', { timeout: 15000 });
  ok('home: the bundled sample starmap opens without a network', (await count('.node')) === 40 && (await count('.node.is-origin')) === 1);
  await page.click('[data-action="help-dismiss"]');
  await shot('01b-sample-real-data');
  await page.waitForTimeout(1200); // longer than the layout auto-save delay
  await page.click('.brand');
  await page.waitForSelector('.home');
  ok('home: opening the sample does not add it to the history', (await count('[data-recent]')) === 0);
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('starmap.settings') || '{}'); delete s.showHelpOnFirstGraph; localStorage.setItem('starmap.settings', JSON.stringify(s)); });
  await page.reload();
  await page.waitForSelector('.home');
});

await step('search', async () => {
  await page.fill('.searchbox-hero [data-search-input]', 'zzz-no-results');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.notice');
  ok('search: an empty result explains itself', (await text('.notice')).length > 0);
  await page.fill('[data-search-input]', 'zzz-error');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.notice-error');
  ok('search: a failed search offers a retry', (await count('.notice-error .btn-primary')) === 1);
  await page.fill('[data-search-input]', 'metasurface inverse design');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-result]');
  ok('search: results are listed', (await count('[data-result]')) >= 5, `${await count('[data-result]')} results`);
  ok('search: the thorough search is offered', (await count('[data-action="deep-search"]')) === 1);
  await shot('02-search');
});

let originTitle = '';
await step('build a starmap', async () => {
  originTitle = await text('[data-result] .result-title');
  await page.locator('[data-result] [data-action="build"]').first().click();
  await page.waitForSelector('.build-card');
  ok('build: progress screen names the origin paper', (await text('.build-origin')).includes(originTitle.slice(0, 20)));
  await page.waitForSelector('.workspace', { timeout: 30000 });
  await page.waitForSelector('.node');
  const nodes = await count('.node');
  ok('build: the map has the configured number of papers', nodes === 40, `${nodes} nodes`);
  ok('build: links are drawn', (await count('.edge')) > 30, `${await count('.edge')} links`);
  ok('build: exactly one origin, marked', (await count('.node.is-origin')) === 1);
  ok('build: the origin is selected and shown in the details pane', (await text('.details-title')) === originTitle);
  ok('build: list shows every paper', (await count('.paper-item')) === 40);
  ok('build: reading help appears on the first map', (await count('.graph-help')) === 1);
  await page.click('[data-action="help-dismiss"]');
  ok('build: reading help can be dismissed', (await count('.graph-help')) === 0);
  const visibleLabels = await page.evaluate(() => [...document.querySelectorAll('.node-label')].filter(l => l.getAttribute('display') !== 'none').length);
  ok('build: labels are drawn without flooding the map', visibleLabels >= 8 && visibleLabels <= 40, `${visibleLabels} labels`);
  const inside = await page.evaluate(() => {
    const host = document.querySelector('.graph-host').getBoundingClientRect();
    return [...document.querySelectorAll('.node-core')].every(c => { const r = c.getBoundingClientRect(); return r.left >= host.left - 1 && r.right <= host.right + 1 && r.top >= host.top - 1 && r.bottom <= host.bottom + 1; });
  });
  ok('build: the whole map fits in the view', inside);
  await shot('03-graph-light');
});

await step('map interaction', async () => {
  const id = await page.locator('.node:not(.is-origin)').first().getAttribute('data-id');
  const target = page.locator(`.node[data-id="${id}"]`);
  await target.locator('.node-hit').hover({ force: true });
  await page.waitForSelector('.graph-tip');
  ok('map: hovering a circle shows a tooltip with the title', (await text('.graph-tip-title')).length > 5);
  await target.locator('.node-hit').click({ force: true });
  const opened = await page.waitForFunction(pid => document.querySelector('[data-details]')?.dataset.details === pid, id, { timeout: 5000 }).then(() => true, () => false);
  const seen = await page.evaluate(pid => { const n = document.querySelector(`.node[data-id="${pid}"] .node-hit`).getBoundingClientRect(); const top = document.elementFromPoint(n.left + n.width / 2, n.top + n.height / 2); return { details: document.querySelector('[data-details]')?.dataset.details || null, under: `${top?.tagName}.${top?.getAttribute('class')}`, owner: top?.closest('.node')?.dataset.id || null, inner: [innerWidth, innerHeight] }; }, id);
  ok('map: clicking a circle opens its details', opened, opened ? '' : JSON.stringify({ id, ...seen }));
  ok('map: the same paper is highlighted in the list', (await page.locator(`.paper-item.is-selected`).getAttribute('data-paper')) === id);
  ok('map: its neighbourhood is emphasised', await until(() => document.querySelectorAll('.node.is-faded').length > 0 && document.querySelectorAll('.edge.is-hot').length > 0));
  ok('map: similarity breakdown is shown', (await count('.parts .meter')) === 2);
  await page.mouse.move(5, 5);
  await shot('04-node-selected');
  await page.click('[data-action="zoom-in"]');
  await page.click('[data-action="fit"]');
  await page.click('[data-action="labels"]');
  await page.waitForTimeout(300);
  const few = await page.evaluate(() => [...document.querySelectorAll('.node-label')].filter(l => l.getAttribute('display') !== 'none').length);
  ok('map: labels can be switched off (origin and selection stay)', few <= 3, `${few} labels`);
  await page.click('[data-action="labels"]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.paper-item.is-selected'));
  ok('map: Escape clears the selection', (await count('.details-empty')) === 1);
});

await step('list, tabs and table', async () => {
  await page.selectOption('[data-control="sort"]', 'year');
  const years = await page.$$eval('.paper-item:not(.is-origin) .paper-item-year', els => els.map(e => Number(e.textContent)));
  ok('list: sorting by year puts the newest first', years.every((y, i) => i === 0 || years[i - 1] >= y), years.slice(0, 5).join(','));
  await page.locator('.paper-list').focus().catch(() => {});
  await page.locator('.paper-item').nth(1).click();
  const third = await page.locator('.paper-item').nth(2).getAttribute('data-paper');
  await page.keyboard.press('ArrowDown');
  const moved = await page.waitForFunction(pid => document.querySelector('.paper-item.is-selected')?.dataset.paper === pid, third, { timeout: 5000 }).then(() => true, () => false);
  ok('list: arrow keys move the selection', moved);

  await page.click('[data-tab="prior"]');
  await page.waitForSelector('.count-pill');
  ok('prior works: listed with counts', (await count('.paper-item')) > 0);
  await page.locator('.paper-item').first().click();
  ok('prior works: selecting one highlights the map papers that cite it', await until(() => document.querySelectorAll('.node.is-focus').length >= 2), `${await count('.node.is-focus')} highlighted`);
  ok('prior works: details list those papers', (await count('.mini-item')) >= 2);
  await shot('05-prior-works');
  await page.click('[data-tab="derivative"]');
  ok('derivative works: listed', (await count('.paper-item')) > 0);
  await page.click('[data-tab="list"]');
  await page.waitForSelector('.paper-table');
  ok('table: one row per paper', (await count('.paper-table tbody tr')) === 40);
  await page.click('[data-sort="citations"]');
  const cites = await page.$$eval('.paper-table tbody td.col-citations', els => els.map(e => Number(e.textContent.replace(/[^\d]/g, ''))));
  ok('table: sorting by citations works', cites.every((c, i) => i === 0 || cites[i - 1] >= c));
  await page.locator('.paper-table tbody tr').nth(3).click();
  ok('table: clicking a row shows its details', (await count('.details-title')) === 1);
  await shot('06-table');
  await page.click('[data-tab="graph"]');
  await page.waitForSelector('.node');
});

await step('filters', async () => {
  await page.click('[data-dropdown="filters"] > button');
  await page.fill('[data-filter="text"]', 'review');
  await page.waitForSelector('.graph-badge');
  await until(() => document.querySelectorAll('.node.is-dimmed').length > 0);
  const dimmed = await count('.node.is-dimmed');
  ok('filters: non-matching papers are dimmed', dimmed > 0 && dimmed < 40, `${dimmed} dimmed`);
  ok('filters: the list only shows matches', (await count('.paper-item')) === 40 - dimmed);
  await page.fill('[data-filter="yearMin"]', '2015');
  ok('filters: a year limit narrows further', await until(n => document.querySelectorAll('.node.is-dimmed').length >= n, dimmed));
  await page.keyboard.press('Escape');
  await page.click('[data-action="clear-filters"]');
  ok('filters: clearing restores everything', await until(() => document.querySelectorAll('.node.is-dimmed').length === 0 && !document.querySelector('.graph-badge')));
});

await step('export', async () => {
  for (const format of ['bibtex', 'ris', 'csv', 'png', 'svg', 'file']) {
    await page.click('[data-dropdown="export"] > button');
    await page.click(`[data-export="${format}"]`);
    await page.waitForFunction(n => document.querySelectorAll('.toast-success').length >= n, 1, { timeout: 20000 });
    await page.waitForTimeout(250);
  }
  const files = readdirSync(saveDir);
  const find = ext => files.find(f => f.endsWith(ext));
  ok('export: six files were written', files.length === 6, files.join(', '));
  const bib = find('.bib') ? readFileSync(path.join(saveDir, find('.bib')), 'utf8') : '';
  ok('export: BibTeX has one entry per paper', (bib.match(/^@/gm) || []).length === 40);
  const csv = find('.csv') ? readFileSync(path.join(saveDir, find('.csv')), 'utf8') : '';
  ok('export: CSV has a header and 40 rows', csv.trim().split('\r\n').length === 41);
  const ris = find('.ris') ? readFileSync(path.join(saveDir, find('.ris')), 'utf8') : '';
  ok('export: RIS has 40 records', (ris.match(/^ER {2}- /gm) || []).length === 40);
  const png = find('.png') ? readFileSync(path.join(saveDir, find('.png'))) : Buffer.alloc(0);
  ok('export: PNG is a real image', png.length > 20000 && png.subarray(1, 4).toString() === 'PNG', `${png.length} bytes`);
  const svg = find('.svg') ? readFileSync(path.join(saveDir, find('.svg')), 'utf8') : '';
  ok('export: SVG contains every circle', (svg.match(/<circle/g) || []).length >= 80 && svg.startsWith('<svg'));
  const file = find('.starmap.json') ? JSON.parse(readFileSync(path.join(saveDir, find('.starmap.json')), 'utf8')) : {};
  ok('export: starmap file holds the whole map', file.format === 'paper-starmap' && file.graph?.nodes?.length === 40);
});

await step('settings, language and theme', async () => {
  await page.click('[data-action="settings"]');
  await page.waitForSelector('dialog[open] [data-setting="lang"]');
  await page.selectOption('[data-setting="lang"]', 'en');
  ok('settings: switching to English relabels the interface', (await text('dialog[open] h2')) === 'Settings' && (await text('[data-tab="prior"] .tab-label')) === 'Prior works');
  await page.locator('[data-setting="theme-dark"]').check({ force: true });
  ok('settings: dark theme applies', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  ok('settings: the recent-papers option is on by default', await page.locator('[data-setting="includeRecent"]').isChecked());
  await page.click('[data-action="settings-done"]');
  await dialogsClosed();
  await page.waitForTimeout(350);
  const fills = await page.$$eval('.node-core', els => new Set(els.map(e => e.getAttribute('fill'))).size);
  ok('settings: the map is recoloured for the dark surface', fills > 3);
  await shot('07-graph-dark-en');
  await page.click('[data-action="about"]');
  await page.waitForSelector('dialog[open] .prose');
  ok('about: explains the method and lists shortcuts', (await count('dialog[open] kbd')) >= 5);
  await shot('08-about-dark-en');
  await page.keyboard.press('Escape');
  await dialogsClosed();
  await page.click('[data-action="settings"]');
  await page.selectOption('[data-setting="lang"]', 'zh-TW');
  await page.locator('[data-setting="theme-light"]').check({ force: true });
  await page.click('[data-action="settings-done"]');
  await dialogsClosed();
  ok('settings: language and theme switch back', (await text('[data-tab="prior"] .tab-label')) === '先驅研究' && (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
});

await step('second origin, history and reopening', async () => {
  const secondId = await page.locator('.node:not(.is-origin)').nth(1).getAttribute('data-id');
  await page.evaluate(() => { window.__log = []; for (const type of ['mousedown', 'mousemove', 'mouseup', 'click']) window.addEventListener(type, e => window.__log.push(`${type} ${e.target.tagName}.${e.target.getAttribute && e.target.getAttribute('class')} owner=${e.target.closest && e.target.closest('.node') ? e.target.closest('.node').dataset.id : '-'} @${Math.round(e.clientX)},${Math.round(e.clientY)}`), true); });
  await page.locator(`.node[data-id="${secondId}"] .node-hit`).click({ force: true });
  const picked = await page.waitForFunction(pid => document.querySelector('[data-details]')?.dataset.details === pid, secondId, { timeout: 5000 }).then(() => true, () => false);
  if (!picked) {
    const seen = await page.evaluate(pid => { const n = document.querySelector(`.node[data-id="${pid}"] .node-hit`).getBoundingClientRect(); const x = n.left + n.width / 2, y = n.top + n.height / 2; const top = document.elementFromPoint(x, y); return { x, y, details: document.querySelector('[data-details]')?.dataset.details || null, under: `${top?.tagName}.${top?.getAttribute('class')}`, owner: top?.closest('.node')?.dataset.id || null, dialog: document.querySelector('dialog[open]')?.dataset.dialog || null, tab: document.querySelector('.tab.is-active')?.dataset.tab }; }, secondId);
    throw new Error(`node click did not select: ${JSON.stringify({ secondId, ...seen, log: await page.evaluate(() => window.__log), focus: await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)) })}`);
  }
  await page.click('[data-action="add-origin"]');
  await page.waitForSelector('.build-card');
  await page.waitForSelector('.workspace', { timeout: 30000 });
  await page.waitForSelector('.node');
  ok('multi-origin: the rebuilt map has two origins', (await count('.node.is-origin')) === 2);
  await page.click('[data-action="history"]');
  await page.waitForSelector('dialog[open] .history-item');
  ok('history: both maps were saved automatically', (await count('.history-item')) === 2);
  await page.locator('.history-item .history-open').nth(1).click();
  await page.waitForSelector('.workspace');
  await page.waitForFunction(() => document.querySelectorAll('.node.is-origin').length === 1);
  ok('history: an earlier map reopens instantly', (await count('.node')) === 40);
  await page.click('.brand');
  await page.waitForSelector('.home');
  ok('home: recent maps are listed', (await count('[data-recent]')) === 2);
  await page.locator('[data-recent]').first().click();
  await page.waitForSelector('.workspace');
  ok('home: a recent map opens from its card', (await count('.node')) > 0);
});

await step('AI reading guide', async () => {
  await page.locator('.paper-item').nth(1).click();
  await page.waitForSelector('[data-action="guide"]');
  ok('guide: offered in the details pane', (await page.locator('.guide').getAttribute('data-guide')) === 'empty');
  await page.click('[data-action="guide"]');
  await page.waitForSelector('.guide[data-guide="ready"]', { timeout: 15000 });
  const guideText = await text('.guide-text');
  ok('guide: the text is streamed in and shown', guideText.includes('研究問題') && guideText.includes('與起點論文的關係'), guideText.slice(0, 40));
  await page.locator('.paper-item').nth(2).click();
  await page.locator('.paper-item').nth(1).click();
  ok('guide: it is kept with the map', (await page.locator('.guide').getAttribute('data-guide')) === 'ready');
  await shot('11-ai-guide');
});

await step('cancelling a build', async () => {
  await page.click('.brand');
  await page.locator('[data-classic]').first().click();
  // demo data does not know real DOIs, so this build fails cleanly
  await page.waitForSelector('.notice-error', { timeout: 15000 });
  ok('errors: an unknown paper is reported with a way back', (await count('[data-action="back"]')) === 1);
  await page.click('[data-action="back"]');
  await page.waitForSelector('.home');
  ok('errors: "back" returns to where the user was', true);
});

await step('narrow window', async () => {
  await page.locator('[data-recent]').first().click();
  await page.waitForSelector('.workspace');
  await setWindow(720, 560);
  await page.waitForTimeout(600);
  const layout = await page.evaluate(() => ({
    w: window.innerWidth,
    leftHidden: getComputedStyle(document.querySelector('.pane-left')).visibility === 'hidden',
    toggle: getComputedStyle(document.querySelector('.toolbar-list-toggle')).display !== 'none',
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    toolbarFits: document.querySelector('.toolbar').scrollWidth <= document.querySelector('.toolbar').clientWidth + 1,
  }));
  ok('narrow: side panes become drawers at the minimum window size', layout.leftHidden && layout.toggle, JSON.stringify(layout));
  ok('narrow: nothing overflows sideways', !layout.overflow && layout.toolbarFits);
  await shot('09-narrow-graph');
  await page.click('[data-action="toggle-list"]');
  await page.waitForTimeout(350);
  ok('narrow: the list drawer opens', (await page.evaluate(() => getComputedStyle(document.querySelector('.pane-left')).visibility)) === 'visible');
  await page.locator('.paper-item').nth(2).click();
  await page.waitForTimeout(350);
  ok('narrow: choosing a paper shows its details sheet', (await page.evaluate(() => getComputedStyle(document.querySelector('.pane-right')).visibility)) === 'visible');
  await shot('10-narrow-details');
  await page.keyboard.press('Escape');
  await setWindow(1440, 900);
});

ok('no errors were logged by the page', problems.length === 0, problems.slice(0, 3).join(' | '));
console.log(`first-run interface language on this machine: ${systemLang}`);
await app.close();

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${exeArg ? ` (packaged: ${path.basename(exeArg)})` : ''}; screenshots in ${path.relative(root, outDir)}`);
if (!existsSync(path.join(userData, 'IndexedDB')) && !existsSync(path.join(userData, 'Local Storage'))) console.log('note: no storage folder found in the test profile');
process.exit(failed.length ? 1 : 0);
