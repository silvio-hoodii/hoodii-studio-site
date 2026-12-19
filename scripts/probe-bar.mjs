#!/usr/bin/env node
/* Drives /bar in the debug Chrome (127.0.0.1:9222) with EVERY write stubbed: fetch to /bar/api
 * returns ok (or 401 while window.__fail is set) and is logged, so nothing reaches Neon. Run it
 * against a local `pnpm start`, never the live domain:
 *   node scripts/probe-bar.mjs http://localhost:3047
 * It covers what made the design: menu strikes for out items and the Perkins answer, the goma swap,
 * eggs optional, 1 or 2 glasses, timers that keep counting, the write queue after a refusal, the
 * back button from a deep link, ticks surviving a reload and a tab switch. Exits 1 on any FAIL. */// Drives /bar in the 9222 Chrome with every write stubbed (fetch to /bar/api returns ok and is logged).
const BASE = process.argv[2] || 'http://localhost:3047';
const j = await (await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(j.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pend = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const cmd = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
await cmd('Page.enable');
await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__writes = [];
  const f = window.fetch.bind(window);
  window.fetch = (u, o) => { const s = String(u); if (s.includes('/bar/api') || s.includes('/gym/api')) { window.__writes.push([s, o && o.body]); if (window.__fail) return Promise.resolve(new Response('{}', { status: 401 }));
    const b = JSON.parse((o && o.body) || '{}'); const body = s.includes('pour') ? { ok: true, pour: { id: Date.now(), drink: b.drink, verdict: b.verdict, note: b.note || null, at: new Date().toISOString() } } : { ok: true };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })); } return f(u, o); };
  try { if (!sessionStorage.getItem('probe')) { localStorage.clear(); sessionStorage.setItem('probe','1'); } } catch {}
` });
const results = [];
const check = (name, ok, detail = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`); };
const click = (sel, text) => ev(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(sel)})]; const el = ${text ? `els.find(e => e.textContent.trim().startsWith(${JSON.stringify(text)}))` : 'els[0]'}; if (!el) return false; el.click(); return true; })()`);

await cmd('Page.navigate', { url: `${BASE}/bar#bottles` }); await sleep(2500);
// Campari out
const row = `[...document.querySelectorAll('.bar-items > li')].find(l => l.querySelector('.name').textContent.startsWith('Campari'))`;
await ev(`${row}.querySelectorAll('.lv button')[2].click()`); await sleep(300);
check('campari out pressed', await ev(`${row}.querySelector('.lv button.on.out') !== null`));
// Perkins soda
await click('.bar-fact button', 'Soda'); await sleep(300);
// Limes low
const lrow = `[...document.querySelectorAll('.bar-items > li')].find(l => l.querySelector('.name').textContent.startsWith('Limes'))`;
await ev(`${lrow}.querySelectorAll('.lv button')[1].click()`); await sleep(300);
const writes = await ev('JSON.stringify(window.__writes)');
check('three writes sent', JSON.parse(writes).length === 3, writes);
await click('.bar-tabs button', 'Drinks'); await sleep(500);
const menu = await ev(`[...document.querySelectorAll('.bar-row')].map(b => ({ n: b.querySelector('.name').textContent, off: b.classList.contains('off'), why: b.querySelector('.why')?.textContent || '', low: b.querySelector('.lowline')?.textContent || '' }))`);
const by = Object.fromEntries(menu.map((m) => [m.n, m]));
check('negroni struck for campari', by['Negroni'].off && /Campari/.test(by['Negroni'].why), JSON.stringify(by['Negroni']));
check('gin and tonic struck for soda', by['Gin and tonic'].off && /soda water/.test(by['Gin and tonic'].why), JSON.stringify(by['Gin and tonic']));
check('sour shows low limes', /limes/.test(by['Whisky sour'].low), JSON.stringify(by['Whisky sour']));
check('whisky sprite not struck', !by['Whisky and Sprite'].off);
// Fizz with soda shows 1 oz honey line and not the tonic-only note
await ev(`location.hash = 'fizz'`); await sleep(500);
const fizz = await ev(`document.querySelector('.bar-drink').innerText`);
check('fizz uses 1 oz honey with soda', /honey mix \(1 oz\)/.test(fizz) && !/honey mix \(½ oz\) and lime/.test(fizz));
check('fizz hides tonic note when soda', !/If the Perkins is tonic/.test(fizz));
// Sour: version switch, step tick, timer
await ev(`location.hash = 'sour'`); await sleep(500);
check('sour opens on 2 glasses', /whisky \(4 oz\)/.test(await ev(`document.querySelector('.bar-steps').innerText`)));
check('ice reuse box shown for 2', /Reuse the ice/.test(await ev(`document.querySelector('.bar-drink').innerText`)));
await click('.bar-seg button', '1 glass'); await sleep(300);
const one = await ev(`document.querySelector('.bar-drink').innerText`);
check('1 glass amounts', /whisky \(2 oz\)/.test(one) && /lime juice \(¾ oz\)/.test(one) && !/Reuse the ice/.test(one));
await ev(`document.querySelectorAll('.bar-steps .tick')[0].click()`); await sleep(200);
check('step ticks', await ev(`document.querySelector('.bar-steps > li').classList.contains('done')`));
await click('.bar-timer', 'Shake'); await sleep(1300);
const t1 = await ev(`document.querySelector('.bar-timer.run')?.textContent`);
window: { await ev('window.scrollTo(0, 2000)'); }
await sleep(1200);
const t2 = await ev(`document.querySelector('.bar-timer.run')?.textContent`);
check('timer counts down while scrolled', t1 && t2 && Number(t2) < Number(t1), `${t1} -> ${t2}`);
check('no horizontal overflow on sour', await ev('document.documentElement.scrollWidth <= 390'));
// Rate
await click('.bar-rate .bar-seg button', 'Liked'); await sleep(400);
check('rating saved shown', /Saved: Liked/.test(await ev(`document.querySelector('.bar-rate-row').innerText`)));
check('past list shows it', /Liked/.test(await ev(`document.querySelector('.bar-past')?.innerText || ''`)));
// Back gesture closes drink
await ev('history.back()'); await sleep(500);
check('back leaves the drink (to the previous screen)', await ev(`location.hash !== '#sour'`));
// Tonight ticks persist over reload
await ev(`location.hash = 'tonight'`); await sleep(500);
await ev(`document.querySelectorAll('.bar-checks button')[0].click()`); await sleep(200);
await cmd('Page.reload'); await sleep(2500);
check('tick persists over reload', await ev(`document.querySelectorAll('.bar-checks button.on').length === 1`));
check('count reads 1/', /^1\//.test(await ev(`document.querySelector('.bar-count').textContent`)));
await ev(`[...document.querySelectorAll('.bar-after-name')].find(b => b.textContent.startsWith('Negroni')).click()`); await sleep(200);
await ev(`(() => { const ta = document.querySelector('.bar-after textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, 'too bitter for Ana'); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`); await sleep(200);
await click('.bar-after .bar-seg button', 'Liked'); await sleep(400);
const last = JSON.parse(await ev('JSON.stringify(window.__writes.at(-1))'));
check('after-party pour sends note + verdict', /negroni/.test(last[1]) && /too bitter for Ana/.test(last[1]) && /liked/.test(last[1]), last[1]);
check('negroni row shows Liked', /Liked/.test(await ev(`[...document.querySelectorAll('.bar-after-name')].find(b => b.textContent.startsWith('Negroni')).innerText`)));
// Tap sizes
const small = await ev(`[...document.querySelectorAll('.bar button, .bar a, .bar summary')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height < 44; }).map(e => e.className + ':' + e.textContent.slice(0, 20) + ':' + Math.round(e.getBoundingClientRect().height))`);
check('every tap target 44px+ (tonight)', small.length === 0, JSON.stringify(small));
// --- adversary cases
await cmd('Page.navigate', { url: `${BASE}/bar#drinks` }); await sleep(2000);
const gt = await ev(`[...document.querySelectorAll('.bar-row')].find(b => b.querySelector('.name').textContent === 'Gin and tonic').innerText`);
check('G&T caveat while Perkins unanswered', /Only if the Perkins label says tonic/.test(gt), gt);
await ev(`location.hash = 'bottles'`); await sleep(400);
await click('.bar-fact button', 'Bad'); await sleep(300);
const erow = `[...document.querySelectorAll('.bar-items > li')].find(l => l.querySelector('.name').textContent.startsWith('Eggs'))`;
await ev(`${erow}.querySelectorAll('.lv button')[2].click()`); await sleep(300);
await ev(`location.hash = 'drinks'`); await sleep(400);
const m2 = Object.fromEntries((await ev(`[...document.querySelectorAll('.bar-row')].map(b => [b.querySelector('.name').textContent, { off: b.classList.contains('off'), t: b.innerText }])`)));
check('eggs out does not strike the sour', !m2['Whisky sour'].off && /No egg/.test(m2['Whisky sour'].t), m2['Whisky sour'].t);
check('goma bad: mint drink says No goma', !m2['Whisky with mint and lime'].off && /No goma/.test(m2['Whisky with mint and lime'].t), m2['Whisky with mint and lime'].t);
await ev(`location.hash = 'bottles'`); await sleep(400);
const hrow = `[...document.querySelectorAll('.bar-items > li')].find(l => l.querySelector('.name').textContent.startsWith('Honey'))`;
await ev(`${hrow}.querySelectorAll('.lv button')[2].click()`); await sleep(300);
await ev(`location.hash = 'drinks'`); await sleep(400);
const sourT = await ev(`[...document.querySelectorAll('.bar-row')].find(b => b.querySelector('.name').textContent === 'Whisky sour').innerText`);
check('goma bad + honey out strikes the sour', /Out of honey/.test(sourT), sourT);
// refused save stays queued and warned, a later success does not clear it
await ev('window.__fail = true'); await ev(`location.hash = 'bottles'`); await sleep(400);
const vrow = `[...document.querySelectorAll('.bar-items > li')].find(l => l.querySelector('.name').textContent.startsWith('Vodka'))`;
await ev(`${vrow}.querySelectorAll('.lv button')[0].click()`); await sleep(500);
check('refused save shows the banner', await ev(`!!document.querySelector('.save-blocked')`));
await ev('window.__fail = false');
const trow = `[...document.querySelectorAll('.bar-items > li')].find(l => l.querySelector('.name').textContent.startsWith('Tequila'))`;
await ev(`${trow}.querySelectorAll('.lv button')[0].click()`); await sleep(600);
const last2 = await ev('JSON.stringify(window.__writes.slice(-2).map(w => w[1]))');
check('next write resends the refused one first', /vodka/.test(last2) && /tequila/.test(last2), last2);
check('banner clears once all saved', await ev(`!document.querySelector('.save-blocked')`));
// deep link back goes to menu, not off-site
await cmd('Page.navigate', { url: `${BASE}/bar#negroni` }); await sleep(2000);
await click('.bar-back'); await sleep(500);
check('deep-linked drink back goes to the menu', await ev(`location.pathname === '/bar' && !!document.querySelector('.bar-row')`));
// version + ticks survive a tab switch
await ev(`location.hash = 'sour'`); await sleep(400);
await click('.bar-seg button', '1 glass'); await ev(`document.querySelectorAll('.bar-steps .tick')[1].click()`); await sleep(200);
await click('.bar-tabs button', 'Bottles'); await sleep(300); await ev(`location.hash = 'sour'`); await sleep(400);
check('sour keeps 1 glass and tick after tab switch', await ev(`document.querySelector('.bar-seg button.on').textContent === '1 glass' && document.querySelectorAll('.bar-steps > li')[1].classList.contains('done')`));
console.log(results.join('\n'));
await fetch(`http://127.0.0.1:9222/json/close/${j.id}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
