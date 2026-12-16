// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// crazy-eights online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => { delete window.RTCPeerConnection; try { localStorage.setItem('crazy-eights:len', '0'); localStorage.setItem('crazy-eights:muted', 'true'); } catch (e) {} });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  const pages = [host, guest];
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3500);
  const info = async p => p.evaluate(() => ({
    result: document.getElementById('result').textContent,
    turn: document.getElementById('hud-turn').textContent,
    handLabel: document.getElementById('hand-label').textContent,
    cards: document.querySelectorAll('#hand .card').length,
    playable: document.querySelectorAll('#hand .card.playable').length,
    passVisible: !document.getElementById('btn-pass').classList.contains('hidden'),
    suitVisible: !document.getElementById('suit-picker').classList.contains('hidden'),
    overlay: !document.getElementById('overlay').classList.contains('hidden'),
    ovName: document.getElementById('ov-name').textContent,
    ovText: document.getElementById('ov-text').textContent.replace(/\n/g, ' | '),
    primary: document.getElementById('ov-primary').textContent,
  }));
  const show = async label => console.log(label, 'HOST', JSON.stringify(await info(host)), 'GUEST', JSON.stringify(await info(guest)));
  await show('join');

  async function playGame(label) {
    let moves = 0, lastProgress = Date.now();
    for (let step = 0; step < 3000; step++) {
      const h = await info(host), g = await info(guest);
      if (h.overlay && g.overlay && /Play again/.test(h.primary) && /Play again/.test(g.primary)) {
        await show(label + ' over');
        console.log(label, 'moves', moves, 'hostOv:', h.ovName, '| guestOv:', g.ovName);
        return { ok: true, guestWon: /You win/.test(g.ovName), hostWon: /You win/.test(h.ovName) };
      }
      let acted = false;
      for (let i = 0; i < 2; i++) {
        const inf = i === 0 ? h : g;
        if (inf.overlay) continue;
        if (inf.suitVisible) {
          // scegli il seme piu presente in mano
          await pages[i].evaluate(() => {
            const counts = [0, 0, 0, 0];
            document.querySelectorAll('#hand .card').forEach(c => { if (+c.dataset.r !== 8) counts[+c.dataset.s]++; });
            const best = counts.indexOf(Math.max.apply(null, counts));
            document.querySelectorAll('#suit-btns .suit-btn')[best].click();
          });
          acted = true;
        } else if (inf.playable > 0) {
          await pages[i].evaluate(() => {
            const cards = Array.from(document.querySelectorAll('#hand .card.playable'));
            const non8 = cards.filter(c => +c.dataset.r !== 8);
            (non8[0] || cards[0]).click();
          });
          moves++; acted = true;
        } else if (inf.passVisible) {
          await pages[i].click('#btn-pass'); moves++; acted = true;
        } else if (/[Yy]our turn/.test(inf.turn)) {
          await pages[i].click('#deck'); moves++; acted = true;
        }
        if (acted) break;
      }
      if (acted) { lastProgress = Date.now(); await sleep(350); continue; }
      if (Date.now() - lastProgress > 25000) { await show(label + ' STUCK'); return { ok: false }; }
      await sleep(350);
    }
    await show(label + ' end-loop');
    return { ok: false };
  }

  let guestWins = 0, hostWins = 0, games = 0;
  for (let game = 1; game <= 6; game++) {
    const r = await playGame('game' + game);
    console.log('game' + game, JSON.stringify(r));
    if (!r.ok) break;
    games++;
    if (r.guestWon) guestWins++;
    if (r.hostWon) hostWins++;
    if (guestWins >= 1 && games >= 2) break;
    // rivincita doppio consenso
    await host.click('#ov-primary'); await sleep(800);
    await guest.click('#ov-primary'); await sleep(2500);
    await show('rematch' + game);
  }
  console.log('games complete:', games, 'guestWins:', guestWins, 'hostWins:', hostWins);
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !games || !guestWins ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(1); });
