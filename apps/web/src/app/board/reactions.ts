import { Component, computed, input, output, signal } from '@angular/core';
import { LIKE_EMOJI, REACTION_EMOJI, type ReactionSummary } from '@retro/shared';
import { ClickOutside } from '../shared/click-outside';
import { EmojiPicker } from '../shared/emoji-picker';

@Component({
  selector: 'app-reactions',
  imports: [ClickOutside, EmojiPicker],
  template: `
    <div class="reactions" [class.collapsed]="!expanded()">
      <!-- a card's like is its 👍: always first, and always there for whoever can like (with no count until someone does) -->
      @if (like(); as l) {
        @if (enabled() || l.count) {
          <button type="button" class="reaction like" [class.mine]="l.mine" [disabled]="!enabled()" (click)="liked.emit()"
                  [attr.title]="l.count ? null : 'Like this card'" [attr.data-tip]="l.count ? likeEmoji + ' ' + l.users.join(', ') : null"
                  [attr.aria-pressed]="l.mine" [attr.aria-label]="(l.mine ? 'Unlike' : 'Like') + ' (' + l.count + (l.count === 1 ? ' like' : ' likes') + (l.count ? ': ' + l.users.join(', ') : '') + ')'">
            {{ likeEmoji }}@if (l.count) { <span>{{ l.count }}</span>}
            @if (l.count) {
              <span class="who-reacted" aria-hidden="true">
                <span class="who-emoji">{{ likeEmoji }}</span>
                <span class="who-names">
                  @for (n of shown(l.users); track $index) { <span>{{ n }}</span> }
                  @if (l.users.length > maxNames) { <span class="muted">and {{ l.users.length - maxNames }} more</span> }
                </span>
              </span>
            }
          </button>
        }
      }
      @for (r of reactions(); track r.emoji) {
        <!-- hover (or focus) shows who reacted; on touch screens a long press reads data-tip -->
        <button type="button" class="reaction" [class.extra]="!top().has(r.emoji)" [class.mine]="r.mine" [disabled]="!enabled()" (click)="toggle.emit(r.emoji)"
                [attr.data-tip]="r.emoji + ' ' + r.users.join(', ')" [attr.aria-pressed]="r.mine"
                [attr.aria-label]="r.emoji + ' ' + r.count + ': ' + r.users.join(', ')">
          {{ r.emoji }} <span>{{ r.count }}</span>
          <span class="who-reacted" aria-hidden="true">
            <span class="who-emoji">{{ r.emoji }}</span>
            <span class="who-names">
              @for (n of shown(r.users); track $index) { <span>{{ n }}</span> }
              @if (r.users.length > maxNames) { <span class="muted">and {{ r.users.length - maxNames }} more</span> }
            </span>
          </span>
        </button>
      }
      <!-- phones: the two most used, and this for the rest, so a card's reactions stay on one line -->
      @if (hidden() > 0 && !expanded()) {
        <button type="button" class="reaction more-reactions" (click)="expanded.set(true)"
                [attr.aria-label]="'Show ' + hidden() + ' more reactions'">+{{ hidden() }}</button>
      }
      @if (enabled() && picker()) {
        <span class="react-wrap" (clickOutside)="open.set(false)">
          <button #add type="button" class="reaction add" (click)="open.set(!open())" aria-label="Add reaction" [attr.aria-expanded]="open()" title="Add reaction">
            <!-- an SVG, not "☺+": font glyphs sit below the middle of the pill -->
            <svg viewBox="0 0 22 14" aria-hidden="true"><circle cx="7" cy="7" r="5.6" /><path d="M4.9 8.4c.9 1.2 3.3 1.2 4.2 0" />
              <circle class="eye" cx="5.2" cy="5.6" r=".55" /><circle class="eye" cx="8.8" cy="5.6" r=".55" /><path d="M15.5 7h5M18 4.5v5" /></svg>
          </button>
          @if (open()) {
            <span class="react-pop" role="menu">
              @for (e of emoji; track e) {
                <button type="button" role="menuitem" (click)="pick(e); open.set(false)" [attr.aria-label]="'React ' + e">{{ e }}</button>
              }
              <!-- every other emoji, with search -->
              <button type="button" role="menuitem" class="react-more" (click)="open.set(false); more.set(true)"
                      aria-label="More emoji" title="More emoji (search them all)">🔍</button>
            </span>
          }
          @if (more()) {
            <app-emoji-picker [anchor]="add" (picked)="pick($event)" (closed)="more.set(false)" />
          }
        </span>
      }
    </div>
  `,
})
export class Reactions {
  readonly items = input.required<ReactionSummary[]>();
  readonly enabled = input(true);
  readonly toggle = output<string>();
  /** A card's like, shown as its 👍 (null: no likes here, so 👍 is an ordinary reaction) */
  readonly like = input<{ count: number; mine: boolean; users: string[] } | null>(null);
  readonly liked = output<void>();
  /** Whether new reactions can be added (off: the like alone, when reactions are off) */
  readonly picker = input(true);
  protected readonly likeEmoji = LIKE_EMOJI;
  protected open = signal(false);
  protected more = signal(false);
  protected emoji = REACTION_EMOJI;
  /** Phones: whether every reaction shows, or just the top two */
  protected expanded = signal(false);
  /** The two most used (earlier ones win ties): with ＋, "+N", edit and ⋯ that's all a phone-width card fits on a line */
  /** The popover lists this many names, then "and N more" */
  protected readonly maxNames = 12;
  protected shown(users: string[]) { return users.slice(0, this.maxNames); }
  /** With a like, any stray 👍 reaction is left out: the like is the card's 👍 */
  protected reactions = computed(() => this.like() ? this.items().filter(r => r.emoji !== LIKE_EMOJI) : this.items());
  /** How many reactions a phone shows before "+N": one fewer when the like takes a place */
  private keep = computed(() => this.like() ? 1 : 2);
  protected top = computed(() => new Set([...this.reactions()].sort((a, b) => b.count - a.count).slice(0, this.keep()).map(r => r.emoji)));
  protected hidden = computed(() => Math.max(this.reactions().length - this.keep(), 0));
  protected pick(emoji: string) {
    if (this.like() && emoji === LIKE_EMOJI) this.liked.emit();
    else this.toggle.emit(emoji);
  }
}
