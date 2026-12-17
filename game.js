/* Crazy Eights by PewPlay — original PewPlay game, revised.
   Rules, card art (cards.js), opponents (1-3), game lengths (one round /
   match to 100) and the Normal computer player are kept from the original:
   match suit or value, eights are wild and choose the next suit, draw one
   card when stuck and pass if it does not fit, 7 cards each with one rival
   and 5 each with two or three, round winner scores the cards left in the
   other hands (eights 50, picture cards 10, others face value).
   Shell rebuilt on the common PewPlay UI: vs Computer (Easy/Normal/Hard,
   1-3 rivals), 2 players on one device (pass-the-device, hands hidden)
   and Online (common lobby, host arbitrates). Crazy Eights is turn-based,
   so there is no pewplay-net.js / latency rule 4a and no lag-test: the
   host holds the deck and both hands, the guest sends only intentions
   (play this card / draw / pass) and the host broadcasts the table with
   the guest's own hand and the rival's card count only — the host's hand
   and the deck order are never sent to the guest.
   Shell: card-room identity (green felt, wooden rail, cream panels,
   burgundy/gold), zero bars — mode panel top-left, big scoreboard
   top-centre, red fullscreen + pause/sound top-right (fullscreen also
   in the menu), mini ping bottom-left online only. Tap a card to play:
   no extra touch controls needed. */
(function () {
  'use strict';
  var C = window.Cards;
  var GAME_ID = 'crazy-eights';
  var SUITS = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
  var SUIT_ID = ['i-spades', 'i-hearts', 'i-diamonds', 'i-clubs'];
  var RANKS = ['', 'Ace', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Jack', 'Queen', 'King'];
  var CPU_NAMES = ['You', 'Ava', 'Leo', 'Mia'];
  var MARKS = ['●', '■', '▲', '◆'];   // shape per player, besides colour
  function cardPts(c) { return c.r === 8 ? 50 : c.r >= 11 ? 10 : c.r; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function cardName(c) { return RANKS[c.r] + ' of ' + SUITS[c.s]; }
  function sameCard(a, b) { return a && b && a.r === b.r && a.s === b.s; }
  /* old save keys/formats kept: crazy-eights:opp, :len, :stats {wins,games},
     :played, :muted (JSON). New: :level. */
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 2000;
    var g = ac.createGain(); g.gain.value = vol || 0.05;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sCard(wild) { noise(0.09, 0.05, 2400); tone(wild ? 760 : 520, 0.07, 'triangle', 0.08); if (wild) tone(980, 0.1, 'sine', 0.06); }
  function sDraw() { noise(0.08, 0.04, 1600); tone(320, 0.05, 'triangle', 0.05); }
  function sBad() { tone(170, 0.08, 'square', 0.04); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var startEl = $('start'), stageEl = $('stage');
  var hudModeEl = $('hud-mode'), scoreEl = $('scoreboard');
  var hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var pingEl = $('ping'), pingMs = $('ping-ms');
  var overlayEl = $('overlay'), passEl = $('pass'), suitEl = $('suit-picker');
  var resultEl = $('result'), hintEl = $('hint'), recordEl = $('record');
  var hudTurn = $('hud-turn'), hudScore = $('hud-score'), hudSuit = $('hud-suit'), sbScoresName = $('sb-scores-name');
  var opponentsEl = $('opponents'), handEl = $('hand'), handLabel = $('hand-label');
  var deckEl = $('deck'), pileEl = $('pile'), suitBox = $('suit-box'), passBtn = $('btn-pass');

  /* ---------- state ---------- */
  var mode = 'cpu';                 // cpu | duo | online
  var opp = clamp(store('opp') === null ? 1 : store('opp'), 0, 2);   // rivals-1, old save
  var len = clamp(store('len') || 0, 0, 1);                          // 0 one round, 1 match 100
  var level = clamp(store('level') === null ? 1 : store('level'), 0, 2);
  var playing = false, paused = false, panelOpen = false, passOpen = false, counted = false;
  var viewer = 0, sessionFirst = 0, pendingEight = null;
  var room = null, mySlot = 0;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var timers = [];
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }

  var S = null;   // authoritative state (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0, t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function sortHand(h) {
    h.sort(function (a, b) { return ((a.r === 8) - (b.r === 8)) || (a.s - b.s) || (a.r - b.r); });
  }
  function playersN() { return mode === 'cpu' ? opp + 2 : 2; }
  function names() {
    if (mode === 'cpu') return CPU_NAMES.slice(0, playersN());
    if (mode === 'duo') return ['Player 1', 'Player 2'];
    return mySlot === 0 ? ['You', 'Rival'] : ['Rival', 'You'];
  }
  function isYou(p) { return mode !== 'duo' && p === (mode === 'cpu' ? 0 : mySlot); }
  function verb(p, third, second) { return isYou(p) ? second : third; }

  function resetMatch(first) {
    S = {
      players: playersN(), hands: [], deck: [], pile: [], suit: 0,
      turn: first, scores: [], roundNo: 0, first: first, drew: false,
      over: false, matchOver: false, winner: -1, matchWinner: -1, gain: 0, last: null
    };
    for (var p = 0; p < S.players; p++) { S.hands.push([]); S.scores.push(0); }
    dealRound();
  }
  function dealRound() {
    var deck = [];
    for (var s = 0; s < 4; s++) for (var r = 1; r <= 13; r++) deck.push({ r: r, s: s });
    shuffle(deck);
    var n = S.players === 2 ? 7 : 5;               // original deal
    for (var p = 0; p < S.players; p++) S.hands[p] = deck.splice(0, n);
    S.hands.forEach(sortHand);
    var first = deck.findIndex(function (c) { return c.r !== 8; });
    S.pile = [deck.splice(first, 1)[0]];
    S.deck = deck;
    S.suit = S.pile[0].s;
    S.turn = (S.first + S.roundNo) % S.players;    // starter rotates, as original
    S.drew = false; S.over = false; S.winner = -1; S.gain = 0; S.last = null;
  }
  function topOf(pileTop) { return pileTop; }
  function canPlayOn(c, suit, top) { return c.r === 8 || c.s === suit || c.r === top.r; }

  /* view model for drawing/HUD, whatever the mode */
  function view() {
    if (mode === 'online' && mySlot === 1) {
      if (!G) return null;
      return {
        viewer: 1, players: 2, hand: G.guestHand, counts: G.counts,
        deckN: G.deckN, top: G.top, suit: G.suit, turn: G.turn,
        scores: G.scores, roundNo: G.roundNo, drew: G.drew, over: G.over,
        matchOver: G.matchOver, winner: G.winner, matchWinner: G.matchWinner,
        gain: G.gain, last: G.last
      };
    }
    if (!S) return null;
    return {
      viewer: viewer, players: S.players, hand: S.hands[viewer],
      counts: S.hands.map(function (h) { return h.length; }),
      deckN: S.deck.length, top: S.pile[S.pile.length - 1], suit: S.suit,
      turn: S.turn, scores: S.scores, roundNo: S.roundNo, drew: S.drew,
      over: S.over, matchOver: S.matchOver, winner: S.winner,
      matchWinner: S.matchWinner, gain: S.gain, last: S.last
    };
  }
  function myTurn() {
    var v = view();
    if (!playing || !v || v.over || panelOpen || passOpen || localLock || pendingEight) return false;
    if (mode === 'duo') return v.turn === viewer;
    if (mode === 'cpu') return v.turn === 0;
    return v.turn === mySlot;
  }
  function playableIn(hand, v) {
    return hand.filter(function (c) { return canPlayOn(c, v.suit, v.top); });
  }

  /* ---------- computer players ----------
     Normal is the original PewPlay logic (keep eights for last, prefer the
     suit held most, then shed high cards; a played eight calls the suit
     held most). Easy often plays at random. Hard counts the cards on
     the pile and blocks the next player (calibrated in simulation:
     Hard beats Normal in about 51% of two-player rounds, Normal beats
     Easy in about 56%). */
  function suitCount(hand, s) { return hand.filter(function (c) { return c.s === s && c.r !== 8; }).length; }
  function bestSuit(hand) {
    return [0, 1, 2, 3].sort(function (a, b) { return suitCount(hand, b) - suitCount(hand, a); })[0];
  }
  function aiChoose(hand, suit, top, nextCount, pile) {
    var options = hand.filter(function (c) { return canPlayOn(c, suit, top); });
    if (!options.length) return null;
    var pick, call = null;
    if (level === 0 && Math.random() < 0.55) {
      pick = options[(Math.random() * options.length) | 0];
    } else if (level === 2) {
      /* Hard: Normal's suit-majority shedding, plus card counting.
         Among cards of the suit held most it plays the one the next
         player is least likely to answer (unseen cards = not in this
         hand and not already on the pile), spends a wild eight when
         the next player is down to one card, and sheds an eight when
         both hands are nearly out instead of risking its 50 points. */
      var eights = options.filter(function (c) { return c.r === 8; });
      var non8 = options.filter(function (c) { return c.r !== 8; });
      if (eights.length && hand.length > 1 &&
          (nextCount === 1 || (hand.length <= 2 && nextCount <= 2))) {
        pick = eights[0];
        var restE = hand.filter(function (x) { return x !== pick; });
        call = restE.length === 1 ? restE[0].s : bestSuit(restE);
      } else if (non8.length) {
        var mx = Math.max.apply(null, non8.map(function (c) { return suitCount(hand, c.s); }));
        var cand = non8.filter(function (c) { return suitCount(hand, c.s) === mx; });
        var known = {};
        hand.concat(pile || []).forEach(function (c) { known[c.r + '-' + c.s] = 1; });
        var unseen = [];
        for (var s = 0; s < 4; s++) for (var r = 1; r <= 13; r++)
          if (!known[r + '-' + s]) unseen.push({ r: r, s: s });
        function answerProb(c) {
          var play = unseen.filter(function (x) { return canPlayOn(x, c.s, c); }).length;
          var U = unseen.length, n = Math.min(nextCount, U), miss = 1, k;
          if (U - play < n) return 1;
          for (k = 0; k < n; k++) miss *= (U - play - k) / (U - k);
          return 1 - miss;
        }
        pick = cand.sort(function (a, b) {
          return (answerProb(a) - answerProb(b)) || (cardPts(b) - cardPts(a));
        })[0];
      } else pick = options[0];
    } else {
      var plain = options.filter(function (c) { return c.r !== 8; });
      if (plain.length) {
        pick = plain.sort(function (a, b) {
          return (suitCount(hand, b.s) - suitCount(hand, a.s)) || (cardPts(b) - cardPts(a));
        })[0];
      } else pick = options[0];
    }
    var rest = hand.filter(function (x) { return x !== pick; });
    if (call === null) {
      call = level === 0 && Math.random() < 0.4 ? (Math.random() * 4) | 0 : bestSuit(rest);
    }
    return { card: pick, suit: call };
  }
  function maybeCpu() {
    if (mode !== 'cpu' || !playing || !S || S.over || S.turn === 0) return;
    after(reduced ? 0.3 : 0.72, function () {
      if (mode !== 'cpu' || !playing || !S || S.over || S.turn === 0) return;
      var p = S.turn;
      var choice = aiChoose(S.hands[p], S.suit, S.pile[S.pile.length - 1],
        S.hands[(p + 1) % S.players].length, S.pile);
      if (choice) applyPlay(p, choice.card, choice.suit);
      else if (!S.drew) { applyDraw(p); }
      else applyPass(p);
    });
  }

  /* ---------- authoritative actions ---------- */
  function refill() {
    if (S.deck.length) return true;
    if (S.pile.length < 2) return false;
    var t = S.pile.pop();
    S.deck = shuffle(S.pile); S.pile = [t];
    S.last = { kind: 'reshuffle' };
    return true;
  }
  function applyPlay(p, card, chosenSuit) {
    if (!S || S.over || S.turn !== p || !card) return false;
    var idx = S.hands[p].findIndex(function (c) { return sameCard(c, card); });
    if (idx < 0) return false;
    var c = S.hands[p][idx];
    if (!canPlayOn(c, S.suit, S.pile[S.pile.length - 1])) return false;
    if (c.r === 8 && S.hands[p].length > 1 && !(chosenSuit >= 0 && chosenSuit <= 3)) return false;
    S.hands[p].splice(idx, 1);
    S.pile.push(c);
    S.suit = c.r === 8 ? (S.hands[p].length ? chosenSuit : c.s) : c.s;
    S.drew = false;
    S.last = { kind: 'play', p: p, card: c, suit: S.suit, left: S.hands[p].length };
    sCard(c.r === 8);
    if (!S.hands[p].length) { endRound(p); return true; }
    S.turn = (S.turn + 1) % S.players;
    afterAction();
    return true;
  }
  function applyDraw(p) {
    if (!S || S.over || S.turn !== p || S.drew) return false;
    var v = { suit: S.suit, top: S.pile[S.pile.length - 1] };
    if (playableIn(S.hands[p], v).length) return false;   // must play if you can
    if (!refill()) {   // nothing to draw: pass, as the original
      S.last = { kind: 'pass', p: p };
      S.turn = (S.turn + 1) % S.players;
      afterAction();
      return true;
    }
    var c = S.deck.pop();
    S.hands[p].push(c); sortHand(S.hands[p]);
    S.drew = true;
    S.last = { kind: 'draw', p: p, card: p === viewer && mode !== 'online' ? c : null };
    sDraw();
    afterAction(true);
    return true;
  }
  function applyPass(p) {
    if (!S || S.over || S.turn !== p || !S.drew) return false;
    var v = { suit: S.suit, top: S.pile[S.pile.length - 1] };
    if (playableIn(S.hands[p], v).length) return false;
    S.last = { kind: 'pass', p: p };
    S.drew = false;
    S.turn = (S.turn + 1) % S.players;
    afterAction();
    return true;
  }
  function endRound(w) {
    S.over = true; S.winner = w;
    var gain = 0;
    S.hands.forEach(function (h, p) {
      if (p !== w) gain += h.reduce(function (sum, c) { return sum + cardPts(c); }, 0);
    });
    S.gain = gain; S.scores[w] += gain;
    S.matchOver = len === 0 || Math.max.apply(null, S.scores) >= 100;
    S.matchWinner = S.matchOver
      ? (len === 0 ? w : S.scores.indexOf(Math.max.apply(null, S.scores))) : -1;
    if (mode === 'online') broadcast();
    render();
    after(reduced ? 0.4 : 1.05, roundOverPanel);
  }
  function afterAction(stay) {
    if (mode === 'online') broadcast();
    render();
    if (!S || S.over) return;
    if (mode === 'cpu') maybeCpu();
    else if (mode === 'duo' && !stay && S.turn !== viewer) {
      var p = S.turn;
      after(reduced ? 0.15 : 0.55, function () {
        if (playing && mode === 'duo' && S && !S.over && S.turn === p && p !== viewer) {
          passTo(p, lastText() + ' ' + names()[p] + ', your turn.');
        }
      });
    }
  }
  function nextRound() {
    if (!S || !S.over || S.matchOver) return;
    S.roundNo++;
    dealRound();
    viewer = mode === 'duo' ? S.turn : viewer;
    if (mode === 'online') broadcast();
    hidePanel(); render();
    resultEl.textContent = 'Round ' + (S.roundNo + 1) + ' — ' +
      names()[S.turn] + verb(S.turn, ' starts', ' start') + '. Follow ' + SUITS[S.suit] + '.';
    if (mode === 'cpu') maybeCpu();
    else if (mode === 'duo') passTo(S.turn, resultEl.textContent);
  }

  /* ---------- text for the last action ---------- */
  function lastText() {
    var v = view(); if (!v || !v.last) return '';
    var n = names(), L = v.last;
    if (L.kind === 'reshuffle') return 'Pile reshuffled into a new deck.';
    if (L.kind === 'draw') {
      return n[L.p] + verb(L.p, ' draws a card.', ' draw a card.') +
        (L.card && isYou(L.p) ? ' It is the ' + cardName(L.card) + '.' : '');
    }
    if (L.kind === 'pass') return n[L.p] + verb(L.p, ' passes.', ' pass.');
    if (L.kind === 'play') {
      var t = n[L.p] + verb(L.p, ' plays the ', ' play the ') + cardName(L.card) + '.';
      if (L.card.r === 8 && L.left > 0) t += ' Suit is now ' + SUITS[L.suit] + '.';
      if (L.left === 1) t += ' ' + n[L.p] + verb(L.p, ' has', ' have') + ' one card left!';
      if (L.left === 0) t += ' ' + n[L.p] + verb(L.p, ' wins the round!', ' win the round!');
      return t;
    }
    return '';
  }

  /* ---------- drawing the table (DOM cards, art from cards.js) ---------- */
  function cardCanvas(card, back) {
    var cv = document.createElement('canvas');
    cv.width = 200; cv.height = 280;
    var ctx = cv.getContext('2d');
    if (back) C.back(ctx, 4, 4, 192, 272, '#7a1d2e');
    else C.face(ctx, 4, 4, 192, 272, card);
    return cv;
  }
  function suitSvg(s, fill) {
    return '<svg viewBox="0 0 100 100" aria-hidden="true"><use href="#' + SUIT_ID[s] +
      '" fill="' + fill + '"/></svg>';
  }
  function render() {
    var v = view(); if (!v) return;
    var n = names();
    /* opponents */
    opponentsEl.innerHTML = '';
    for (var p = 0; p < v.players; p++) {
      if (p === v.viewer) continue;
      var seat = document.createElement('div');
      seat.className = 'seat' + (v.turn === p && !v.over ? ' on' : '');
      var backs = '';
      var shown = Math.min(v.counts[p], 9);
      seat.innerHTML = '<span class="who">' + MARKS[p] + ' ' + n[p] + ' · ' +
        v.counts[p] + (v.counts[p] === 1 ? ' card' : ' cards') + '</span>' +
        '<span class="backs"></span>' +
        (v.counts[p] === 1 && !v.over ? '<span class="last">LAST CARD</span>' : '');
      var backsEl = seat.querySelector('.backs');
      for (var k = 0; k < shown; k++) backsEl.appendChild(cardCanvas(null, true));
      opponentsEl.appendChild(seat);
    }
    /* centre */
    deckEl.innerHTML = '';
    deckEl.appendChild(cardCanvas(null, true));
    var dn = document.createElement('span');
    dn.className = 'deck-n'; dn.textContent = v.deckN + ' in deck';
    deckEl.appendChild(dn);
    var canDraw = myTurn() && !v.drew && !playableIn(v.hand, v).length;
    deckEl.classList.toggle('can-draw', !!canDraw);
    deckEl.setAttribute('aria-label', canDraw
      ? 'Draw a card (' + v.deckN + ' in the deck)'
      : 'Deck, ' + v.deckN + ' cards. You can draw only with no playable card.');
    pileEl.innerHTML = '';
    pileEl.appendChild(cardCanvas(v.top, false));
    pileEl.setAttribute('aria-label', 'Top card: ' + cardName(v.top));
    if (v.last && v.last.kind === 'play' && !reduced) {
      pileEl.classList.remove('pop'); void pileEl.offsetWidth; pileEl.classList.add('pop');
    }
    var red = v.suit === 1 || v.suit === 2;
    suitBox.className = red ? 'red' : 'black';
    suitBox.innerHTML = suitSvg(v.suit, red ? '#d2273f' : '#26221a') +
      '<span>' + SUITS[v.suit] + '</span>';
    suitBox.setAttribute('aria-label', 'Suit to follow: ' + SUITS[v.suit]);
    /* hand */
    handEl.innerHTML = '';
    var turn = myTurn();
    var hand = passOpen ? [] : v.hand;
    var count = passOpen ? v.counts[v.viewer] : hand.length;
    for (var i = 0; i < count; i++) {
      var btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'card'; btn.style.zIndex = i + 1;
      if (passOpen) {
        btn.appendChild(cardCanvas(null, true));
        btn.disabled = true;
        btn.setAttribute('aria-label', 'Hidden card');
      } else {
        var c = hand[i], ok = canPlayOn(c, v.suit, v.top);
        btn.appendChild(cardCanvas(c, false));
        btn.dataset.r = c.r; btn.dataset.s = c.s;
        if (c.r === 8) btn.classList.add('wild');
        if (turn && ok) btn.classList.add('playable');
        if (turn && !ok) btn.classList.add('dim');
        btn.setAttribute('aria-label', cardName(c) +
          (c.r === 8 ? ', wild eight' : '') + (turn ? (ok ? ', playable' : ', not playable now') : ''));
        btn.addEventListener('click', (function (card) {
          return function (e) { e.currentTarget.blur(); humanPlay(card); };
        })(c));
      }
      handEl.appendChild(btn);
    }
    /* overlap so a big hand always fits */
    requestAnimationFrame(function () {
      var w = handEl.clientWidth, cw = handEl.firstChild ? handEl.firstChild.offsetWidth : 80;
      if (count > 1 && w) {
        var step = Math.min(cw - 6, Math.max(14, (w - cw - 4) / (count - 1)));
        handEl.style.setProperty('--overlap', (step - cw) + 'px');
      } else handEl.style.setProperty('--overlap', '0px');
    });
    handLabel.textContent = passOpen ? '' :
      MARKS[v.viewer] + ' ' + n[v.viewer] + ' · ' + v.counts[v.viewer] +
      (v.counts[v.viewer] === 1 ? ' card' : ' cards') +
      (len === 1 ? ' · ' + v.scores[v.viewer] + ' points' : '');
    /* HUD + hint: mode panel top-left, scoreboard top-centre */
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer'
      : mode === 'duo' ? '2 players' : 'Online';
    hudModeSub.textContent = (mode === 'cpu' ? ['Easy', 'Normal', 'Hard'][level] + ' · ' : '') +
      (len === 1 ? 'Match to 100 · round ' + (v.roundNo + 1) : 'One round');
    hudTurn.textContent = v.over ? (v.matchOver ? 'Match over' : 'Round over')
      : turn ? 'Your turn' : n[v.turn] + ' to play';
    hudTurn.className = 'sb-turn' + (turn && !v.over ? ' yours' : '');
    hudSuit.className = 'sb-follow' + ((v.suit === 1 || v.suit === 2) ? ' red' : '');
    hudSuit.innerHTML = suitSvg(v.suit, (v.suit === 1 || v.suit === 2) ? '#d2273f' : '#26221a') +
      '<span>' + SUITS[v.suit] + ' / ' + RANKS[v.top.r] + '</span>';
    sbScoresName.textContent = len === 1 ? 'Scores · first to 100' : 'Cards in hand';
    hudScore.textContent = len === 1
      ? n.map(function (nm, p) { return nm + ' ' + v.scores[p]; }).join(' · ')
      : n.map(function (nm, p) { return nm + ' ' + v.counts[p]; }).join(' · ');
    var canPass = turn && v.drew && !playableIn(v.hand, v).length;
    passBtn.classList.toggle('hidden', !canPass);
    hintEl.textContent = v.over ? ''
      : passOpen ? 'Hands stay hidden until the next player is ready'
      : turn ? (playableIn(v.hand, v).length
          ? 'Tap a raised card to play it · eights are wild'
          : v.drew ? 'Still no match — pass your turn' : 'No match — tap the deck to draw')
      : mode === 'cpu' ? n[v.turn] + ' is playing…'
      : mode === 'online' ? 'Waiting for your rival…'
      : 'Pass the device';
    if (v.last) resultEl.textContent = lastText();
  }

  /* ---------- human input ---------- */
  function humanPlay(card) {
    if (!myTurn()) return;
    var v = view();
    if (!canPlayOn(card, v.suit, v.top)) {
      resultEl.textContent = 'Play ' + SUITS[v.suit].toLowerCase() + ' or a ' + RANKS[v.top.r] + ' — eights always fit.';
      sBad(); return;
    }
    if (card.r === 8 && v.hand.length > 1) {
      pendingEight = card;
      suitEl.classList.remove('hidden');
      var first = suitEl.querySelector('.suit-btn');
      if (first) first.focus();
      return;
    }
    sendAction({ k: 'play', card: { r: card.r, s: card.s }, suit: card.s });
  }
  function sendAction(m) {
    if (mode === 'online' && mySlot === 1) {
      localLock = true; render();
      if (!room.sendDirect(m, { reliable: true })) room.send(m.k, m);
      return;
    }
    var p = mode === 'duo' ? viewer : mySlot;
    if (m.k === 'play') applyPlay(p, m.card, m.suit);
    else if (m.k === 'draw') applyDraw(p);
    else if (m.k === 'pass') applyPass(p);
  }
  deckEl.addEventListener('click', function (e) {
    e.currentTarget.blur();
    if (!myTurn()) return;
    var v = view();
    if (playableIn(v.hand, v).length) {
      resultEl.textContent = 'You have a card to play — raised cards fit.';
      sBad(); return;
    }
    if (v.drew) { resultEl.textContent = 'You already drew — pass if it does not fit.'; sBad(); return; }
    sendAction({ k: 'draw' });
  });
  passBtn.addEventListener('click', function (e) {
    e.currentTarget.blur();
    if (myTurn()) sendAction({ k: 'pass' });
  });
  /* suit picker */
  var suitBtns = $('suit-btns');
  SUITS.forEach(function (name, s) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'suit-btn' + (s === 1 || s === 2 ? ' red' : '');
    b.dataset.suit = s;
    b.innerHTML = suitSvg(s, s === 1 || s === 2 ? '#d2273f' : '#1c1f2b') + name;
    b.setAttribute('aria-label', 'Choose ' + name);
    b.addEventListener('click', function (e) { e.currentTarget.blur(); chooseSuit(s); });
    suitBtns.appendChild(b);
  });
  function chooseSuit(s) {
    if (!pendingEight) return;
    var card = pendingEight; pendingEight = null;
    suitEl.classList.add('hidden');
    sendAction({ k: 'play', card: { r: card.r, s: card.s }, suit: s });
  }
  document.addEventListener('keydown', function (e) {
    if (pendingEight) {
      var si = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
      if (si >= 0) { e.preventDefault(); chooseSuit(si); }
      return;
    }
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (e.key === 'Escape' && fsElement()) return; // Esc exits fullscreen, no pause
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen && !passOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (!myTurn()) return;
    if (e.code === 'KeyD') { e.preventDefault(); deckEl.click(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      var cards = Array.prototype.slice.call(handEl.querySelectorAll('.card:not([disabled])'));
      if (!cards.length) return;
      var idx = cards.indexOf(document.activeElement);
      idx = idx < 0 ? 0 : clamp(idx + (e.key === 'ArrowRight' ? 1 : -1), 0, cards.length - 1);
      cards[idx].focus(); e.preventDefault();
    }
  });

  /* ---------- panels / round over ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, title, text, primary, pf, secondary, sf) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').textContent = text;
    var p = $('ov-primary'), s = $('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  $('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  $('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function roundOverPanel() {
    var v = view();
    if (!v || !v.over || panelOpen) return;
    var n = names();
    if (!v.matchOver) {
      var w = v.winner;
      if (isYou(w)) sWin(); else if (mode !== 'duo') sLose();
      showPanel('Round ' + (v.roundNo + 1) + ' over',
        n[w] + verb(w, ' wins the round!', ' win the round!'),
        '+' + v.gain + ' points to ' + n[w] + ' for the cards left in hand.\n' +
          n.map(function (nm, p) { return nm + ' ' + v.scores[p]; }).join(' · ') + ' — first to 100.',
        'Next round', function () {
          hidePanel();
          if (mode === 'online' && mySlot === 1) {
            if (!room.sendDirect({ k: 'next' }, { reliable: true })) room.send('next', { k: 'next' });
            showPanel('Match to 100', 'Next round…', 'Waiting for the next deal.',
              'Waiting…', function () {}, 'Leave match', openMenu);
          } else nextRound();
        },
        'Main menu', openMenu);
      return;
    }
    var mw = v.matchWinner;
    var youWon = mode === 'duo' ? null : isYou(mw);
    if (mode === 'cpu' && !counted) {
      counted = true;
      var st = store('stats') || { wins: 0, games: 0 };
      st.games++; if (mw === 0) st.wins++;
      store('stats', st); updateRecord();
    }
    if (youWon) sWin(); else if (youWon === false) sLose();
    showPanel(len === 1 ? 'Match over' : 'Round over',
      mode === 'duo' ? n[mw] + ' wins!' : youWon ? 'You win!' : n[mw] + ' wins',
      (len === 1
        ? n.map(function (nm, p) { return nm + ' ' + v.scores[p]; }).join(' · ') + ' points.'
        : '+' + v.gain + ' points for the cards left in hand.') +
        (mode === 'online' ? '\nPlay again if your rival agrees too — who starts swaps.' : ''),
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch();
        else startLocal(mode, true);
      },
      'Main menu', openMenu);
  }

  /* ---------- pass the device (duo) ---------- */
  var passPlayer = 0;
  function passTo(p, text) {
    passPlayer = p; passOpen = true;
    $('pass-name').textContent = names()[p];
    $('pass-text').textContent = text;
    passEl.classList.remove('hidden');
    render();
    $('pass-ready').focus();
  }
  $('pass-ready').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    passOpen = false; viewer = passPlayer;
    passEl.classList.add('hidden');
    render();
  });
  $('pass-menu').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick(); openMenu();
  });

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, counts: S.hands.map(function (h) { return h.length; }),
      guestHand: S.hands[1], deckN: S.deck.length,
      top: S.pile[S.pile.length - 1], suit: S.suit, turn: S.turn,
      scores: S.scores, roundNo: S.roundNo, drew: S.drew, over: S.over,
      matchOver: S.matchOver, winner: S.winner, matchWinner: S.matchWinner,
      gain: S.gain, last: S.last && S.last.kind === 'draw'
        ? { kind: 'draw', p: S.last.p } : S.last
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  function hostReceive(m) {
    if (!room || !room.isHost || !S) return;
    if (m.k === 'play') applyPlay(1, m.card, m.suit);       // validates turn/card/suit
    else if (m.k === 'draw') applyDraw(1);
    else if (m.k === 'pass') applyPass(1);
    else if (m.k === 'next') { hidePanel(); nextRound(); }
    else if (m.k === 'again') { againPeer = true; checkRematch(); }
  }
  /* Firebase RTDB deletes null and empty arrays/objects and stores arrays
     as numeric-keyed objects: an empty guest hand (guest just won) or a
     null last simply vanish in relay. Normalise everything on receipt. */
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) { out[+k] = v[k]; });
      for (var i = 0; i < out.length; i++) if (!(i in out)) out[i] = null;
      return out;
    }
    return [];
  }
  function asNums(v) {
    var a = asArray(v), out = [0, 0];
    for (var i = 0; i < 2; i++) out[i] = typeof a[i] === 'number' ? a[i] : 0;
    return out;
  }
  function asCard(c) {
    return c && typeof c.r === 'number' && typeof c.s === 'number' ? c : null;
  }
  function normalizeSnapshot(snap) {
    snap.guestHand = asArray(snap.guestHand).filter(function (c) { return asCard(c); });
    snap.counts = asNums(snap.counts);
    snap.scores = asNums(snap.scores);
    snap.top = asCard(snap.top) || { r: 1, s: 0 };
    snap.suit = typeof snap.suit === 'number' ? snap.suit : snap.top.s;
    snap.turn = typeof snap.turn === 'number' ? snap.turn : 0;
    snap.deckN = typeof snap.deckN === 'number' ? snap.deckN : 0;
    snap.roundNo = typeof snap.roundNo === 'number' ? snap.roundNo : 0;
    snap.drew = !!snap.drew; snap.over = !!snap.over; snap.matchOver = !!snap.matchOver;
    snap.winner = typeof snap.winner === 'number' ? snap.winner : -1;
    snap.matchWinner = typeof snap.matchWinner === 'number' ? snap.matchWinner : -1;
    snap.gain = typeof snap.gain === 'number' ? snap.gain : 0;
    if (snap.last && typeof snap.last === 'object') {
      snap.last = {
        kind: snap.last.kind, p: typeof snap.last.p === 'number' ? snap.last.p : 0,
        card: asCard(snap.last.card),
        suit: typeof snap.last.suit === 'number' ? snap.last.suit : snap.suit,
        left: typeof snap.last.left === 'number' ? snap.last.left : 0
      };
      if (snap.last.kind === 'play' && !snap.last.card) snap.last = null;
    } else snap.last = null;
    return snap;
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }  // host is authoritative
    snap = normalizeSnapshot(snap);
    var wasOver = G && G.over, wasMatch = G && G.matchOver;
    appliedSeq = snap.seq; G = snap; localLock = false;
    if (snap.last && snap.last.kind === 'play') sCard(snap.last.card.r === 8);
    else if (snap.last && snap.last.kind === 'draw') sDraw();
    if (!snap.over && panelOpen) hidePanel();   // next round / rematch started
    if (!snap.over) { againMe = false; againPeer = false; }
    render();
    if (snap.over && (!wasOver || (snap.matchOver && !wasMatch))) {
      after(reduced ? 0.4 : 1.05, roundOverPanel);
    }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Match over', 'Rematch?', 'Waiting for your rival to accept the rematch…',
      'Waiting…', function () {}, 'Leave match', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = [];
    sessionFirst = 1 - sessionFirst;
    viewer = 0;
    resetMatch(sessionFirst);
    broadcast(); render();
    resultEl.textContent = 'New game — ' + names()[S.turn] +
      verb(S.turn, ' starts', ' start') + '. Follow ' + SUITS[S.suit] + '.';
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1; viewer = mySlot;
    playing = true; paused = false; counted = false; passOpen = false;
    localLock = false; pendingEight = null;
    againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    sessionFirst = 0;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden'); passEl.classList.add('hidden'); suitEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); hudModeEl.classList.remove('hidden'); scoreEl.classList.remove('hidden');
    $('app').classList.add('in-game');
    hidePanel();
    if (r.isHost) {
      resetMatch(0);                    // host starts the first game
      broadcast(); render();
      resultEl.textContent = 'You start. Follow ' + SUITS[S.suit] + ' or a ' +
        RANKS[S.pile[S.pile.length - 1].r] + '.';
    } else {
      resultEl.textContent = 'Your rival starts.';
    }
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = { k: m.type, card: d.card, suit: d.suit };
      hostReceive(d);
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', 'Game over', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  function startLocal(m, swapFirst) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = [];
    passOpen = false; pendingEight = null;
    sessionFirst = swapFirst ? 1 - sessionFirst : 0;
    if (m === 'cpu') sessionFirst = swapFirst ? sessionFirst % playersN() : 0;
    viewer = m === 'duo' ? sessionFirst : 0;
    store('played', (store('played') || 0) + 1);
    startEl.classList.add('hidden'); passEl.classList.add('hidden'); suitEl.classList.add('hidden');
    stageEl.classList.remove('hidden'); hudModeEl.classList.remove('hidden'); scoreEl.classList.remove('hidden');
    $('app').classList.add('in-game'); pingEl.classList.add('hidden');
    hidePanel();
    resetMatch(sessionFirst);
    render();
    resultEl.textContent = names()[S.turn] + verb(S.turn, ' starts', ' start') +
      '. Follow ' + SUITS[S.suit] + ' or a ' + RANKS[S.pile[S.pile.length - 1].r] + '.';
    if (m === 'duo') passTo(S.turn, resultEl.textContent);
    else maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; passOpen = false; pendingEight = null; timers = [];
    hidePanel(); passEl.classList.add('hidden'); suitEl.classList.add('hidden');
    stageEl.classList.add('hidden'); hudModeEl.classList.add('hidden'); scoreEl.classList.add('hidden');
    pingEl.classList.add('hidden'); $('app').classList.remove('in-game');
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function pauseGame() {
    if (!playing || panelOpen || passOpen || pendingEight) return;
    var v = view(); if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Crazy Eights', 'Online games keep going — your rival can still play.',
        'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', 'Crazy Eights', (len === 1 ? 'Scores: ' : 'Cards in hand: ') + hudScore.textContent + ' · Follow ' + SUITS[v.suit] + '.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }
  function updateRecord() {
    var st = store('stats') || { wins: 0, games: 0 };
    recordEl.textContent = st.games
      ? 'vs Computer: won ' + st.wins + ' of ' + st.games + (st.games === 1 ? ' game' : ' games')
      : '';
  }

  function segGroup(selector, attr, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset[attr];
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset[attr];
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.opp', 'opp', opp, function (v) { opp = v; store('opp', v); });
  segGroup('.seg-btn.lvl', 'level', level, function (v) { level = v; store('level', v); });
  segGroup('.seg-btn.len', 'len', len, function (v) { len = v; store('len', v); });
  $('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  $('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  $('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Crazy Eights', onReady: startOnline, onCancel: openMenu });
  });
  $('btn-pause').addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = $('btn-sound');
  function syncSound() {
    soundBtn.setAttribute('aria-pressed', String(!muted));
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  soundBtn.addEventListener('click', function (e) {
    e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound();
    if (!muted) sClick();
  });
  syncSound(); updateRecord();
  window.addEventListener('resize', function () { if (playing) render(); });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen && !passOpen && !pendingEight) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* fullscreen: red button in-game, also in the menu. Safari iPhone has no
     element fullscreen: button hidden; a refused request hides it too. */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var elm = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (elm.requestFullscreen || elm.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var elm = document.documentElement;
        pr = elm.requestFullscreen ? elm.requestFullscreen() : elm.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  /* mini ping bottom-left, online only: direct-link round trip when the
     direct connection is up; hidden on the relay path (no honest number). */
  var pingTimer = 0;
  function pollPing(dt) {
    if (mode !== 'online' || !room || !playing) { pingEl.classList.add('hidden'); return; }
    pingTimer -= dt;
    if (pingTimer > 0) return;
    pingTimer = 2;
    if (!room.netStats) return;
    room.netStats().then(function (st) {
      if (mode !== 'online' || !playing || !st || st.rtt == null) {
        pingEl.classList.add('hidden'); return;
      }
      pingMs.textContent = st.rtt + ' ms';
      pingEl.className = st.rtt <= 100 ? '' : st.rtt <= 200 ? 'warn' : 'bad';
    }).catch(function () { pingEl.classList.add('hidden'); });
  }

  /* ---------- main loop: timers + online heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
    }
    pollPing(dt);
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting…', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetMatch(0);
  playing = false;
  requestAnimationFrame(frame);
})();
