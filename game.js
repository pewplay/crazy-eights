// ================================================================
//  CRAZY EIGHTS — PewPlay
//  @bg #13405e
//  @accent #ffcc33
//  @files art.js cards.js
//  Liberati delle carte giocando lo stesso seme o lo stesso valore.
//  Gli 8 sono jolly e cambiano il seme. Da 1 a 3 avversari.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, easeInOut } = PP;
  const A = PP.art, C = window.Cards;

  const GAME_ID = 'crazy-eights';
  const OPP = ['1 opponent', '2 opponents', '3 opponents'];
  const LENGTH = [{ label: 'One round', desc: 'First to empty their hand wins' }, { label: 'Match to 100', desc: 'Score the cards left in other hands' }];
  const NAMES = ['You', 'Ava', 'Leo', 'Mia'];
  const SUITS = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
  const FELT = '#17506f', BACK = '#7a1d2e';
  const cardPts = c => (c.r === 8 ? 50 : c.r >= 11 ? 10 : c.r);

  let opp = 1, len = 0;
  let players, hands, deck, pile, suit, turn, scores, choosing, wait, flying, drew, roundNo, over;
  let geo = {}, btns = {}, suitBtns = [];

  function start() {
    players = opp + 2;
    scores = new Array(players).fill(0);
    roundNo = 0;
    newRound();
    store.set('played', store.get('played', 0) + 1);
  }
  function newRound() {
    deck = [];
    for (let s = 0; s < 4; s++) for (let k = 1; k <= 13; k++) deck.push({ r: k, s });
    PP.shuffle(deck);
    const n = players === 2 ? 7 : 5;
    hands = [];
    for (let p = 0; p < players; p++) hands.push(deck.splice(0, n));
    sortHand(hands[0]);
    let first = deck.findIndex(c => c.r !== 8);
    pile = [deck.splice(first, 1)[0]];
    suit = pile[0].s;
    turn = roundNo % players; wait = 0.8; choosing = false; flying = []; drew = false; over = false;
  }
  function sortHand(h) { h.sort((a, b) => (a.r === 8) - (b.r === 8) || (a.s - b.s) || (a.r - b.r)); }
  const top = () => pile[pile.length - 1];
  const canPlay = c => c.r === 8 || c.s === suit || c.r === top().r;

  function refill() {
    if (deck.length) return true;
    if (pile.length < 2) return false;
    const t = pile.pop();
    deck = PP.shuffle(pile); pile = [t];
    PP.floatText('Pile reshuffled', PP.W / 2, geo.cy - geo.ch * 0.8, '#fff', 15);
    return true;
  }
  function drawCard(p) {
    if (!refill()) return null;
    const c = deck.pop();
    hands[p].push(c);
    if (p === 0) sortHand(hands[0]);
    flying.push({ card: c, x: geo.deck.x, y: geo.deck.y, tx: seat(p).x, ty: seat(p).y, t: 0, hidden: p !== 0, toHand: true });
    sfx.tone(300, 0.04, 'triangle', 0.06);
    return c;
  }
  function play(p, c, newSuit) {
    const from = p === 0 ? handPos(hands[0].indexOf(c)) : seat(p);
    hands[p] = hands[p].filter(x => x !== c);
    pile.push(c);
    suit = c.r === 8 ? newSuit : c.s;
    flying.push({ card: c, x: from.x, y: from.y, tx: geo.pile.x, ty: geo.pile.y, t: 0, rot: (Math.random() - 0.5) * 0.3 });
    sfx.tone(c.r === 8 ? 760 : 520, 0.06, 'triangle', 0.09);
    if (c.r === 8) { PP.floatText(`${SUITS[suit]}!`, geo.pile.x + geo.cw / 2, geo.pile.y - 10, '#ffcc33', 20); sfx.tone(980, 0.08, 'sine', 0.07); }
    if (hands[p].length === 1) PP.floatText(p === 0 ? 'Last card!' : `${NAMES[p]}: last card!`, seat(p).x + geo.cw / 2, seat(p).y - 6, '#ffcc33', 15);
    drew = false;
    if (!hands[p].length) return endRound(p);
    next();
  }
  function next() { turn = (turn + 1) % players; wait = turn === 0 ? 0.2 : 0.75; drew = false; }

  function aiTurn(p) {
    const h = hands[p];
    let options = h.filter(canPlay);
    if (!options.length) {
      if (drew || !refill()) { PP.floatText('Pass', seat(p).x + geo.sw / 2, seat(p).y + geo.sh + 24, 'rgba(255,255,255,.8)', 14); return next(); }
      drawCard(p); drew = true; wait = 0.55; return;
    }
    // tieni gli 8 per ultimi; preferisci il seme di cui hai più carte
    const count = s => h.filter(c => c.s === s && c.r !== 8).length;
    const non8 = options.filter(c => c.r !== 8);
    let pick;
    if (non8.length) pick = non8.sort((a, b) => count(b.s) - count(a.s) || cardPts(b) - cardPts(a))[0];
    else pick = options[0];
    const best = [0, 1, 2, 3].sort((a, b) => count(b) - count(a))[0];
    play(p, pick, best);
  }

  function endRound(w) {
    over = true;
    let gain = 0;
    hands.forEach((h, p) => { if (p !== w) gain += h.reduce((s, c) => s + cardPts(c), 0); });
    scores[w] += gain;
    roundNo++;
    if (w === 0) { sfx.win(); PP.burst(PP.W / 2, geo.hy, ['#ffcc33', '#fff', '#5ec8ff'], 60, 420, 5, 1.4, 300); } else sfx.lose();
    const matchOver = len === 0 || Math.max(...scores) >= 100;
    if (matchOver) {
      const st = store.get('stats', { wins: 0, games: 0 });
      st.games++;
      const iWon = len === 0 ? w === 0 : scores[0] === Math.max(...scores);
      if (iWon) st.wins++;
      store.set('stats', st);
      PP.game.overDelay = 1100;
      return PP.result({ title: iWon ? 'You win!' : `${NAMES[len === 0 ? w : scores.indexOf(Math.max(...scores))]} wins`,
        score: len === 0 ? gain : scores[0], label: 'points', record: false,
        stats: [{ label: 'Wins', value: st.wins }, { label: 'Games', value: st.games }] });
    }
    PP.state = 'over';
    setTimeout(() => PP.menu({
      kind: 'over', title: w === 0 ? 'Round won!' : `${NAMES[w]} won the round`,
      score: { value: gain, label: `points to ${NAMES[w]}` },
      stats: scores.map((v, p) => ({ label: NAMES[p], value: v, hi: p === 0 })),
      buttons: [{ label: 'Next round', primary: true, onClick: () => { PP.hideMenu(); PP.state = 'playing'; newRound(); } }, { label: 'Menu', onClick: PP.showMain }],
    }), 1000);
  }

  // ── GEOMETRIA ───────────────────────────────────
  // posti degli avversari: 1 = sinistra, 2 = sopra, 3 = destra
  const seatsFor = () => (players === 2 ? [2] : players === 3 ? [1, 3] : [1, 2, 3]);
  function layout() {
    const W = PP.W, H = PP.H;
    const cw = clamp(Math.min(W / 7, H / 6), 46, 100), ch = cw * 1.4;
    const n = Math.max(1, hands ? hands[0].length : 7);
    const spread = Math.min(cw * 1.06, (W - 24 - cw) / Math.max(1, n - 1));
    const sw = cw * 0.6, sh = sw * 1.4;
    const hy = H - ch - Math.max(12, H * 0.025);
    const cy = (58 + sh + 30 + hy - 26) / 2;
    geo = { W, H, cw, ch, spread, sw, sh, hy, hx: W / 2 - ((n - 1) * spread + cw) / 2, cy, deck: { x: W / 2 - cw * 1.25, y: cy - ch / 2 }, pile: { x: W / 2 + cw * 0.25, y: cy - ch / 2 } };
  }
  const handPos = i => ({ x: geo.hx + i * geo.spread, y: geo.hy });
  function seat(p) {
    if (p === 0) return { x: geo.W / 2 - geo.cw / 2, y: geo.hy };
    const s = seatsFor()[p - 1], { W, H, sw, sh } = geo;
    if (s === 2) return { x: W / 2 - sw / 2, y: 58 };
    return { x: s === 1 ? 16 : W - 16 - sw, y: geo.cy - sh / 2 };
  }

  // ── DISEGNO ─────────────────────────────────────
  function draw(ctx, W, H) {
    layout();
    A.table(ctx, W, H, FELT);
    if (!hands) { A.grain(ctx, W, H, 0.05); return; }
    const { cw, ch, sw, sh } = geo;
    const hiddenFly = new Set(flying.map(f => f.card));
    for (let p = 1; p < players; p++) {
      const s = seat(p), n = hands[p].filter(c => !hiddenFly.has(c)).length, horiz = seatsFor()[p - 1] === 2;
      for (let k = 0; k < n; k++) {
        const o = (k - (n - 1) / 2);
        if (horiz) C.back(ctx, s.x + o * sw * 0.28, s.y, sw, sh, BACK);
        else C.back(ctx, s.x, s.y + o * sh * 0.14, sw, sh, BACK);
      }
      const ly = horiz ? s.y + sh + 14 : s.y + sh / 2 + Math.max(sh * 0.6, n * sh * 0.07) + sh * 0.5 + 6;
      tag(ctx, s.x + sw / 2, ly, `${NAMES[p]} · ${hands[p].length}`, turn === p && !over);
    }
    // mazzo e pila
    const dk = geo.deck;
    if (deck.length) for (let k = Math.min(4, Math.ceil(deck.length / 8)) - 1; k >= 0; k--) C.back(ctx, dk.x - k * 1.5, dk.y - k * 1.5, cw, ch, BACK);
    else C.slot(ctx, dk.x, dk.y, cw, ch, '');
    const pl = geo.pile;
    const shown = pile.filter(c => !hiddenFly.has(c));
    for (let k = Math.max(0, shown.length - 3); k < shown.length; k++) {
      ctx.save(); ctx.translate(pl.x + cw / 2, pl.y + ch / 2); ctx.rotate(((k * 37) % 9 - 4) * 0.025);
      C.face(ctx, -cw / 2, -ch / 2, cw, ch, shown[k]); ctx.restore();
    }
    // seme attivo
    const sx = pl.x + cw + 18, sy = geo.cy;
    if (sx + 40 < W) {
      ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.arc(sx + 16, sy, 20, 0, Math.PI * 2); ctx.fill();
      C.suit(ctx, suit, sx + 16, sy, 22, C.isRed(suit) ? '#ff5a6e' : '#fff');
    }
    // mano
    const myTurn = turn === 0 && !over && !choosing && !flying.length;
    hands[0].forEach((c, i) => {
      if (hiddenFly.has(c)) return;
      const q = handPos(i), ok = canPlay(c);
      C.face(ctx, q.x, q.y - (myTurn && ok ? 10 : 0), cw, ch, c, null, myTurn && !ok ? 0.3 : 0);
    });
    for (const f of flying) {
      const t = easeInOut(clamp(f.t, 0, 1)), x = lerp(f.x, f.tx, t), y = lerp(f.y, f.ty, t);
      ctx.save(); ctx.translate(x + cw / 2, y + ch / 2); ctx.rotate((f.rot || 0) * t);
      if (f.hidden) C.back(ctx, -cw / 2, -ch / 2, cw, ch, BACK); else C.face(ctx, -cw / 2, -ch / 2, cw, ch, f.card);
      ctx.restore();
    }
    tag(ctx, W / 2, geo.hy - 22, myTurn ? (hands[0].some(canPlay) ? 'Your turn' : drew ? 'No match — pass' : 'No match — draw a card') : 'You', myTurn);
    // pulsanti
    btns.pass = myTurn && drew && !hands[0].some(canPlay) ? A.button(ctx, W / 2 - 55, geo.hy - 80, 110, 40, 'Pass', { primary: true, color: '#ffcc33' }) : null;
    if (myTurn && !drew && !hands[0].some(canPlay) && Math.sin(PP.time * 5) > 0) { ctx.strokeStyle = '#ffcc33'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(dk.x - 3, dk.y - 3, cw + 6, ch + 6, 8); ctx.stroke(); }
    if (choosing) {
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 0, W, H);
      PP.text('Choose the new suit', W / 2, geo.cy - cw * 1.05, 20, '#fff', 'center', 800);
      const bs = Math.min(84, W / 5), y = geo.cy - bs / 2 + 10;
      suitBtns = [0, 1, 2, 3].map(s => {
        const x = W / 2 - bs * 2.15 + s * bs * 1.1;
        A.panel(ctx, x, y, bs, bs, 16, '#f6f1e6');
        C.suit(ctx, s, x + bs / 2, y + bs / 2, bs * 0.55);
        return { x, y, w: bs, h: bs, s };
      });
    }
    PP.drawFx();
    PP.text(len ? `Round ${roundNo + 1}` : 'Crazy Eights', 14, 22, 17, '#fff', 'left', 850);
    PP.text(len ? scores.map((v, p) => `${NAMES[p]} ${v}`).join(' · ') : `${deck.length} cards in the deck`, 14, 42, 11.5, 'rgba(255,255,255,.72)', 'left', 650);
    A.grain(ctx, W, H, 0.045);
  }
  function tag(ctx, x, y, t, on) {
    ctx.font = `800 13px ${PP.FONT}`;
    const w = ctx.measureText(t).width + 22, bx = clamp(x - w / 2, 6, PP.W - w - 6);
    ctx.fillStyle = on ? 'rgba(255,204,51,.95)' : 'rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.roundRect(bx, y - 12, w, 24, 12); ctx.fill();
    PP.text(t, bx + w / 2, y + 0.5, 13, on ? '#3a2200' : '#fff', 'center', 800);
  }

  // ── INPUT ───────────────────────────────────────
  let pending = null;
  function pointerDown(p) {
    if (!hands || over) return;
    if (choosing) {
      const b = suitBtns.find(b => A.hit(p, b));
      if (b) { choosing = false; play(0, pending, b.s); pending = null; }
      return;
    }
    if (turn !== 0 || flying.length) return;
    if (A.hit(p, btns.pass)) return next();
    const dk = geo.deck;
    if (p.x >= dk.x && p.x <= dk.x + geo.cw && p.y >= dk.y && p.y <= dk.y + geo.ch) {
      if (hands[0].some(canPlay)) { PP.floatText('You have a card to play', PP.W / 2, geo.hy - 50, '#ffe0a0', 14); return; }
      if (drew) return;
      if (drawCard(0)) drew = true; else next();
      return;
    }
    for (let i = hands[0].length - 1; i >= 0; i--) {
      const q = handPos(i);
      if (p.x >= q.x && p.x <= q.x + geo.cw && p.y >= q.y - 12 && p.y <= q.y + geo.ch) {
        const c = hands[0][i];
        if (!canPlay(c)) { PP.floatText(`Play ${SUITS[suit].toLowerCase()} or a ${C.RANKS[top().r]}`, PP.W / 2, geo.hy - 50, '#ffd0d0', 14); sfx.tone(170, 0.06, 'square', 0.05); return; }
        if (c.r === 8) {
          if (hands[0].length === 1) return play(0, c, c.s);
          pending = c; choosing = true; return;
        }
        return play(0, c);
      }
    }
  }
  function keyDown(code) {
    if (choosing && /^Digit[1-4]$/.test(code)) { const s = +code.slice(5) - 1; choosing = false; play(0, pending, s); pending = null; }
  }
  function update(dt) {
    if (!hands) return;
    for (const f of flying) f.t += dt * 4.2;
    flying = flying.filter(f => f.t < 1);
    if (over || flying.length || choosing) return;
    wait -= dt;
    if (wait <= 0 && turn !== 0) aiTurn(turn);
  }

  function demo(n) {
    opp = n === 2 ? 2 : 1;
    start();
    const steps = [0, 3, 6, 2][n];
    for (let k = 0; k < steps && !over; k++) {
      if (turn === 0) { const c = hands[0].find(canPlay); if (c) play(0, c, 1); else { drawCard(0); next(); } }
      else aiTurn(turn);
    }
    while (turn !== 0 && !over) aiTurn(turn);
    if (n === 3 && hands[0].some(c => c.r === 8)) { pending = hands[0].find(c => c.r === 8); choosing = true; }
    flying = []; wait = 99; PP.clearFx();
  }

  function icon(c, S) {
    A.table(c, S, S, FELT, { vignette: 0.6 });
    const w = S * 0.32, h = w * 1.4;
    [{ r: 8, s: 1 }, { r: 8, s: 0 }, { r: 8, s: 2 }].forEach((card, i) => {
      c.save(); c.translate(S / 2, S * 0.86); c.rotate((i - 1) * 0.3); C.face(c, -w / 2, -h - S * 0.1, w, h, card); c.restore();
    });
  }

  PP.run({
    id: GAME_ID,
    title: 'Crazy Eights',
    intro: 'Match the suit or the value of the top card and be the first to empty your hand.\nEights are wild: play one to choose a new suit.',
    stats: () => { const st = store.get('stats', { wins: 0, games: 0 }); return [{ label: 'Wins', value: st.wins, hi: true }, { label: 'Games', value: st.games }]; },
    choices: () => [
      { label: 'Opponents', value: opp, options: OPP, onChange: i => { opp = i; store.set('opp', i); } },
      { label: 'Game', style: 'cards', value: len, options: LENGTH, onChange: i => { len = i; store.set('len', i); } },
    ],
    pauseText: () => `${hands[0].length} cards in your hand`,
    init() { opp = store.get('opp', 1); len = store.get('len', 0); },
    start, update, draw, pointerDown, keyDown, demo, icon,
  });
})();
