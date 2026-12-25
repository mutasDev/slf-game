// Run: node server.check.mjs — plays a short 3-player game against the real server and asserts the rules.
import assert from 'node:assert/strict';
process.env.ROUND_SECONDS = '2';
const { server } = await import('./server.mjs');

await new Promise(r => server.listen(0, r));
const base = `http://localhost:${server.address().port}/api/lobby`;
const post = (code, action, body) => fetch(`${base}/${code}/${action}`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.status);

// Opens an SSE stream; returns { hello, last(), next(pred) } over parsed events.
async function joinAs(code, name) {
  const res = await fetch(`${base}/${code}/events?name=${name}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const states = [];
  let hello, buf = '', waiters = [];
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += value;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = JSON.parse(block.match(/^data: (.*)$/m)[1]);
        if (block.startsWith('event: hello')) hello = data; else states.push(data);
        waiters = waiters.filter(w => !w());
      }
    }
  })();
  const next = pred => new Promise(r => { const w = () => { const s = states.findLast(pred); return s && (r(s), true); }; w() || waiters.push(w); });
  await next(() => true);
  return { get hello() { return hello; }, next, reader };
}

const { code } = await (await fetch(base, { method: 'POST' })).json();
assert.match(code, /^[a-z]+-[a-z]+-[a-z]+$/);
const codes = new Set(await Promise.all(Array.from({ length: 50 }, () => fetch(base, { method: 'POST' }).then(r => r.json()).then(j => j.code))));
assert.equal(codes.size, 50, 'lobby codes are unique');

const [a, b, c] = [await joinAs(code, 'Anna'), await joinAs(code, 'Ben'), await joinAs(code, 'Cem')];
assert.equal(await post(code, 'start', { token: 'nope' }), 403, 'unknown token is refused');
assert.equal(await post(code, 'start', { token: a.hello.token }), 200);
let s = await a.next(s => s.phase === 'countdown');
assert.deepEqual(s.cols, [], 'letters and categories are hidden during the countdown');
s = await a.next(s => s.phase === 'playing');
assert.equal(s.timeLeft, 2);
const L = s.cols[0].letter;

assert.equal(await post(code, 'submit', { token: a.hello.token, col: 0, word: (L === 'A' ? 'B' : 'A') + 'xx' }), 409, 'word must start with the letter');
{
  // Rejected by majority: 1 up, 1 down of 2 voters is a tie -> rejected, no point.
  assert.equal(await post(code, 'submit', { token: a.hello.token, col: 0, word: L + 'aaa' }), 200);
  assert.equal(await post(code, 'submit', { token: b.hello.token, col: 1, word: s.cols[1].letter + 'b' }), 409, 'game is paused during a vote');
  assert.equal(await post(code, 'vote', { token: a.hello.token, ok: true }), 409, 'submitter cannot vote');
  await post(code, 'vote', { token: b.hello.token, ok: true });
  await post(code, 'vote', { token: c.hello.token, ok: false });
  s = await b.next(s => s.answers.length === 1);
  assert.equal(s.phase, 'playing'); assert.equal(s.answers[0].ok, false); assert.equal(s.players[0].score, 0);

  // Accepted: 2 of 2 thumbs up -> point, letter replaced, countdown 3..0, then playing.
  await post(code, 'submit', { token: a.hello.token, col: 0, word: L + 'bbb' });
  await post(code, 'vote', { token: b.hello.token, ok: true });
  await post(code, 'vote', { token: c.hello.token, ok: true });
  const oldCats = s.cols.map(col => col.cat);
  s = await c.next(s => s.phase === 'countdown' && s.answers.length === 2);
  assert.equal(s.countdown, 3); assert.equal(s.players.find(p => p.name === 'Anna').score, 1);
  assert.deepEqual(s.cols, [], 'next round is hidden during the countdown');
  s = await c.next(s => s.answers.length === 2 && s.phase === 'playing');
  assert.ok(!s.cols.some(col => col.letter === L), 'used letter is gone');
  assert.ok(s.cols.every(col => !oldCats.includes(col.cat)), 'all 3 categories are new');

  // Nobody answers: after ROUND_SECONDS the round times out. Letters stay, categories change, no points.
  const before = s;
  await c.next(s => s.timedOut && s.phase === 'countdown');
  s = await c.next(s => s.phase === 'playing' && s.round > before.round);
  assert.deepEqual(s.cols.map(c => c.letter), before.cols.map(c => c.letter));
  assert.ok(s.cols.every(col => !before.cols.some(b => b.cat === col.cat)));
  assert.equal(s.players.reduce((n, p) => n + p.score, 0), 1);

  // Anna drops and rejoins with the same name (other case): same seat, points kept, old token dead.
  const oldToken = a.hello.token;
  await a.reader.cancel();
  s = await b.next(s => s.players.find(p => p.name === 'Anna')?.online === false);
  const a2 = await joinAs(code, 'anna');
  s = await a2.next(s => s.players.find(p => p.name === 'Anna')?.online);
  assert.equal(a2.hello.id, a.hello.id); assert.equal(s.players.length, 3);
  assert.equal(s.players.find(p => p.name === 'Anna').score, 1);
  assert.equal(await post(code, 'vote', { token: oldToken, ok: true }), 403, 'old token no longer works');
}
console.log('ok', code);
process.exit(0);
