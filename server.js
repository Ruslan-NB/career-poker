// Кар'єрний покер: node server.js  →  http://localhost:3000
const http = require('http'), fs = require('fs'), crypto = require('crypto');
const rooms = new Map();
const rand = n => crypto.randomInt(n);
const power = c => c || 14; // 0 = джокер
const byPower = (a, b) => power(a) - power(b);

function rankName(i, n) {
  if (i === 0) return 'Бос';
  if (i === n - 1) return 'Посудомийник';
  return ['Директор', 'Менеджер', 'Старший спеціаліст', 'Спеціаліст', 'Молодший спеціаліст', 'Стажер'][i - 1];
}
// Сила сету: null, якщо карти різного номіналу; 14, якщо тільки джокери
function setRank(cards) {
  const nums = cards.filter(c => c);
  if (!cards.length || nums.some(c => c !== nums[0])) return null;
  return nums[0] || 14;
}
function canPlay(table, cards) {
  const r = setRank(cards);
  if (r === null) return false;
  return !table || (cards.length === table.cards.length && (r > table.rank || (r === 14 && table.rank === 14)));
}
const active = R => R.players.filter(p => p.hand.length);
function nextSeat(R, i) {
  for (let k = 1; k <= R.players.length; k++) {
    const j = (i + k) % R.players.length;
    if (R.players[j].hand.length) return j;
  }
}

function startRound(R) {
  const n = R.players.length, jokers = n <= 5 ? 2 : n <= 7 ? 3 : 4;
  const deck = Array(jokers).fill(0);
  for (let s = 0; s < n; s++) for (let v = 1; v <= 13; v++) deck.push(v);
  for (let i = deck.length - 1; i > 0; i--) { const j = rand(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  R.players.forEach(p => { p.hand = deck.splice(0, 13).sort(byPower); p.note = ''; });
  Object.assign(R, { round: R.round + 1, table: null, passes: 0, order: [], phase: 'play' });
  if (R.round === 1) { R.turn = rand(n); R.log = [`Роздача 1. Починає ${R.players[R.turn].name}.`]; return; }
  // Обмін: гравці вже сидять за рангом (0 = Бос)
  const pairs = Math.floor(n / 2);
  for (let i = 0; i < pairs; i++) {
    const hi = R.players[i], lo = R.players[n - 1 - i], k = pairs - i;
    const take = lo.hand.splice(-k), give = hi.hand.splice(0, k);
    hi.hand.push(...take); lo.hand.push(...give);
    hi.hand.sort(byPower); lo.hand.sort(byPower);
    hi.note = { got: take, gave: give, other: lo.name };
    lo.note = { got: give, gave: take, other: hi.name };
  }
  R.turn = 0; R.phase = 'exchange'; R.log = [`Роздача ${R.round}. Починає Бос.`];
}

function finishRound(R) {
  R.order.push(...active(R).map(p => p.id));
  const n = R.players.length;
  R.players = R.order.map(id => R.players.find(p => p.id === id));
  R.players.forEach((p, i) => { p.rank = i; p.score += n - 1 - i; p.hand = []; });
  const boss = R.players[0];
  R.streak = boss.id === R.boss ? R.streak + 1 : 1; R.boss = boss.id;
  const { mode, value } = R.cfg;
  const done = mode === 'rounds' ? R.round >= value : mode === 'time' ? Date.now() >= R.deadline : R.streak >= value;
  R.phase = done ? 'over' : 'result';
}

function move(R, cards) { // cards = [] означає пас
  const i = R.turn, p = R.players[i];
  if (!cards.length) {
    if (!R.table) return false;
    R.passes++; R.log.push(`${p.name}: пас`);
  } else {
    const hand = [...p.hand];
    for (const c of cards) { const k = hand.indexOf(c); if (k < 0) return false; hand.splice(k, 1); }
    if (!canPlay(R.table, cards)) return false;
    p.hand = hand; R.passes = 0;
    R.table = { cards: [...cards].sort(byPower), rank: setRank(cards), by: i, name: p.name };
    R.log.push(`${p.name}: ${cards.map(c => c || '★').join(' ')}`);
    if (!hand.length) { R.order.push(p.id); R.log.push(`${p.name} без карт, місце ${R.order.length}`); }
    if (active(R).length <= 1) { finishRound(R); return true; }
  }
  const t = R.table, need = active(R).length - (R.players[t.by].hand.length ? 1 : 0);
  if (R.passes >= need) { // коло завершено
    let lead = t.by;
    const has = j => R.players[j] && R.players[j].hand.length;
    if (!has(lead)) lead = has(lead - 1) ? lead - 1 : has(lead + 1) ? lead + 1 : R.players.findIndex(x => x.hand.length);
    R.table = null; R.passes = 0; R.turn = lead;
    R.log.push(`Коло закрите. Ходить ${R.players[lead].name}.`);
  } else R.turn = nextSeat(R, i);
  return true;
}

function botCards(R) {
  const hand = R.players[R.turn].hand, t = R.table;
  const jokers = hand.filter(c => !c), groups = {};
  hand.filter(c => c).forEach(c => (groups[c] ||= []).push(c));
  if (canPlay(t, hand)) return [...hand]; // можна вийти одним ходом
  const list = Object.values(groups).sort((a, b) => a[0] - b[0]);
  if (!t) return list[0] || [jokers[0]];
  const len = t.cards.length;
  // спершу точний за розміром набір, щоб не розбивати більші
  let pick = list.filter(g => g.length >= len && g[0] > t.rank).sort((a, b) => (a.length > len) - (b.length > len) || a[0] - b[0])[0]?.slice(0, len);
  if (!pick && hand.length <= 6) {
    const g = list.find(g => g[0] > t.rank && g.length + jokers.length >= len);
    if (g) pick = [...g, ...jokers].slice(0, len);
    else if (jokers.length >= len) pick = jokers.slice(0, len);
  }
  if (!pick || !canPlay(t, pick)) return [];
  if (setRank(pick) >= 12 && hand.length > 8 && rand(100) < 65) return []; // береже сильні
  return pick;
}

function view(R, me) {
  const n = R.players.length;
  return {
    code: R.code, phase: R.phase, round: R.round, cfg: R.cfg, streak: R.streak, deadline: R.deadline,
    host: R.host === me.id, turn: R.turn, table: R.table, log: R.log?.slice(-8) || [],
    you: R.players.findIndex(p => p.id === me.id), hand: me.hand, note: me.note,
    players: R.players.map(p => ({ name: p.name, bot: p.bot, online: p.bot || !!p.res, count: p.hand.length, score: p.score,
      role: p.rank === null ? '' : rankName(p.rank, n), place: R.order.indexOf(p.id) + 1 }))
  };
}
function sync(R) {
  R.players.forEach(p => p.res?.write(`data: ${JSON.stringify(view(R, p))}\n\n`));
  clearTimeout(R.timer);
  const humans = R.players.some(p => p.res);
  if (!humans) return;
  if (R.phase === 'exchange') R.timer = setTimeout(() => { R.phase = 'play'; sync(R); }, 7000);
  if (R.phase === 'play') {
    const p = R.players[R.turn];
    // за відключеного гравця через 15 с ходить бот
    if (p.bot || !p.res) R.timer = setTimeout(() => { move(R, botCards(R)); sync(R); }, p.bot ? 1100 : 15000);
  }
}

const player = (name, bot) => ({ id: crypto.randomUUID(), name, bot, hand: [], rank: null, score: 0 });
function api(body) {
  const name = String(body.name || 'Гравець').slice(0, 16);
  if (body.type === 'create' || body.type === 'join') {
    let R;
    if (body.type === 'create') {
      const code = crypto.randomBytes(3).toString('hex').toUpperCase();
      R = { code, players: [], phase: 'lobby', round: 0, order: [], streak: 0 };
      rooms.set(code, R);
    } else R = rooms.get(String(body.code).toUpperCase());
    if (!R) return { error: 'Кімнату не знайдено. Перевірте код.' };
    if (R.phase !== 'lobby' || R.players.length >= 8) return { error: 'Гра вже йде або кімната повна.' };
    const p = player(name, false);
    R.players.push(p); R.host ||= p.id; sync(R);
    return { code: R.code, token: p.id };
  }
  const R = rooms.get(body.code), p = R?.players.find(p => p.id === body.token);
  if (!p) return { error: 'Сесію не знайдено.' };
  const host = R.host === p.id;
  if (body.type === 'start' && host && R.phase === 'lobby') {
    const total = Math.max(R.players.length, Math.min(8, Math.max(4, Number(body.total) || 4)));
    for (let b = 1; R.players.length < total; b++) R.players.push(player('Бот ' + b, true));
    const mode = ['rounds', 'time', 'streak'].includes(body.mode) ? body.mode : 'rounds';
    R.cfg = { mode, value: Math.max(1, Math.min(120, Number(body.value) || 5)) };
    R.deadline = Date.now() + R.cfg.value * 60000;
    startRound(R);
  } else if (body.type === 'next' && host && R.phase === 'result') startRound(R);
  else if (body.type === 'move' && R.phase === 'play' && R.players[R.turn] === p && Array.isArray(body.cards)) {
    if (!move(R, body.cards)) return { error: 'Такий хід неможливий.' };
  } else return { error: 'Зараз це недоступно.' };
  sync(R);
  return {};
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/events') {
    const R = rooms.get(url.searchParams.get('code')), p = R?.players.find(p => p.id === url.searchParams.get('token'));
    if (!p) return res.writeHead(204).end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    p.res = res; clearTimeout(R.expire); sync(R);
    const ping = setInterval(() => res.write(':\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      if (p.res !== res) return;
      p.res = null; sync(R);
      if (!R.players.some(x => x.res)) R.expire = setTimeout(() => rooms.delete(R.code), 30 * 60000);
    });
  } else if (req.method === 'POST' && url.pathname === '/api') {
    let data = '';
    req.on('data', d => { data += d; if (data.length > 2000) req.destroy(); });
    req.on('end', () => {
      let out;
      try { out = api(JSON.parse(data)); } catch { out = { error: 'Помилка запиту.' }; }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
    });
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(__dirname + '/index.html').pipe(res);
  }
}).listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
