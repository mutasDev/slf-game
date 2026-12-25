import { Component, signal, computed } from '@angular/core';

interface Player { id: string; name: string; score: number; online: boolean }
interface Answer { name: string; letter: string; cat: string; word: string; ok: boolean }
interface State {
  code: string;
  phase: 'lobby' | 'playing' | 'voting' | 'countdown' | 'over';
  round: number;
  countdown: number;
  timeLeft: number;
  timedOut: boolean;
  lettersLeft: number;
  cols: { letter: string | null; cat: string }[];
  players: Player[];
  pending: { playerId: string; name: string; letter: string; cat: string; word: string; votes: Record<string, boolean> } | null;
  answers: Answer[];
}

@Component({
  selector: 'app-root',
  template: `
    <h1>Stadt, Land, Fluss</h1>

    @if (!s()) {
      <div class="join">
        <label>Dein Name <input #name maxlength="20" [value]="myName" (input)="myName = name.value" /></label>
        <button (click)="create()" [disabled]="!myName.trim()">Neue Lobby</button>
        <span>oder</span>
        <label>Code <input #code placeholder="horse-duck-country" [value]="joinCode" (input)="joinCode = code.value" (keydown.enter)="connect(joinCode)" /></label>
        <button (click)="connect(joinCode)" [disabled]="!myName.trim() || !joinCode.trim()">Beitreten</button>
        @if (error()) { <p class="error">{{ error() }}</p> }
      </div>
    } @else {
      @let st = s()!;
      <p class="bar">
        Lobby <code>{{ st.code }}</code>
        @for (p of st.players; track p.id) {
          <span class="player" [class.me]="p.id === me?.id" [class.offline]="!p.online" [title]="p.online ? '' : 'offline'">{{ p.name }}: {{ p.score }}</span>
        }
      </p>

      @if (st.phase === 'lobby' || st.phase === 'over') {
        <div class="panel">
          @if (st.phase === 'over') { <p><strong>Alle Buchstaben gespielt! Gewonnen hat {{ leader() }}.</strong></p> }
          @else { <p>Teile den Code <code>{{ st.code }}</code>. Wer will, startet das Spiel.</p> }
          <button (click)="post('start')">{{ st.phase === 'over' ? 'Neues Spiel' : 'Spiel starten' }}</button>
        </div>
      }

      @if (st.cols.length) {
        <div class="grid">
          @for (c of st.cols; track $index) { <div class="letter">{{ c.letter ?? '–' }}</div> }
          @for (c of st.cols; track $index) { <div class="cat">{{ c.letter ? c.cat : '' }}</div> }
          @for (c of st.cols; track $index; let i = $index) {
            <input
              [value]="values()[i]"
              [disabled]="!c.letter || st.phase !== 'playing'"
              [attr.aria-label]="c.cat + ' mit ' + c.letter"
              (input)="type(i, $any($event.target))"
              (keydown.enter)="post('submit', { col: i, word: values()[i] })" />
          }
        </div>
        <p class="info">
          <span class="timer" [class.low]="st.timeLeft <= 5" role="timer">⏱ {{ st.timeLeft }} s</span>
          @if (st.phase === 'voting') { (pausiert) } · Noch {{ st.lettersLeft }} Buchstaben im Beutel
        </p>
      }

      @if (st.phase === 'voting' && st.pending; as p) {
        <div class="panel vote">
          <p><b>{{ p.name }}</b>: {{ p.cat }} mit <b>{{ p.letter }}</b></p>
          <p class="word">{{ p.word }}</p>
          @if (p.playerId === me?.id) {
            <p>Die anderen stimmen ab…</p>
          } @else {
            <button [class.chosen]="p.votes[me!.id] === true" (click)="post('vote', { ok: true })" aria-label="Richtig">👍</button>
            <button [class.chosen]="p.votes[me!.id] === false" (click)="post('vote', { ok: false })" aria-label="Falsch">👎</button>
          }
          <p class="info">{{ voteCount(true) }} 👍 · {{ voteCount(false) }} 👎 · {{ voters() }} Stimmen möglich</p>
        </div>
      }

      @if (st.phase === 'countdown') {
        @if (st.timedOut) { <p class="panel">Zeit abgelaufen! Niemand bekommt einen Punkt, es gibt neue Kategorien.</p> }
        <div class="countdown" aria-live="polite">{{ st.countdown }}</div>
      }

      @if (st.answers.length) {
        <ol class="answers">
          @for (a of st.answers; track $index) {
            <li [class.no]="!a.ok">{{ a.ok ? '✓' : '✗' }} <b>{{ a.letter }}</b> · {{ a.cat }}: {{ a.word }} ({{ a.name }})</li>
          }
        </ol>
      }
    }
  `,
  styles: `
    :host { display: block; max-width: 900px; margin: 2rem auto; font-family: system-ui, sans-serif; padding: 0 1rem; }
    .join { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; }
    .join label { display: flex; flex-direction: column; gap: .25rem; }
    .bar { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; }
    .player { background: #eee; border-radius: 1rem; padding: .2rem .7rem; }
    .player.me { background: #ffd8b0; }
    .player.offline { opacity: .45; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: .75rem 1rem; text-align: center; }
    .letter { font-size: 3rem; font-weight: 700; }
    .cat { font-weight: 600; min-height: 2.5em; display: flex; align-items: center; justify-content: center; }
    input { font-size: 1.25rem; padding: .5rem; width: 100%; box-sizing: border-box; }
    .join input { width: 14rem; }
    button { font-size: 1rem; padding: .5rem 1rem; cursor: pointer; }
    .panel { border: 2px solid #f76b15; border-radius: .5rem; padding: 1rem; margin: 1rem 0; text-align: center; }
    .vote button { font-size: 2rem; margin: 0 .5rem; }
    .vote button.chosen { outline: 3px solid #f76b15; }
    .word { font-size: 2rem; font-weight: 700; margin: .25rem; }
    .countdown { font-size: 5rem; font-weight: 700; text-align: center; color: #f76b15; }
    .info { color: #666; }
    .timer { font-weight: 700; color: #111; font-variant-numeric: tabular-nums; }
    .timer.low { color: #c00; }
    .error { color: #c00; width: 100%; }
    .answers { line-height: 1.6; }
    .answers .no { color: #999; text-decoration: line-through; }
  `,
})
export class App {
  protected s = signal<State | null>(null);
  protected values = signal<string[]>([]);
  protected error = signal('');
  protected me: { id: string; token: string } | null = null;
  // Remembered so a reload can rejoin the same seat with one click.
  protected myName = localStorage.getItem('name') ?? '';
  protected joinCode = localStorage.getItem('code') ?? '';
  private es?: EventSource;

  protected voters = computed(() => this.s()!.players.filter(p => p.online && p.id !== this.s()!.pending?.playerId).length);
  protected leader = computed(() => {
    const ps = this.s()?.players ?? [];
    const best = Math.max(...ps.map(p => p.score));
    return ps.filter(p => p.score === best).map(p => p.name).join(' & ');
  });

  async create() {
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
      // New round (or first state): fields start again with only their letter.
      if (st.round !== this.s()?.round) this.values.set(st.cols.map(c => c.letter ?? ''));
      this.s.set(st);
    };
    es.onerror = () => {
      if (this.s()) return; // connected before: EventSource reconnects on its own
      es.close();
      this.error.set('Lobby nicht gefunden, voll oder nicht erreichbar.');
    };
  }

  // The starting letter can't be removed: it is put back in front if the player deletes it.
  type(i: number, el: HTMLInputElement) {
    const letter = this.s()!.cols[i].letter!;
    if (!el.value.startsWith(letter)) el.value = letter + el.value;
    this.values.update(v => v.map((x, j) => (j === i ? el.value : x)));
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
