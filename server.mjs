// Multiplayer backend: plain node:http, Server-Sent Events for realtime pushes, POST for actions. No dependencies.
// ponytail: lobbies live in memory in one process; a restart ends all games. Upgrade path: Redis + pub/sub.
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { randomUUID, randomInt } from 'node:crypto';
import path from 'node:path';

const DIR = import.meta.dirname;
const STATIC = path.join(DIR, 'dist/stadt-land-fluss/browser');
const CATS = readFileSync(path.join(DIR, 'public/kategorien.txt'), 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
const WORDS = `horse duck country apple river tiger lemon cloud stone piano rocket candle forest island garden mirror pepper
castle dragon falcon guitar hammer jacket kettle ladder magnet needle orange parrot rabbit saddle tomato violin walnut
yellow zebra anchor bridge cactus donkey engine feather goose honey igloo jungle koala lizard meadow noodle otter panda
quartz robin salmon turtle umbrella valley wagon yogurt basket cherry dolphin eagle fox glacier harbor iron jelly`.split(/\s+/);
const MAX_PLAYERS = 20;
const ROUND_SECONDS = Number(process.env.ROUND_SECONDS ?? 30);
const lobbies = new Map();

const shuffle = a => {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

function newCode() {
  let code;
  do code = shuffle(WORDS).slice(0, 3).join('-');
  while (lobbies.has(code));
  return code;
}

function createLobby() {
  const l = { code: newCode(), players: new Map(), phase: 'lobby', pool: [], cols: [], pending: null, countdown: 0, timeLeft: 0, timedOut: false, answers: [], round: 0, timer: null };
  lobbies.set(l.code, l);
  // A lobby nobody joins within a minute is dropped, so unused codes don't pile up.
  setTimeout(() => l.players.size || lobbies.delete(l.code), 60_000).unref();
  return l;
}

function view(l) {
  const p = l.pending;
  return {
    code: l.code, phase: l.phase, round: l.round, countdown: l.countdown, timeLeft: l.timeLeft, roundSeconds: ROUND_SECONDS, timedOut: l.timedOut,
    lettersLeft: l.pool.length, answers: l.answers,
    // The next round's letters and categories stay secret until its countdown is over.
    cols: l.phase === 'countdown' ? [] : l.cols.map(c => ({ letter: c.letter, cat: c.cat })),
    players: [...l.players.values()].map(({ id, name, score, res }) => ({ id, name, score, online: !!res })),
    pending: p && { playerId: p.playerId, name: p.name, letter: p.letter, cat: p.cat, word: p.word, votes: p.votes },
  };
}

function broadcast(l) {
  const msg = `data: ${JSON.stringify(view(l))}\n\n`;
  for (const p of l.players.values()) p.res?.write(msg);
}

function start(l) {
  l.pool = shuffle([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']);
  l.cols = shuffle(CATS).slice(0, 3).map(cat => ({ cat, letter: l.pool.pop() }));
  for (const p of l.players.values()) p.score = 0;
  Object.assign(l, { pending: null, answers: [], timedOut: false });
  countdown(l);
}

// One ticker per lobby drives both clocks: the 3-2-1 countdown and the round timer.
// The round timer pauses while a word is voted on. ponytail: 1 s resolution is plenty for a party game.
function tick(l) {
  if (l.phase === 'countdown' && --l.countdown <= 0) Object.assign(l, { phase: 'playing', timeLeft: ROUND_SECONDS, round: l.round + 1 });
  else if (l.phase === 'playing' && --l.timeLeft <= 0) {
    // Time's up without a correct word: nobody scores, the letters stay, the categories change.
    newCategories(l);
    l.timedOut = true;
    countdown(l);
  } else if (l.phase !== 'countdown' && l.phase !== 'playing') return;
  broadcast(l);
}

function countdown(l) {
  clearInterval(l.timer);
  Object.assign(l, { phase: 'countdown', countdown: 3 });
  l.timer = setInterval(() => tick(l), 1000);
}

// Every column still in play gets a new random category, none of them a repeat of the last round.
function newCategories(l) {
  const fresh = shuffle(CATS.filter(cat => !l.cols.some(c => c.cat === cat)));
  l.cols.filter(c => c.letter).forEach((c, i) => (c.cat = fresh[i]));
}

function submit(l, player, col, word) {
  const c = l.cols[col];
  word = String(word ?? '').trim();
  if (l.phase !== 'playing' || !c?.letter || word.length < 2 || word.length > 60 || word[0].toUpperCase() !== c.letter) return false;
  l.pending = { playerId: player.id, name: player.name, col, word, letter: c.letter, cat: c.cat, votes: {} };
  l.phase = 'voting';
  resolve(l);
  return true;
}

function vote(l, player, ok) {
  if (l.phase !== 'voting' || player.id === l.pending.playerId) return false;
  l.pending.votes[player.id] = !!ok;
  resolve(l);
  return true;
}

// Everyone online except the submitter votes. Strict majority of thumbs up wins; a tie rejects. Alone in the lobby, the word counts.
function resolve(l) {
  if (l.phase !== 'voting') return;
  const p = l.pending;
  const submitter = l.players.get(p.playerId);
  const voters = [...l.players.values()].filter(v => v.res && v.id !== p.playerId).map(v => v.id);
  const yes = voters.filter(id => p.votes[id] === true).length;
  const no = voters.filter(id => p.votes[id] === false).length;
  const n = voters.length;
  if (submitter && (n === 0 || yes * 2 > n)) accept(l, submitter);
  else if (!submitter || no * 2 >= n) reject(l);
}

function reject(l) {
  l.answers.push({ ...answer(l.pending), ok: false });
  Object.assign(l, { pending: null, phase: 'playing' });
}

function accept(l, player) {
  const p = l.pending;
  player.score++;
  l.answers.push({ ...answer(p), ok: true });
  l.cols[p.col].letter = l.pool.pop() ?? null;
  newCategories(l);
  l.pending = null;
  l.timedOut = false;
  if (!l.cols.some(c => c.letter)) { clearInterval(l.timer); l.phase = 'over'; return; }
  countdown(l);
}

const answer = p => ({ name: p.name, letter: p.letter, cat: p.cat, word: p.word });

// The name is the player's seat in a lobby (case-insensitive): joining with a taken name resumes that seat
// and its points, and takes it over from an older connection (a reload or EventSource's auto-reconnect).
// ponytail: no password, so anyone who knows the code and a name can take that seat. Fine among friends.
function join(l, name, res) {
  let player = [...l.players.values()].find(p => p.name.toLowerCase() === name.toLowerCase());
  if (!player) {
    if (l.players.size >= MAX_PLAYERS) return send(res, 403, { error: 'Lobby ist voll' });
    player = { id: randomUUID(), name, score: 0, res: null };
    l.players.set(player.id, player);
  }
  const old = player.res;
  Object.assign(player, { res, token: randomUUID() });
  old?.end();
  clearTimeout(l.idle);
  // x-accel-buffering: nginx (and Nginx Proxy Manager) would otherwise hold back the stream.
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  // Heartbeat comment so proxies don't cut an idle stream (nginx drops it after 60 s of silence by default).
  const beat = setInterval(() => res.write(': ping\n\n'), 25_000);
  res.write(`event: hello\ndata: ${JSON.stringify({ id: player.id, token: player.token })}\n\n`);
  res.on('close', () => {
    clearInterval(beat);
    if (player.res !== res) return; // already taken over by a newer connection
    player.res = null;
    // Offline players keep their seat; a lobby with nobody online is dropped after 10 minutes.
    if (![...l.players.values()].some(p => p.res))
      l.idle = setTimeout(() => { clearInterval(l.timer); lobbies.delete(l.code); }, 600_000).unref();
    resolve(l);
    broadcast(l);
  });
  broadcast(l);
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 2000) throw new Error('too large'); }
  return JSON.parse(body || '{}');
}

const send = (res, status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const [, api, lobby, code, action] = url.pathname.split('/');

  if (api === 'api' && lobby === 'lobby') {
    if (req.method === 'POST' && !code) return send(res, 200, { code: createLobby().code });
    const l = lobbies.get(code);
    if (!l) return send(res, 404, { error: 'Lobby nicht gefunden' });
    if (req.method === 'GET' && action === 'events') {
      const name = (url.searchParams.get('name') ?? '').trim().slice(0, 20);
      if (!name) return send(res, 400, { error: 'Name fehlt' });
      return join(l, name, res);
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Methode nicht erlaubt' });
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'Ungültige Anfrage' }); }
    const player = [...l.players.values()].find(p => p.res && p.token === body.token);
    if (!player) return send(res, 403, { error: 'Unbekannter Spieler' });
    const ok =
      action === 'start' ? (['lobby', 'over'].includes(l.phase) && (start(l), true)) :
      action === 'submit' ? submit(l, player, Number(body.col), body.word) :
      action === 'vote' ? vote(l, player, body.ok) : false;
    if (ok) broadcast(l);
    return send(res, ok ? 200 : 409, { ok });
  }

  // Static files from the Angular build, falling back to index.html.
  let file = path.join(STATIC, path.normalize(url.pathname));
  if (!file.startsWith(STATIC) || !existsSync(file) || statSync(file).isDirectory()) file = path.join(STATIC, 'index.html');
  if (!existsSync(file)) return send(res, 500, { error: 'Erst "npx ng build" ausführen' });
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, () => console.log(`Stadt, Land, Fluss läuft auf http://localhost:${port}`));
}
