import { Component, signal, computed, viewChildren, ElementRef } from '@angular/core';

interface Player { id: string; name: string; score: number; online: boolean }
interface Row { letter: string; cat: string }
interface Answer { name: string; letter: string; cat: string; word: string; ok: boolean }
interface State {
  code: string;
  phase: 'lobby' | 'playing' | 'voting' | 'countdown' | 'over' | 'roundover';
  mode: 'columns' | 'list' | 'practice';
  round: number;
  listRound: number;
  rows: Row[];
  skips: string[];
  result: { name: string; rows: (Row & { word: string })[] } | null;
  countdown: number;
  timeLeft: number;
  roundSeconds: number;
  timedOut: boolean;
  lettersLeft: number;
  cols: { letter: string | null; cat: string }[];
  players: Player[];
  pending: { playerId: string; name: string; letter: string; cat: string; word: string; rows?: (Row & { word: string })[]; votes: Record<string, boolean> } | null;
  answers: Answer[];
}

// Hotkeys and autofocus only where there is a real keyboard and mouse, not on phones and tablets.
const DESKTOP = matchMedia('(hover: hover) and (pointer: fine)').matches;

@Component({
  selector: 'app-root',
  host: { '(document:keydown)': 'hotkey($event)' },
  template: `
    @if (!s()) {
      <main class="join card pop">
        <h1 class="logo"><img src="logo.svg" alt="SLF Game" width="300" height="110" /></h1>
        <p class="tagline">Das Wortspiel. Live mit Freunden.</p>
        <label class="field">Dein Name
          <input #name maxlength="20" autocomplete="nickname" [value]="myName" (input)="myName = name.value"
                 [autofocus]="invited && !myName" (keydown.enter)="invited ? connect(joinCode) : create()" />
        </label>
        @if (invited) {
          <p class="invite">Du bist eingeladen in <b class="mark">{{ joinCode }}</b></p>
          <button class="btn big" (click)="connect(joinCode)" [disabled]="!myName.trim()">{{ myName.trim() ? 'Beitreten als ' + myName.trim() : 'Beitreten' }}</button>
          <button class="link" (click)="invited = false">Lieber eine neue Lobby starten</button>
        } @else {
          <button class="btn big" (click)="create()" [disabled]="!myName.trim()">Neue Lobby</button>
          <div class="or"><span>oder beitreten</span></div>
          <div class="row">
            <input #code class="code-input" placeholder="horse-duck-country" aria-label="Lobby-Code" autocapitalize="off" autocorrect="off" spellcheck="false"
                   [value]="joinCode" (input)="joinCode = code.value" (keydown.enter)="connect(joinCode)" />
            <button class="btn alt" (click)="connect(joinCode)" [disabled]="!myName.trim() || !joinCode.trim()">Beitreten</button>
          </div>
        }
        @if (error()) { <p class="error">{{ error() }}</p> }
      </main>
    } @else {
      @let st = s()!;
      <header class="top">
        <h1 class="logo small"><img src="logo.svg" alt="SLF Game" width="300" height="110" /></h1>
        <div class="code-box">
          <div class="code-pill" title="Lobby-Code">#&nbsp;<b>{{ st.code }}</b></div>
          <button class="btn invite-btn" (click)="invite(st.code)" aria-live="polite">{{ copied() ? 'Link kopiert!' : 'Einladen' }}</button>
        </div>
      </header>

      <ul class="players" aria-label="Punkte">
        @for (p of st.players; track p.id) {
          <li class="player" [class.me]="p.id === me?.id" [class.offline]="!p.online" [title]="p.online ? '' : 'offline'">
            <span class="avatar">{{ p.name[0].toUpperCase() }}</span>{{ p.name }}<b>{{ p.score }}</b>
          </li>
        }
      </ul>

      @if (st.phase === 'lobby' || st.phase === 'over' || st.phase === 'roundover') {
        <section class="card panel pop">
          @if (st.phase === 'over') {
            <div class="trophy">🏆</div>
            <h2>{{ leader() || 'Niemand' }} gewinnt!</h2>
            <p>Alle Buchstaben sind gespielt.</p>
          } @else if (st.phase === 'roundover') {
            @if (st.result; as res) {
              <div class="trophy">🎉</div>
              <h2>{{ res.name }} hat die Liste geschafft!</h2>
              <p>+1 Punkt in Runde {{ st.listRound }}. @if (leader()) { Es führt {{ leader() }}. }</p>
            } @else {
              <h2>Runde {{ st.listRound }} beendet</h2>
              <p>Niemand bekommt einen Punkt. @if (leader()) { Es führt {{ leader() }}. }</p>
            }
            <button class="btn big" (click)="post('next')">Nächste Runde</button>
            @if (st.result; as res) {
              <details class="result">
                <summary>Liste von {{ res.name }} ansehen</summary>
                <ol class="vlist">
                  @for (r of res.rows; track $index) { <li><span class="letter mini">{{ r.letter }}</span><span class="what"><small>{{ r.cat }}</small><b>{{ r.word }}</b></span></li> }
                </ol>
              </details>
            }
          } @else {
            <h2>Warten auf Mitspieler</h2>
            <p>Teile den Code <b class="mark">{{ st.code }}</b>. Wer will, startet das Spiel.</p>
          }
          <p class="pick">{{ st.phase === 'lobby' ? 'Spielmodus wählen:' : 'Oder ein neues Spiel, Punkte wieder auf 0:' }}</p>
          <div class="modes" [class.quiet]="st.phase === 'roundover'">
            <button class="btn mode" (click)="post('start', { mode: 'columns' })"><b>3 Spalten</b><small>Wer zuerst, gewinnt. 30 s pro Runde</small></button>
            <button class="btn alt mode" (click)="post('start', { mode: 'list' })"><b>Liste A–Z</b><small>26 Kategorien. Wer zuerst fertig ist, punktet</small></button>
            <button class="btn calm mode" (click)="post('start', { mode: 'practice' })"><b>Üben</b><small>Endlos, ohne Zeit und ohne Abstimmung</small></button>
          </div>
        </section>
      }

      @if (st.mode !== 'list' && st.cols.length && st.phase !== 'over') {
        @if (st.mode === 'columns') {
        <div class="timer" [class.warn]="st.timeLeft <= 10" [class.low]="st.timeLeft <= 5" role="timer" [attr.aria-label]="st.timeLeft + ' Sekunden'">
          <div class="bar"><div class="fill" [style.width.%]="(st.timeLeft / st.roundSeconds) * 100"></div></div>
          <span class="secs">{{ st.timeLeft }}s</span>
        </div>
        }

        <div class="board">
          @for (c of st.cols; track s()!.round + ':' + $index; let i = $index) {
            <div class="card column pop" [class.done]="!c.letter" [style.animation-delay.ms]="i * 70">
              @if (desktop && c.letter) { <kbd class="key" aria-hidden="true">{{ i + 1 }}</kbd> }
              <div class="letter">{{ c.letter ?? '✓' }}</div>
              <div class="cat">{{ c.letter ? c.cat : 'Alle Buchstaben gespielt' }}</div>
              <input #answer
                [value]="values()[i]"
                [disabled]="!c.letter || st.phase !== 'playing'"
                [attr.aria-label]="c.cat + ' mit ' + c.letter"
                [attr.aria-keyshortcuts]="desktop ? '' + (i + 1) : null"
                autocomplete="off" autocapitalize="sentences" enterkeyhint="send"
                (input)="type(i, $any($event.target))"
                (keydown.enter)="post('submit', { col: i, word: values()[i] })" />
            </div>
          }
        </div>
        <p class="hint">
          @if (st.mode === 'practice') {
            Übungsmodus: endlos, jedes Wort zählt.
            <button class="link" (click)="post('stop')">Üben beenden</button>
          } @else { Noch {{ st.lettersLeft }} Buchstaben im Beutel }
          @if (desktop) { · Spalte wählen mit <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd>, abschicken mit <kbd>Enter</kbd> }
        </p>
      }

      @if (st.mode === 'list' && st.rows.length && (st.phase === 'playing' || st.phase === 'voting')) {
        <div class="timer">
          <div class="bar"><div class="fill" [style.width.%]="(filled() / st.rows.length) * 100"></div></div>
          <span class="secs">{{ filled() }}/{{ st.rows.length }}</span>
        </div>
        <ol class="list">
          @for (r of st.rows; track s()!.round + ':' + $index; let i = $index) {
            <li class="card row" [class.ok]="values()[i].trim().length >= 2">
              <span class="letter mini">{{ r.letter }}</span>
              <label class="rcat" [attr.for]="'row' + i">{{ r.cat }}</label>
              <input #answer [id]="'row' + i"
                [value]="values()[i]"
                [disabled]="st.phase !== 'playing'"
                autocomplete="off" autocapitalize="sentences" enterkeyhint="next"
                (input)="type(i, $any($event.target))"
                (keydown.enter)="nextRow(i)" />
            </li>
          }
        </ol>
        <div class="dock">
          <button class="btn skip" [class.chosen]="st.skips.includes(me?.id ?? '')" (click)="post('skip')"
                  [title]="'Mehr als die Hälfte beendet die Runde ohne Punkt'">Runde beenden {{ st.skips.length }}/{{ online() }}</button>
          <button class="btn big" [disabled]="filled() < st.rows.length || st.phase !== 'playing'" (click)="finishList()">Fertig! ✋</button>
        </div>
      }

      @if (st.phase === 'voting' && st.pending; as p) {
        <div class="overlay">
          <section class="card modal pop" role="dialog" aria-label="Abstimmung">
            @if (p.rows) {
              <p class="who"><b>{{ p.name }}</b> ist fertig! Stimmt die Liste?</p>
              <ol class="vlist">
                @for (r of p.rows; track $index) { <li><span class="letter mini">{{ r.letter }}</span><span class="what"><small>{{ r.cat }}</small><b>{{ r.word }}</b></span></li> }
              </ol>
            } @else {
              <p class="who"><b>{{ p.name }}</b> sagt</p>
              <p class="claim"><span class="letter mini">{{ p.letter }}</span>{{ p.cat }}</p>
              <p class="word">{{ p.word }}</p>
            }
            @if (p.playerId === me?.id) {
              <p class="wait">Die anderen stimmen ab<span class="dots">…</span></p>
            } @else {
              <div class="votes">
                <button class="btn vote yes" [class.chosen]="p.votes[me!.id] === true" (click)="post('vote', { ok: true })" aria-label="Richtig">👍</button>
                <button class="btn vote no" [class.chosen]="p.votes[me!.id] === false" (click)="post('vote', { ok: false })" aria-label="Falsch">👎</button>
              </div>
            }
            <p class="tally">{{ voteCount(true) }} 👍 · {{ voteCount(false) }} 👎 · {{ voters() }} {{ voters() === 1 ? 'Stimme' : 'Stimmen' }} möglich</p>
          </section>
        </div>
      }

      @if (st.phase === 'countdown') {
        <div class="overlay countdown" aria-live="polite">
          @if (st.timedOut) { <p class="card banner pop">⏰ Zeit abgelaufen! Neue Kategorien.</p> }
          @for (n of [st.countdown]; track n) { <div class="number">{{ n }}</div> }
        </div>
      }

      @if (st.answers.length) {
        <section class="answers">
          <h2>Bisher</h2>
          <ol>
            @for (a of st.answers.slice().reverse(); track $index) {
              <li [class.no]="!a.ok">
                <span class="badge">{{ a.ok ? '✓' : '✗' }}</span>
                <span class="letter mini">{{ a.letter }}</span>
                <span class="what"><b>{{ a.word }}</b><small>{{ a.cat }} · {{ a.name }}</small></span>
              </li>
            }
          </ol>
        </section>
      }
    }
  `,
  styles: `
    :host { display: block; max-width: 960px; margin: 0 auto; padding: max(1rem, env(safe-area-inset-top)) 1rem 3rem; }

    /* Building blocks: thick ink outline + hard drop shadow = the cartoon "sticker" look. */
    .card { background: var(--white); border: 3px solid var(--ink); border-radius: var(--radius); box-shadow: 0 6px 0 var(--ink); }
    .btn {
      font: inherit; font-weight: 800; font-size: 1.05rem; color: var(--ink); cursor: pointer;
      background: var(--green); border: 3px solid var(--ink); border-radius: 14px; padding: .7rem 1.2rem;
      box-shadow: 0 5px 0 var(--ink); transition: transform .12s, box-shadow .12s, background .12s;
    }
    .btn:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 7px 0 var(--ink); }
    .btn:active:not(:disabled) { transform: translateY(3px); box-shadow: 0 2px 0 var(--ink); }
    .btn:disabled { opacity: .45; cursor: not-allowed; }
    .btn.alt { background: var(--yellow); }
    .btn.big { font-size: 1.25rem; padding: .85rem 1.6rem; }
    input {
      font: inherit; font-size: 1.25rem; font-weight: 700; color: var(--ink); width: 100%;
      background: var(--white); border: 3px solid var(--ink); border-radius: 12px; padding: .6rem .8rem;
      transition: box-shadow .15s;
    }
    input:focus { outline: none; box-shadow: 0 0 0 4px var(--yellow); }
    input:disabled { background: #f1f7ee; color: var(--muted); }
    kbd { font: inherit; font-weight: 800; font-size: .8em; background: var(--white); border: 2px solid var(--ink); border-radius: 6px; padding: 0 .35em; box-shadow: 0 2px 0 var(--ink); }

    .logo { margin: 0; line-height: 0; }
    .logo img { width: min(280px, 80%); height: auto; }
    .logo.small img { width: clamp(120px, 30vw, 170px); }

    /* Join screen */
    .join { max-width: 440px; margin: 6vh auto 0; padding: 2rem 1.5rem; display: flex; flex-direction: column; gap: 1rem; text-align: center; }
    .tagline { margin: -.4rem 0 .4rem; color: var(--muted); font-weight: 700; }
    .field { display: flex; flex-direction: column; gap: .35rem; text-align: left; font-weight: 800; }
    .or { display: flex; align-items: center; gap: .75rem; color: var(--muted); font-weight: 700; font-size: .9rem; }
    .or::before, .or::after { content: ''; flex: 1; border-top: 2px dashed var(--green); }
    .join .row { display: flex; gap: .6rem; }
    .join .row input { min-width: 0; font-size: 1.05rem; }
    .error { margin: 0; color: #b4231f; font-weight: 800; }

    /* Game header */
    .top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    .code-box { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
    .btn.invite-btn { background: var(--white); padding: .35rem .9rem; font-size: .95rem; }
    .invite { margin: 0; font-weight: 700; }
    .code-pill { background: var(--yellow); border: 3px solid var(--ink); border-radius: 999px; padding: .3rem .9rem; box-shadow: 0 4px 0 var(--ink); font-weight: 700; user-select: all; }
    .players { list-style: none; display: flex; flex-wrap: wrap; gap: .5rem; padding: 0; margin: 1rem 0; }
    .player { display: flex; align-items: center; gap: .45rem; background: var(--white); border: 2px solid var(--ink); border-radius: 999px; padding: .2rem .35rem .2rem .25rem; font-weight: 700; }
    .player b { background: var(--ink); color: var(--white); border-radius: 999px; min-width: 1.7em; text-align: center; padding: 0 .4em; }
    .player.me { background: var(--green-soft); }
    .player.offline { opacity: .45; }
    .avatar { display: grid; place-items: center; width: 1.8em; height: 1.8em; border-radius: 50%; background: var(--green); border: 2px solid var(--ink); font-weight: 900; }

    .panel { padding: 1.6rem; margin: 1rem 0; text-align: center; }
    .panel h2 { margin: 0 0 .3rem; font-size: 1.6rem; }
    .panel p { margin: 0 0 1.2rem; }
    .mark { background: var(--yellow); padding: 0 .3em; border-radius: 6px; }
    .trophy { font-size: 3.5rem; animation: bob 1.4s ease-in-out infinite; }

    /* Timer */
    .timer { display: flex; align-items: center; gap: .75rem; margin: .5rem 0 1rem; }
    .bar { flex: 1; height: 18px; background: var(--white); border: 3px solid var(--ink); border-radius: 999px; overflow: hidden; }
    .fill { height: 100%; background: var(--green); transition: width 1s linear, background .3s; }
    .secs { font-weight: 900; font-size: 1.3rem; min-width: 2.6em; text-align: right; font-variant-numeric: tabular-nums; }
    .timer.warn .fill { background: var(--yellow); }
    .timer.low .fill { background: var(--coral); }
    .timer.low .secs { color: #c4221d; animation: pulse 1s ease-in-out infinite; }

    /* Board: three columns on wide screens, stacked rows on phones */
    .board { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.1rem; }
    .column { position: relative; padding: 1.1rem; display: flex; flex-direction: column; align-items: center; gap: .7rem; text-align: center; transition: transform .15s, box-shadow .15s; }
    .column:focus-within { transform: translateY(-3px); box-shadow: 0 9px 0 var(--ink); }
    .column.done { opacity: .55; }
    .letter {
      display: grid; place-items: center; width: 4.6rem; height: 4.6rem; flex: none;
      font-size: 3rem; font-weight: 900; color: var(--white); background: var(--green);
      border: 3px solid var(--ink); border-radius: 16px; box-shadow: 0 4px 0 var(--ink);
      -webkit-text-stroke: 2px var(--ink); paint-order: stroke fill; transform: rotate(-3deg);
    }
    .column:nth-child(2) .letter { transform: rotate(2deg); }
    .column:nth-child(3) .letter { transform: rotate(-1deg); }
    .letter.mini { width: 1.9rem; height: 1.9rem; font-size: 1.1rem; border-width: 2px; border-radius: 8px; box-shadow: 0 2px 0 var(--ink); -webkit-text-stroke: 1px var(--ink); transform: none; }
    .cat { font-weight: 800; font-size: 1.1rem; min-height: 2.6em; display: flex; align-items: center; }
    .key { position: absolute; top: .55rem; left: .55rem; background: var(--yellow); }
    .hint { color: var(--muted); font-weight: 600; text-align: center; margin: 1.2rem 0; line-height: 1.8; }

    /* Overlays: vote and countdown pause the game for everyone */
    .overlay { position: fixed; inset: 0; z-index: 10; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.2rem; padding: 1rem; background: rgba(11, 61, 30, .55); backdrop-filter: blur(3px); }
    .modal { width: min(440px, 100%); padding: 1.5rem; text-align: center; }
    .modal p { margin: .3rem 0; }
    .who { color: var(--muted); }
    .claim { display: flex; align-items: center; justify-content: center; gap: .5rem; font-weight: 800; font-size: 1.1rem; }
    .word { font-size: clamp(2rem, 9vw, 2.8rem); font-weight: 900; word-break: break-word; margin: .6rem 0 !important; }
    .votes { display: flex; justify-content: center; gap: 1rem; margin: 1rem 0 .6rem; }
    .vote { font-size: 2.4rem; padding: .4rem 1.4rem; background: var(--white); }
    .vote.yes.chosen { background: var(--green); }
    .vote.no.chosen { background: var(--coral); }
    .tally, .wait { color: var(--muted); font-weight: 700; }
    .dots { display: inline-block; animation: pulse 1.2s ease-in-out infinite; }
    .countdown .number {
      display: grid; place-items: center; width: 9rem; height: 9rem; border-radius: 50%;
      font-size: 5.5rem; font-weight: 900; background: var(--yellow); border: 4px solid var(--ink); box-shadow: 0 8px 0 var(--ink);
      animation: count .9s cubic-bezier(.3, 1.6, .5, 1) both;
    }
    .banner { padding: .8rem 1.2rem; font-weight: 800; margin: 0; }

    /* Mode picker */
    .pick { color: var(--muted); font-weight: 700; margin: 1.4rem 0 .6rem !important; }
    .modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: .8rem; }
    .btn.calm { background: var(--white); }
    .link { background: none; border: 0; padding: 0; font: inherit; font-weight: 800; color: var(--ink); text-decoration: underline; cursor: pointer; }
    .btn.mode { display: flex; flex-direction: column; gap: .2rem; padding: .9rem 1rem; }
    .btn.mode b { font-size: 1.2rem; font-weight: 900; }
    .btn.mode small { font-weight: 600; font-size: .85rem; }
    .modes.quiet .btn { background: var(--white); }
    .result { margin-top: 1rem; text-align: left; }
    .result summary { cursor: pointer; font-weight: 800; text-align: center; }

    /* List mode */
    .list { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: .6rem; }
    .row { display: grid; grid-template-columns: auto 1fr; grid-template-areas: 'letter cat' 'letter input'; align-items: center; gap: .25rem .7rem; padding: .55rem .7rem; box-shadow: 0 4px 0 var(--ink); border-radius: 14px; }
    .row .letter { grid-area: letter; width: 2.6rem; height: 2.6rem; font-size: 1.5rem; }
    .row.ok { background: var(--green-soft); }
    .rcat { grid-area: cat; font-weight: 800; font-size: .95rem; }
    .row input { grid-area: input; font-size: 1.05rem; padding: .4rem .6rem; border-width: 2px; }
    .dock { position: sticky; bottom: 0; z-index: 5; display: flex; gap: .8rem; justify-content: flex-end; align-items: center; padding: .8rem 0 max(.8rem, env(safe-area-inset-bottom)); margin-top: .8rem; background: linear-gradient(transparent, var(--bg) 35%); }
    .btn.skip { background: var(--white); font-size: .95rem; }
    .btn.skip.chosen { background: var(--coral); }
    .vlist { list-style: none; padding: 0; margin: .8rem 0; display: grid; gap: .35rem; max-height: 50vh; overflow: auto; text-align: left; }
    .vlist li { display: flex; align-items: center; gap: .6rem; padding: .3rem .4rem; border-bottom: 1px dashed var(--green-soft); }
    .what { display: flex; flex-direction: column; min-width: 0; }
    .what small { color: var(--muted); font-weight: 600; }

    /* Answer log */
    .answers h2 { font-size: 1.2rem; margin: 1.5rem 0 .6rem; }
    .answers ol { list-style: none; padding: 0; margin: 0; display: grid; gap: .5rem; }
    .answers li { display: flex; align-items: center; gap: .6rem; background: var(--white); border: 2px solid var(--ink); border-radius: 14px; padding: .45rem .7rem; }
    .answers .what { display: flex; flex-direction: column; min-width: 0; }
    .answers small { color: var(--muted); font-weight: 600; }
    .badge { display: grid; place-items: center; width: 1.6rem; height: 1.6rem; border-radius: 50%; flex: none; font-weight: 900; background: var(--green); border: 2px solid var(--ink); }
    .answers li.no { opacity: .6; }
    .answers li.no .badge { background: var(--coral); }
    .answers li.no b { text-decoration: line-through; }

    /* Motion: a little bounce, not a circus */
    .pop { animation: pop .45s cubic-bezier(.3, 1.5, .5, 1) both; }
    @keyframes pop { from { opacity: 0; transform: scale(.85) translateY(10px); } }
    @keyframes count { from { opacity: 0; transform: scale(.4); } 60% { opacity: 1; } }
    @keyframes bob { 50% { transform: translateY(-8px) rotate(-6deg); } }
    @keyframes pulse { 50% { opacity: .45; } }
    @keyframes sheet { from { transform: translateY(100%); } }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }

    /* Phones: each column becomes a row (letter left, category and input right). The vote slides up as a bottom sheet. */
    @media (max-width: 640px) {
      :host { padding-left: .75rem; padding-right: .75rem; }
      .board { grid-template-columns: 1fr; gap: .9rem; }
      .column { display: grid; grid-template-columns: auto 1fr; grid-template-areas: 'letter cat' 'letter input'; align-items: center; gap: .4rem .8rem; text-align: left; padding: .8rem; }
      .letter { grid-area: letter; width: 3.8rem; height: 3.8rem; font-size: 2.4rem; }
      .cat { grid-area: cat; min-height: 0; font-size: 1rem; }
      .column input { grid-area: input; font-size: 1.1rem; padding: .5rem .65rem; }
      .overlay:not(.countdown) { justify-content: flex-end; padding: 0; }
      .modal { width: 100%; border-radius: var(--radius) var(--radius) 0 0; border-bottom: 0; padding-bottom: max(1.5rem, env(safe-area-inset-bottom)); animation: sheet .35s cubic-bezier(.3, 1.3, .5, 1) both; }
      .vote { flex: 1; }
      .join { margin-top: 3vh; padding: 1.5rem 1.1rem; }
      .join .row { flex-direction: column; }
      .modes { grid-template-columns: 1fr; }
      .list { grid-template-columns: 1fr; }
      .dock .btn { flex: 1; }
    }
  `,
})
export class App {
  protected s = signal<State | null>(null);
  protected values = signal<string[]>([]);
  protected error = signal('');
  protected me: { id: string; token: string } | null = null;
  protected readonly desktop = DESKTOP;
  // Remembered so a reload can rejoin the same seat with one click.
  protected myName = localStorage.getItem('name') ?? '';
  // An invite link is the lobby code as the path: slfgame.mutas.dev/horse-duck-country
  private linked = /^\/[a-z]+-[a-z]+-[a-z]+$/i.test(location.pathname) ? location.pathname.slice(1).toLowerCase() : '';
  protected invited = !!this.linked;
  protected joinCode = this.linked || (localStorage.getItem('code') ?? '');
  protected copied = signal(false);
  private es?: EventSource;
  private inputs = viewChildren<ElementRef<HTMLInputElement>>('answer');

  protected voters = computed(() => this.s()!.players.filter(p => p.online && p.id !== this.s()!.pending?.playerId).length);
  protected leader = computed(() => {
    const ps = this.s()?.players ?? [];
    const best = Math.max(...ps.map(p => p.score));
    return best > 0 ? ps.filter(p => p.score === best).map(p => p.name).join(' & ') : '';
  });
  protected filled = computed(() => this.values().filter(v => v.trim().length >= 2).length);
  protected online = computed(() => this.s()?.players.filter(p => p.online).length ?? 0);

  async create() {
    if (!this.myName.trim()) return;
    const r = await fetch('/api/lobby', { method: 'POST' });
    this.connect((await r.json()).code);
  }

  connect(code: string) {
    code = code.trim().toLowerCase();
    if (!code || !this.myName.trim()) return;
    this.error.set('');
    this.es?.close();
    localStorage.setItem('name', this.myName.trim());
    localStorage.setItem('code', (this.joinCode = code));
    const es = (this.es = new EventSource(`/api/lobby/${encodeURIComponent(code)}/events?name=${encodeURIComponent(this.myName.trim())}`));
    es.addEventListener('hello', e => (this.me = JSON.parse((e as MessageEvent).data)));
    es.onmessage = e => {
      const st: State = JSON.parse(e.data);
      const wasPlaying = this.s()?.phase === 'playing';
      // Practice moves on without a pause, so keep the cursor in the column the player was typing in.
      const typingIn = this.inputs().findIndex(el => el.nativeElement === document.activeElement);
      // New round (or first state): fields start again with only their letter. A list in progress survives a reload.
      if (st.round !== this.s()?.round) {
        const saved = JSON.parse(localStorage.getItem(this.listKey(st)) ?? 'null');
        this.values.set(st.mode === 'list' ? (saved?.length === st.rows.length ? saved : st.rows.map(r => r.letter)) : st.cols.map(c => c.letter ?? ''));
      }
      if (!this.s()) history.replaceState(null, '', '/' + st.code); // the address bar is now the invite link
      this.s.set(st);
      // On desktop, put the cursor in the first open field whenever play (re)starts.
      const first = st.mode === 'list' ? this.values().findIndex(v => v.trim().length < 2) : st.cols.findIndex(c => c.letter);
      if (DESKTOP && st.phase === 'playing' && !wasPlaying) setTimeout(() => this.focus(first));
      else if (st.mode === 'practice' && typingIn >= 0) setTimeout(() => this.focus(typingIn));
    };
    // A network blip leaves the stream CONNECTING and the browser retries on its own. CLOSED means the server
    // refused it (lobby unknown, full, or gone after a server restart): back to the start screen.
    es.onerror = () => {
      if (es.readyState !== EventSource.CLOSED) return;
      const wasIn = !!this.s();
      this.s.set(null);
      this.invited = false;
      history.replaceState(null, '', '/');
      this.error.set(wasIn ? 'Die Lobby gibt es nicht mehr, zum Beispiel nach einem Server-Neustart. Starte eine neue.' : 'Lobby nicht gefunden, voll oder nicht erreichbar.');
    };
  }

  // Phones get the system share sheet; desktops (where it is often missing or odd) get the link copied.
  protected async invite(code: string) {
    const url = `${location.origin}/${code}`;
    if (!DESKTOP && navigator.share) return navigator.share({ title: 'SLF Game', text: 'Spiel SLF mit mir!', url }).catch(() => {});
    // Copying can be refused (in-app browsers, strict settings): then the share sheet, or a box to copy from by hand.
    const ok = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    if (!ok) return navigator.share ? navigator.share({ title: 'SLF Game', url }).catch(() => {}) : void prompt('Einladungslink zum Kopieren:', url);
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 2000);
  }

  // 1, 2, 3 jump to that column. Digits don't belong in answers, so while playing they are always hotkeys.
  protected hotkey(e: KeyboardEvent) {
    const i = ['1', '2', '3'].indexOf(e.key);
    if (!DESKTOP || i < 0 || e.ctrlKey || e.metaKey || e.altKey || this.s()?.phase !== 'playing' || this.s()?.mode === 'list') return;
    e.preventDefault();
    this.focus(i);
  }

  private focus(i: number) {
    const el = this.inputs()[i]?.nativeElement;
    if (!el || el.disabled) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }

  // The starting letter can't be removed: it is put back in front if the player deletes it.
  type(i: number, el: HTMLInputElement) {
    const st = this.s()!;
    const letter = (st.mode === 'list' ? st.rows[i].letter : st.cols[i].letter)!;
    if (!el.value.startsWith(letter)) el.value = letter + el.value;
    this.values.update(v => v.map((x, j) => (j === i ? el.value : x)));
    if (st.mode === 'list') localStorage.setItem(this.listKey(st), JSON.stringify(this.values()));
  }

  // ponytail: one small localStorage entry per list round; never cleaned up, a few KB at most per lobby.
  private listKey(st: State) {
    return `slf-list:${st.code}:${st.round}`;
  }

  // Enter in a list row jumps to the next empty row; on the last one it hands the list in.
  protected nextRow(i: number) {
    const v = this.values();
    const next = v.findIndex((x, j) => j > i && x.trim().length < 2);
    const any = next >= 0 ? next : v.findIndex(x => x.trim().length < 2);
    if (any >= 0) this.focus(any);
    else this.finishList();
  }

  protected finishList() {
    if (this.filled() === this.s()!.rows.length) this.post('finish', { words: this.values() });
  }

  voteCount(ok: boolean) {
    return Object.values(this.s()?.pending?.votes ?? {}).filter(v => v === ok).length;
  }

  post(action: string, body: object = {}) {
    fetch(`/api/lobby/${this.s()!.code}/${action}`, {
      method: 'POST',
      body: JSON.stringify({ token: this.me?.token, ...body }),
    });
  }
}
