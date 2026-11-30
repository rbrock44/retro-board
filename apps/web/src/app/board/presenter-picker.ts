import { Component, computed, inject, input, output, signal } from '@angular/core';
import type { UserDto } from '@retro/shared';
import { Avatar } from '../shared/avatar';
import { Modal } from '../shared/modal';
import { AuthService } from '../core/auth.service';
import { BoardStore } from './board.store';
import { accept, pass, pickNext, type Rotation } from './presenter-rotation';
import { Icon } from '../shared/icon';

const storageKey = (teamId: string) => `retro.presenters.${teamId}`;

/**
 * Picks a random teammate to go over a column (or, with no column, to present next), asking them first. Who has gone this round is remembered per team
 * (in this browser), so everyone gets a turn, in random order, before anyone goes twice.
 */
const ONLY_HERE_KEY = 'retro.pickOnlyHere';
function readOnlyHere(): boolean {
  try { return localStorage.getItem(ONLY_HERE_KEY) === '1'; } catch { return false; }
}

@Component({
  selector: 'app-presenter-picker',
  imports: [Icon, Avatar, Modal],
  template: `
    <app-modal [heading]="columnTitle() ? 'Who goes over ' + columnTitle() + '?' : 'Who presents next?'" (closed)="closed.emit()">
      @if (current(); as u) {
        <div class="presenter-pick">
          <app-avatar [user]="u" [size]="96" />
          <p class="presenter-ask"><strong>{{ u.name }}</strong>@if (isAway(u)) { <span class="muted small">(not here)</span> }, you're up! {{ columnTitle() ? 'Will you go over this column?' : 'Will you present next?' }}</p>
          @if (skipped().length) {
            <p class="muted small skipped">Not right now:
              @for (m of skipped(); track m.id) {
                <span class="skipped-name"><button type="button" class="undo-skip" (click)="undoSkip(m)"
                        [attr.aria-label]="'Go back to ' + m.name" [title]="'Go back to ' + m.name"><app-icon name="undo" /></button>{{ m.name }}</span>
              }
            </p>
          }
          <div class="row">
            <button type="button" class="btn ghost" (click)="notNow(u)" title="They can't right now (driving, away…). Ask someone else; they stay on the list for later">Not Right Now</button>
            <button type="button" class="btn primary" (click)="yes(u)" autofocus>Yes, I'll Go</button>
          </div>
          <p class="muted small">{{ goneCount() }} of {{ members().length }} have gone this round
            @if (goneCount() && !confirmFresh()) { · <button type="button" class="link-btn" (click)="confirmFresh.set(true)">Start Fresh</button> }</p>
          @if (confirmFresh()) {
            <div class="fresh-confirm stack-tight" role="alert">
              <p class="small">Start a fresh round? Who has gone so far is forgotten, and everyone can be picked again.</p>
              <div class="row"><button type="button" class="btn small primary" (click)="startFresh()">Start Fresh</button>
                <button type="button" class="btn small ghost" (click)="confirmFresh.set(false)">Cancel</button></div>
            </div>
          }
        </div>
      } @else {
        <div class="presenter-pick">
          <p>{{ members().length ? 'Everyone left to ask said not right now.'
            : 'Nobody has added a named card to this board yet. Whoever adds one can be picked; people only watching never are.' }}</p>
          @if (skipped().length) {
            <p class="muted small skipped">Not right now:
              @for (m of skipped(); track m.id) {
                <span class="skipped-name"><button type="button" class="undo-skip" (click)="undoSkip(m)"
                        [attr.aria-label]="'Go back to ' + m.name" [title]="'Go back to ' + m.name"><app-icon name="undo" /></button>{{ m.name }}</span>
              }
            </p>
          }
          @if (members().length) {
            <div class="row"><button type="button" class="btn primary" (click)="askAgain()">Ask Them Again</button></div>
          }
        </div>
      }
      <!-- people who wrote cards but left: asked last, or (ticked) not at all; remembered in this browser -->
      @if (auth.on('presence') && (onlyHere() || store.away().length)) {
        <label class="check picker-only-here"><input type="checkbox" [checked]="onlyHere()" (change)="setOnlyHere($any($event.target).checked)">
          Only ask people who are here</label>
      }
    </app-modal>
  `,
})
export class PresenterPicker {
  protected store = inject(BoardStore);
  protected auth = inject(AuthService);
  /** The column to go over; null picks who presents next on the board */
  readonly columnTitle = input<string | null>(null);
  readonly closed = output<void>();
  /** Who said yes, for the column header */
  readonly picked = output<UserDto>();

  /** Who can be asked: the people who added a named card to this board. Watchers (no cards here) never are */
  protected members = computed(() => this.onlyHere() && this.auth.on('presence')
    ? this.store.contributors().filter(u => this.hereIds().has(u.id)) : this.store.contributors());
  private memberIds = computed(() => this.members().map(m => m.id));
  private teamId = computed(() => this.store.board()?.teamId ?? '');
  private rotation = signal<Rotation>({ done: [], passed: [] });
  protected current = signal<UserDto | null>(null);
  protected skipped = computed(() => this.rotation().passed.map(id => this.members().find(m => m.id === id) ?? { id, name: 'Someone' }));
  protected goneCount = computed(() => this.rotation().done.filter(id => this.memberIds().includes(id)).length);

  constructor() {
    // Each time the picker opens, everyone still owed a turn can be asked again
    this.rotation.set({ done: this.load(), passed: [] });
    this.next();
  }

  protected yes(u: UserDto) {
    this.rotation.set(accept(this.memberIds(), this.rotation(), u.id));
    this.save();
    this.picked.emit(u);
    this.closed.emit();
  }

  protected notNow(u: UserDto) {
    this.rotation.set(pass(this.rotation(), u.id));
    this.next();
  }

  /** ↶ beside a name: they said not right now by mistake (or can now), so ask them again */
  protected undoSkip(m: { id: string }) {
    this.rotation.update(r => ({ ...r, passed: r.passed.filter(id => id !== m.id) }));
    this.current.set(this.members().find(x => x.id === m.id) ?? null);
  }

  /** Leave out people who wrote cards but aren't on the board now */
  protected onlyHere = signal(readOnlyHere());
  protected setOnlyHere(on: boolean) {
    this.onlyHere.set(on);
    try { localStorage.setItem(ONLY_HERE_KEY, on ? '1' : '0'); } catch { /* storage off: kept for this visit */ }
    if (!this.current() || (on && this.isAway(this.current()!))) this.next();
  }

  /** Start Fresh: asked first, then everyone is owed a turn again */
  protected confirmFresh = signal(false);
  protected startFresh() {
    this.confirmFresh.set(false);
    this.rotation.set({ done: [], passed: [] });
    this.save();
    this.next();
  }

  protected askAgain() {
    this.rotation.update(r => ({ ...r, passed: [] }));
    this.next();
  }

  /** Who's on the board now (Who's Here on): they're asked first; people who wrote cards but left come after */
  private hereIds = computed(() => new Set(this.store.presence().map(u => u.id)));
  protected isAway(u: UserDto) { return this.auth.on('presence') && !this.hereIds().has(u.id); }

  private next() {
    // people here who haven't gone (or passed) yet come first; once they're all done, everyone (the absent too)
    const r = this.rotation();
    const hereLeft = this.auth.on('presence')
      ? this.memberIds().filter(id => this.hereIds().has(id) && !r.done.includes(id) && !r.passed.includes(id)) : [];
    const id = hereLeft.length ? pickNext(hereLeft, r) : pickNext(this.memberIds(), r);
    this.current.set(this.members().find(m => m.id === id) ?? null);
  }

  private load(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(storageKey(this.teamId())) ?? '[]');
      return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  private save() {
    try { localStorage.setItem(storageKey(this.teamId()), JSON.stringify(this.rotation().done)); } catch { /* storage blocked */ }
  }
}
