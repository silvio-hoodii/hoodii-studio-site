/* A PHONE FOR THE TESTS: a throwaway headless Chrome at the size of his screen, driven with real touches.
 *
 * Never his own Chrome on 9222: its own port, an empty temporary profile, killed at the end. A tap is a touch at the
 * middle of the thing, and it fails when something else is on top of it there, because that is what his thumb would hit. */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
export async function answers(url, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not up yet */ }
  }
  return false;
}
export function killTree(child) {
  if (!child || child.exitCode != null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

/** 384 x 671 is what his S24 Ultra gives a page in Chrome with its bars showing, measured on his own screenshot of
 *  2026-12-26. It was 750 here until then, so everything looked roomier in the tests than in his hand. */
export async function phone({ width = 384, height = 671, dark = false } = {}) {
  const exe = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
  if (!exe) throw new Error('no Chrome found (set CHROME_PATH)');
  const port = await freePort();
  const profile = mkdtempSync(join(tmpdir(), 'gym-phone-'));
  const chrome = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
  if (!(await answers(`http://127.0.0.1:${port}/json/version`, 20000))) { killTree(chrome); throw new Error('the test Chrome never answered'); }

  const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const waiting = new Map(), on = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.rej(new Error(`${w.method}: ${m.error.message}`)); else w?.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400));
    on.get(m.method)?.(m.params);
  };
  const send = (method, params = {}) => new Promise((res, rej) => { waiting.set(++id, { res, rej, method }); ws.send(JSON.stringify({ id, method, params })); });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });

  const p = {
    send, errors, width, height,
    /** Every request to these paths comes here first: `answer(req)` returns {status, body}, 'offline', or 'pass'. */
    async intercept(pattern, answer) {
      on.set('Fetch.requestPaused', async ({ requestId, request }) => {
        const post = request.postData ?? (request.hasPostData ? (await send('Fetch.getRequestPostData', { requestId }).catch(() => ({}))).postData : undefined);
        const a = await answer({ url: request.url, method: request.method, body: post ? JSON.parse(post) : null });
        if (a === 'pass') return send('Fetch.continueRequest', { requestId }).catch(() => {});
        if (a === 'offline') return send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {});
        return send('Fetch.fulfillRequest', { requestId, responseCode: a.status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(a.body ?? {})).toString('base64') }).catch(() => {});
      });
      await send('Fetch.enable', { patterns: [{ urlPattern: pattern }] });
    },
    async open(url) {
      const loaded = new Promise((r) => on.set('Page.loadEventFired', r));
      await send('Page.navigate', { url });
      await Promise.race([loaded, sleep(45000)]);
      await sleep(350);
    },
    async reload() {
      const loaded = new Promise((r) => on.set('Page.loadEventFired', r));
      await send('Page.reload');
      await Promise.race([loaded, sleep(45000)]);
      await sleep(350);
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    text: (sel = 'body') => p.eval(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '').replace(/\\s+/g, ' ').trim()`),
    async until(expression, what, ms = 6000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { if (await p.eval(`!!(${expression})`)) return true; }
      throw new Error(`never happened: ${what ?? expression}`);
    },
    /** `target`: a selector, or {text, in} for the smallest button or link that says it. */
    async tap(target) {
      const find = typeof target === 'string'
        ? `document.querySelector(${JSON.stringify(target)})`
        : `[...(document.querySelector(${JSON.stringify(target.in ?? 'body')}) ?? document).querySelectorAll('button, a, summary, label')].filter((e) => e.offsetParent !== null || e.closest('dialog')).find((e) => e.innerText.replace(/\\s+/g, ' ').trim()${target.exact ? ' === ' : '.includes('}${JSON.stringify(target.text)}${target.exact ? '' : ')'})`;
      const at = await p.eval(`(async () => {
        const e = ${find}; if (!e) return 'missing';
        const inBar = e.closest('dialog');
        const r0 = e.getBoundingClientRect(), bar = innerHeight;
        if (!inBar && (r0.top < 0 || r0.bottom > bar)) { e.scrollIntoView({ block: 'center', behavior: 'instant' }); const b = e.getBoundingClientRect(); if (b.bottom > bar) window.scrollBy({ top: (b.top + b.bottom) / 2 - bar / 2, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 60)); }
        /* a page still scrolling: nobody hits a button that moves, so wait until it stands still */
        for (let last = NaN, i = 0; i < 40; i++) { const t = e.getBoundingClientRect().top; if (t === last) break; last = t; await new Promise((r) => setTimeout(r, 50)); }
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        const top = document.elementFromPoint(x, y);
        if (!top || !(e.contains(top) || top.contains(e))) return 'covered by ' + (top?.className || top?.tagName || 'nothing') + ' at ' + Math.round(x) + ',' + Math.round(y);
        return { x, y };
      })()`);
      if (typeof at === 'string') throw new Error(`tap ${JSON.stringify(target)}: ${at}`);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(90);
    },
    async type(text) { await send('Input.insertText', { text }); await sleep(80); },
    async key(k) { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'Enter' ? 13 : k === 'Escape' ? 27 : 0, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); await sleep(80); },
    /** The screen as he sees it, or the whole page with `full`. */
    async shot(file, full = false) {
      const h = full ? await p.eval('document.documentElement.scrollHeight') : height;
      if (full) await send('Emulation.setDeviceMetricsOverride', { width, height: Math.min(h, 12000), deviceScaleFactor: 1.5, mobile: true });
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      if (full) await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
    keyboard: (up) => send('Emulation.setDeviceMetricsOverride', { width, height: up ? 440 : height, deviceScaleFactor: 2, mobile: true }),
    offline: (yes) => send('Network.emulateNetworkConditions', { offline: yes, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
    cookie: (url, name, value) => send('Network.setCookie', { url, name, value, httpOnly: true, path: '/' }),
    async close() {
      try { ws.close(); } catch { /* gone */ }
      killTree(chrome);
      await sleep(200);
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
    },
  };
  return p;
}
