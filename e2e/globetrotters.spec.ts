import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

// Globetrotters (games/globetrotters) against a stand-in for the Google Maps JavaScript API: the real one needs the
// site-restricted key and network access, so these check the game's own flow (turns, guesses, scoring, rounds, online
// play through the local relay) rather than Google's imagery. Every stub panorama lands in Paris. The page is served
// straight from games/globetrotters (the preview server only serves Me RPG's build), so no site build is needed.
test.describe.configure({ mode: 'default', timeout: 120_000 });
// The page is handed to the browser by route.fulfill below, which Chromium treats as a public page, so its calls to the
// local relay would be blocked as public-to-loopback requests; these tests turn that check off (the config's own flags
// are kept).
test.use({
  launchOptions: {
    executablePath: process.env.PW_CHROMIUM || undefined,
    args: [
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,PrivateNetworkAccessSendPreflights,BlockInsecurePrivateNetworkRequests',
    ],
  },
});

const STUB = `(() => {
  const maps = [];
  class LatLng { constructor(a, b) { this.a = a; this.b = b; } lat() { return this.a; } lng() { return this.b; } }
  class Events { constructor() { this.l = {}; } addListener(n, f) { (this.l[n] ||= []).push(f); return { remove() {} }; } fire(n, e) { (this.l[n] || []).forEach((f) => f(e)); } }
  class Map extends Events { constructor(div) { super(); maps.push(this); } setCenter() {} setZoom() {} fitBounds() {} }
  class StreetViewPanorama extends Events { constructor(div) { super(); this.div = div; } setPano(p) { this.div.dataset.pano = p; this.p = p; } getPano() { return this.p; } setOptions(o) { this.div.dataset.walk = String(o.linksControl); } setPov(v) { this.pov = v; this.fire('pov_changed'); } getPov() { return this.pov; } setZoom() {} setVisible(v) { this.div.dataset.visible = String(v); } }
  let k = 0;
  class StreetViewService { async getPanorama() { k++; return { data: { location: { pano: 'pano' + k, latLng: new LatLng(48.8566, 2.3522) }, links: [{}] } }; } }
  class Marker { setMap() {} setPosition() {} }
  class Polyline { setMap() {} }
  class LatLngBounds { extend() {} }
  const lib = { Map, StreetViewPanorama, StreetViewService, Marker, Polyline, LatLngBounds, StreetViewSource: { GOOGLE: 'google', OUTDOOR: 'outdoor' }, StreetViewPreference: { NEAREST: 'nearest' } };
  window.google = { maps: { importLibrary: async () => lib } };
  window.__stubMaps = maps;
  window.gtMapsLoaded();
})();`;

const GAME = path.join(import.meta.dirname, '..', 'games', 'globetrotters');

async function open(browser: Browser, hash = ''): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 700 } })).newPage();
  await page.route('https://maps.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: STUB }),
  );
  await page.route('**/globetrotters/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/globetrotters/')[1] || 'index.html';
    const full = path.join(GAME, path.basename(file));
    if (!fs.existsSync(full)) return route.fulfill({ status: 404 });
    return route.fulfill({
      body: fs.readFileSync(full),
      contentType: full.endsWith('.js') ? 'text/javascript' : 'text/html',
    });
  });
  await page.goto('/globetrotters/?relay=http://localhost:8787' + hash);
  return page;
}

/** Click the guessing map (the first map the page makes) at a point, then press Guess. */
async function guess(page: Page, lat: number, lng: number) {
  await page.evaluate(
    ([a, b]) => {
      const w = window as unknown as { __stubMaps: { fire(n: string, e: unknown): void }[] };
      w.__stubMaps[0]?.fire('click', { latLng: { lat: () => a, lng: () => b } });
    },
    [lat, lng],
  );
  await page.locator('#guessBtn').click();
}

test('two players take turns on one device, round after round', async ({ browser }) => {
  const page = await open(browser);
  await page.locator('#names input').first().fill('Ada');
  await page.locator('#addName').click();
  await page.locator('#names input').nth(1).fill('Bo');
  await page.locator('#playBtn').click();

  await expect(page.locator('#curtainName')).toHaveText('Ada');
  await page.locator('#curtainGo').click();
  await expect(page.locator('#pano')).toHaveAttribute('data-pano', 'pano1');
  await expect(page.locator('#dial')).toHaveAttribute('transform', /rotate\(/); // the compass follows the view
  await guess(page, 48.8566, 2.3522); // right on Paris
  await expect(page.locator('#curtainName')).toHaveText('Bo');
  await page.locator('#curtainGo').click();
  await guess(page, 40.71, -74.0); // New York

  await expect(page.locator('#results')).toBeVisible();
  const rows = page.locator('#resRows tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Ada');
  await expect(rows.first()).toContainText('5,000');
  await expect(page.locator('#placeName')).toBeVisible(); // a landmark round (the default) says where it was

  await page.locator('#nextBtn').click();
  await expect(page.locator('#curtainName')).toHaveText('Ada');
  await page.locator('#curtainGo').click();
  await expect(page.locator('#roundChip')).toContainText('2');
  await expect(page.locator('#pano')).toHaveAttribute('data-pano', 'pano2');

  await page.locator('#menuBtn').click();
  await page.locator('#menuEnd').click();
  await expect(page.locator('#finalTitle')).toHaveText('Ada wins!');
});

test('a friend joins online and both guess the same place', async ({ browser }) => {
  const host = await open(browser);
  await host.locator('#names input').first().fill('Mom');
  await host.locator('#rushSel').selectOption('15');
  await host.locator('#hostBtn').click();
  // hosting opens a lobby: nothing starts until the host presses Start
  await expect(host.locator('#lobby')).toBeVisible({ timeout: 30_000 });
  await expect(host.locator('#lobbyCode')).toHaveText(/^[a-z]+-[a-z]+$/, { timeout: 30_000 });
  const code = (await host.locator('#lobbyCode').textContent()) ?? '';
  expect(code).toMatch(/^[a-z]+-[a-z]+$/);

  const kid = await open(browser, '#join=' + code);
  await expect(kid.locator('#joinCode')).toHaveValue(code);
  await kid.locator('#joinName').fill('Kid');
  await kid.locator('#joinBtn').click();

  await expect(host.locator('#lobbyList')).toContainText('Kid', { timeout: 60_000 });
  await expect(kid.locator('#waitText')).toContainText('host to start');
  await host.locator('#lobbyStart').click();
  await expect(kid.locator('#pano')).toHaveAttribute('data-pano', 'pano1');
  await expect(host.locator('#roster')).toContainText('Kid');
  await expect(kid.locator('#timer')).toBeHidden(); // no timer chosen...

  await guess(host, 48.0, 2.0);
  await expect(host.locator('#waitText')).toContainText('Kid');
  // ...but the host's pin puts the kid on the hurry-up clock
  await expect(kid.locator('#timer')).toHaveClass(/rush/);
  await expect(kid.locator('#timer')).toContainText('0:1');
  await guess(kid, 48.8566, 2.3522);

  for (const p of [host, kid]) {
    await expect(p.locator('#results')).toBeVisible();
    await expect(p.locator('#resRows tr').first()).toContainText('Kid');
  }
  await expect(kid.locator('#resHostActions')).toBeHidden();

  await host.locator('#nextBtn').click();
  await expect(kid.locator('#pano')).toHaveAttribute('data-pano', 'pano2');
  await expect(kid.locator('#roundChip')).toContainText('2');
});

test('a round with a timer: running out with no pin scores 0 and still moves on', async ({ browser }) => {
  const page = await open(browser);
  await page.locator('#names input').first().fill('Solo');
  await page.locator('#playBtn').click();
  await expect(page.locator('#pano')).toHaveAttribute('data-pano', 'pano1');
  // fast-forward this device's clock instead of waiting a minute
  await page.evaluate('S.deadline = Date.now() + 500'); // the page's top-level state
  await expect(page.locator('#results')).toBeVisible();
  await expect(page.locator('#resRows tr').first()).toContainText('no guess');
});

test('game types: a city round with no walking', async ({ browser }) => {
  const page = await open(browser);
  await page.locator('[data-kind="cities"]').click();
  await page.locator('#walkSel').selectOption('look');
  await page.locator('#playBtn').click();
  await expect(page.locator('#pano')).toHaveAttribute('data-walk', 'false');
  await expect(page.locator('#backStart')).toBeHidden();
  await guess(page, 48.8566, 2.3522);
  await expect(page.locator('#placeName')).toBeVisible();
  // the choice is remembered for next time
  await page.reload();
  await expect(page.locator('[data-kind="cities"]')).toHaveClass(/on/);
  await expect(page.locator('#walkSel')).toHaveValue('look');
});
