import { Component, computed, inject, input, signal } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { Icon } from './icon';

/** ☆ beside a team's name: pins it to the top bar, beside Teams and Admin. One favorite at a time */
@Component({
  selector: 'app-favorite-star',
  imports: [Icon],
  template: `
    <button type="button" class="icon-btn favorite-star" [class.on]="on()" [disabled]="busy()" (click)="toggle($event)"
            [attr.aria-pressed]="on()" [attr.aria-label]="(on() ? 'Unpin ' : 'Pin ') + name() + (on() ? ' from' : ' to') + ' the top bar'"
            [title]="on() ? 'Your favorite team, in the top bar. Click to unpin' : 'Favorite: keep this team in the top bar'"><app-icon name="star" /></button>
  `,
})
export class FavoriteStar {
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  readonly teamId = input.required<string>();
  readonly name = input.required<string>();
  protected on = computed(() => this.auth.me()?.favoriteTeam?.id === this.teamId());
  protected busy = signal(false);

  protected async toggle(e: Event) {
    // the star sits over a link on the teams list: don't follow it
    e.preventDefault();
    e.stopPropagation();
    const pin = !this.on();
    this.busy.set(true);
    try {
      await this.auth.setFavoriteTeam(pin ? this.teamId() : null);
      this.toast.show(pin ? `${this.name()} is in the top bar` : `${this.name()} unpinned`);
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.busy.set(false);
    }
  }
}
