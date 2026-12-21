// Records the walkthrough video with Playwright. Run: node record.mjs
//  1. starts the local stand-in backend (real migrations + sample data) and serves the built extension;
//  2. drives the real pages in Chromium with a fake clock, so the scenes happen at fixed Saudi times;
//  3. records a WebM, then converts it to MP4 with ffmpeg.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { start } from './server.mjs';

const require = createRequire(import.meta.url);
const FFMPEG = require('ffmpeg-static');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const RAW = path.join(OUT, 'raw');
const FINAL = path.join(OUT, 'meeting-room-tracker-demo.mp4');
const W = 1280;
const H = 720;

// Init script: runs before every page. Provides the chrome.* APIs the extension uses,
// adds the demo clock header to backend calls, and draws the caption bar and the visible cursor.
const INIT = `
(() => {
  const prefix = 'mrt:';
  window.chrome = {
    storage: { local: {
      get: async (k) => { const v = localStorage.getItem(prefix + k); return v === null ? {} : { [k]: JSON.parse(v) }; },
      set: async (o) => { for (const k of Object.keys(o)) localStorage.setItem(prefix + k, JSON.stringify(o[k])); },
      remove: async (k) => { localStorage.removeItem(prefix + k); },
    } },
    runtime: { sendMessage: () => Promise.resolve(), getURL: (p) => '/' + p },
    tabs: { create: ({ url }) => { location.href = url; return Promise.resolve(); } },
  };

  // Backend calls carry the demo clock, so bookings are made at the scene's Saudi time.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/rest/v1/') || url.includes('/realtime/')) {
      const headers = new Headers(init.headers || {});
      headers.set('x-demo-now', new Date().toISOString());
      init = { ...init, headers };
    }
    return realFetch(input, init);
  };

  window.__caption = (text) => {
    let el = document.getElementById('__cap');
    if (!el) {
      el = document.createElement('div');
      el.id = '__cap';
      Object.assign(el.style, {
        position: 'fixed', left: '50%', bottom: '26px', transform: 'translateX(-50%)',
        background: 'rgba(15,23,42,.9)', color: '#fff', font: '600 24px system-ui, "Segoe UI", sans-serif',
        padding: '14px 26px', borderRadius: '14px', zIndex: 2147483647, maxWidth: '88%',
        textAlign: 'center', boxShadow: '0 10px 28px rgba(0,0,0,.28)', pointerEvents: 'none',
        lineHeight: '1.3',
      });
      document.documentElement.appendChild(el);
    }
    el.textContent = text;
  };

  document.addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div');
    dot.id = '__cursor';
    Object.assign(dot.style, {
      position: 'fixed', width: '22px', height: '22px', borderRadius: '50%', border: '3px solid #2563eb',
      background: 'rgba(37,99,235,.22)', pointerEvents: 'none', zIndex: 2147483646,
      transform: 'translate(-50%,-50%)', left: '-40px', top: '-40px',
    });
    document.documentElement.appendChild(dot);
    document.addEventListener('mousemove', (e) => { dot.style.left = e.clientX + 'px'; dot.style.top = e.clientY + 'px'; }, true);
    document.addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      Object.assign(r.style, {
        position: 'fixed', left: e.clientX + 'px', top: e.clientY + 'px', width: '10px', height: '10px',
        borderRadius: '50%', background: 'rgba(37,99,235,.6)', transform: 'translate(-50%,-50%)',
        pointerEvents: 'none', zIndex: 2147483646, transition: 'width .45s ease-out, height .45s ease-out, opacity .45s',
      });
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.width = '70px'; r.style.height = '70px'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 500);
    }, true);
  });

  // The dashboard is taller than the video frame, so it is shown slightly smaller.
  if (location.pathname.endsWith('dashboard.html')) {
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.zoom = '0.8'; });
  }
})();
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.rmSync(RAW, { recursive: true, force: true });
  fs.mkdirSync(RAW, { recursive: true });
  // The stage page (title card, popup frame, end card) is served next to the built extension.
  fs.copyFileSync(path.join(HERE, 'stage', 'stage.html'), path.join(HERE, 'site', 'stage.html'));

  const { close, port } = await start(54399);
  const base = `http://127.0.0.1:${port}`;
  const people = await (await fetch(`${base}/demo/reset`, { method: 'POST' })).json();

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: W, height: H },
    recordVideo: { dir: RAW, size: { width: W, height: H } },
  });
  await context.addInitScript(INIT);
  const page = await context.newPage();

  // Scene helpers
  const at = async (iso) => { await page.clock.setFixedTime(new Date(iso)); await sleep(1200); };
  const caption = (t) => page.evaluate((x) => window.__caption(x), t);
  // Pauses are stretched so each caption can be read comfortably.
  const hold = (ms) => sleep(Math.round(ms * 1.5));
  const open = async (url, iso) => {
    await page.clock.setFixedTime(new Date(iso));
    await page.goto(`${base}${url}`);
    await sleep(1600);
  };
  const glide = async (locator) => {
    const box = await locator.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 24 });
    await sleep(220);
  };
  const click = async (locator) => { await glide(locator); await locator.click(); };
  const setIdentity = async (who) => {
    await page.evaluate((id) => localStorage.setItem('mrt:mrt_identity', JSON.stringify(id)), people[who]);
  };
  const bookNow = () => page.getByRole('button', { name: /Book Now/ });
  const banner = (text) => page.getByText(text, { exact: false }).first();

  // 0. Title card
  await open('/stage.html?view=title', '2026-12-16T09:00:00+03:00');
  await caption('Meeting Room Tracker: one shared room, booked in seconds.');
  await hold(4500);

  // 1. Dashboard overview at 9:00 AM
  await setIdentity('tester');
  await open('/dashboard.html', '2026-12-16T09:00:00+03:00');
  await caption('The room status is shown at a glance. Green means free now.');
  await hold(4200);
  await caption('The timeline and today\'s schedule update live for everyone.');
  await hold(3800);

  // 2. Book Now (free room)
  await caption('Room free? One click: Book Now, 3 minutes, starting now.');
  await hold(1200);
  await click(bookNow());
  await banner('Booking confirmed').waitFor();
  await caption('Confirmed instantly. The room now shows as taken.');
  await hold(3800);

  // 3. Scheduling: a rule-breaking time is blocked with a clear reason
  await caption('Need a later slot? Choose a start time and a length.');
  await hold(1200);
  await page.locator('input[type="time"]').fill('10:42');
  await page.locator('select').selectOption('10');
  await hold(700);
  await click(page.getByRole('button', { name: 'Book Meeting Room' }));
  await banner('leave less than 3 minutes').waitFor();
  await caption('Blocked: that slot would leave a 2-minute gap nobody could book.');
  await hold(4500);

  await page.locator('input[type="time"]').fill('10:05');
  await hold(600);
  await click(page.getByRole('button', { name: 'Book Meeting Room' }));
  await banner('Booking confirmed').waitFor();
  await caption('Corrected: 10:05 to 10:15 fits. Everything is checked before saving.');
  await hold(4000);

  // 4. Room busy: Book Now queues you after the meeting, no waiting around
  // Shahad is in the room now. He cannot book again until 20 minutes after his meeting ends.
  await setIdentity('shahad');
  await open('/dashboard.html', '2026-12-16T09:31:00+03:00');
  await caption('Shahad is using the room. After his meeting, he must wait 20 minutes before booking again.');
  await hold(5200);

  // Tester 1 queues: Book Now starts 5 minutes after the running meeting ends.
  await setIdentity('tester');
  await page.reload();
  await sleep(1400);
  await caption('Someone is in the room? Book Now starts 5 minutes after their meeting ends.');
  await hold(4200);
  await click(bookNow());
  await banner('Booking confirmed').waitFor();
  await caption('Booked for 9:55 to 9:58, right after Shahad. No double booking.');
  await hold(3800);

  // 5. The same controls in the toolbar popup
  await open('/stage.html?view=popup', '2026-12-16T09:40:00+03:00');
  await sleep(1500);
  await caption('The same controls are one click away in the toolbar popup.');
  await hold(5200);

  // 6. End a meeting early
  await setIdentity('tester');
  await open('/dashboard.html', '2026-12-16T09:56:00+03:00');
  await caption('Finished early? End the meeting, and the room is free for the next person.');
  await hold(2500);
  try {
    await click(page.getByRole('button', { name: 'End / Release' }));
  } catch (err) {
    console.log('SCREEN AT 09:56:\n' + (await page.locator('body').innerText()));
    throw err;
  }
  await banner('Meeting ended').waitFor();
  await hold(3800);

  // 8. Cancel an upcoming booking
  await caption('Plans changed? Cancel any booking before it starts.');
  await hold(1500);
  await click(page.getByRole('button', { name: 'Cancel', exact: true }));
  await banner('Booking cancelled').waitFor();
  await hold(3000);

  // 9. History
  await caption('History keeps the last 10 days: completed, cancelled and released.');
  await page.getByRole('button', { name: /^Released/ }).first().scrollIntoViewIfNeeded();
  await hold(800);
  await click(page.getByRole('button', { name: /^Released/ }).first());
  await hold(3200);

  // 10. End card
  await open('/stage.html?view=end', '2026-12-16T09:58:00+03:00');
  await hold(4000);

  const video = page.video();
  await context.close();
  await browser.close();
  await close();

  const webm = await video.path();
  fs.mkdirSync(OUT, { recursive: true });
  execFileSync(FFMPEG, [
    '-y', '-i', webm,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    FINAL,
  ], { stdio: 'inherit' });
  console.log('wrote', FINAL);
}

await main();
