// Records the live site for the demo shots. Each recording logs marks (seconds
// from its first frame) so the scenes can trim to the moment that matters.
// Usage: node scripts/record.mjs [pick|play|fix|tools]
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const SITE = 'https://cascade-jade-chi.vercel.app';
const OUT = 'assets/rec/';
mkdirSync(OUT, { recursive: true });
const NONE = { stage: 0, closures: [], bridges: [], transitOff: [], quake: null, recovery: [], rain: [] };
const hash = (s, a = {}) => Buffer.from(JSON.stringify({ c: 'chennai', s: { ...NONE, ...s }, a })).toString('base64url');

async function rec(name, url, { expert = false } = {}, script) {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, recordVideo: { dir: OUT, size: { width: 1600, height: 900 } } });
  await ctx.addInitScript((ex) => { try { localStorage.clear(); localStorage.setItem('cascade:guided', '1'); localStorage.setItem('cascade:expert', ex ? '1' : '0'); } catch {} }, expert);
  const t0 = Date.now();
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'load' });
  const marks = {};
  const mark = (k) => (marks[k] = Math.round((Date.now() - t0) / 100) / 10);
  await page.waitForTimeout(9000); // map tiles and the first simulation
  mark('ready');
  await script({ page, mark });
  const video = page.video();
  await ctx.close();
  await browser.close();
  renameSync(await video.path(), `${OUT}${name}.webm`);
  writeFileSync(`${OUT}${name}.json`, JSON.stringify(marks, null, 1));
  console.log(name, marks);
}
const btn = (page, name) => page.getByRole('button', { name, exact: true }).first();
const which = process.argv[2];

if (!which || which === 'pick') await rec('pick', `${SITE}/mobility#${hash({}, {})}`, {}, async ({ page, mark }) => {
  await page.getByRole('radio', { name: 'Chennai' }).click(); mark('city');
  await page.waitForTimeout(3500);
  for (const t of ['Cloudburst', 'Earthquake', 'Bridges and trains fail']) { await page.getByRole('button', { name: new RegExp(t) }).first().hover(); await page.waitForTimeout(450); }
  await page.getByRole('button', { name: /River flood/ }).first().click(); mark('flood');
  await page.waitForTimeout(5000); mark('end');
});

if (!which || which === 'play') await rec('play', `${SITE}/mobility#${hash({ stage: 2.5 })}`, {}, async ({ page, mark }) => {
  await page.getByRole('slider', { name: 'Hour of the scenario' }).fill('0');
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /^Play$|^Replay$/ }).click(); mark('play');
  await page.waitForTimeout(14500); mark('end');
});

if (!which || which === 'fix') await rec('fix', `${SITE}/mobility#${hash({ stage: 2.5 })}`, {}, async ({ page, mark }) => {
  await btn(page, '5').click(); mark('crews');
  await page.waitForTimeout(900);
  await btn(page, 'Find the best fix').click(); mark('run');
  await page.getByRole('button', { name: 'Use this plan' }).waitFor({ timeout: 60000 }); mark('found');
  await page.waitForTimeout(1800);
  await btn(page, 'Use this plan').click(); mark('applied');
  await page.waitForTimeout(6000); mark('end');
});

if (!which || which === 'tools') await rec('tools', `${SITE}/mobility#${hash({ stage: 2.5 })}`, { expert: true }, async ({ page, mark }) => {
  // Night trip planning on lit streets.
  await btn(page, 'Plan a trip').click();
  const map = await page.locator('.maplibregl-canvas').boundingBox();
  await page.mouse.click(map.x + map.width * 0.42, map.y + map.height * 0.4);
  await page.getByText('At night: prefer lit streets').click();
  await page.waitForTimeout(800);
  await page.getByRole('radio', { name: 'Lighting' }).click(); mark('night');
  await page.waitForTimeout(3200);
  await page.getByText('Step-free').first().click(); mark('stepfree');
  await page.waitForTimeout(2800);
  // Detours: show the first one on the map.
  await page.getByRole('radio', { name: 'Travel time' }).click();
  const det = page.locator('section', { hasText: 'Detours and barricades' }).locator('li button').first();
  await det.scrollIntoViewIfNeeded(); await det.click(); mark('detour');
  await page.waitForTimeout(3200);
  await page.getByRole('radio', { name: 'Crowding' }).click(); mark('crowding');
  await page.waitForTimeout(3200);
  const rank = page.locator('section', { hasText: 'Links most worth strengthening' }).getByRole('button', { name: 'Rank' });
  await rank.scrollIntoViewIfNeeded(); await rank.click(); mark('rank');
  await page.locator('section', { hasText: 'Links most worth strengthening' }).getByText('person-hours').first().waitFor({ timeout: 60000 }); mark('ranked');
  await page.locator('section', { hasText: 'Links most worth strengthening' }).locator('ol button').first().click();
  await page.waitForTimeout(3500); mark('end');
});
