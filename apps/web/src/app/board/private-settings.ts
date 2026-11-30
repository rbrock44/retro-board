import { Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { BoardDto } from '@retro/shared';
import { Api } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { PasswordReveal } from '../shared/password-reveal';
import { unlockLink } from '../core/unlock-link';

/**
 * Board Settings > Private board (hidden): kept out of the team's lists and opened by its link (plus by its
 * creator). Only the people in it see it anywhere, team admins included. Here its facilitators copy the link, replace it to cut off everyone who had the
 * old one, and give the board its own password.
 */
@Component({
  selector: 'app-private-settings',
  imports: [PasswordReveal, FormsModule],
  template: `
    <section class="private-settings stack">
      <label class="check stacked"><input type="checkbox" [checked]="board().private" [disabled]="busy() || confirming() !== null || teamCurrent()"
          (change)="askPrivate($event)">
        <span><strong>Private board (hidden)</strong>
          <span class="muted small">Only you and people who open its link can see it, team admins included. It stays out of the
            team's board list, search, exports and action items for everyone else.</span></span></label>
      @if (teamCurrent()) {
        <p class="muted small">This is the team's current board, so it stays visible to the team. For a private retro, start one with
          <strong>New Board</strong> on the team's page and tick Private.</p>
      }
      <!-- one click on the box only asks: the change happens on the button, so a stray click can't hide or expose a board -->
      @if (confirming() !== null) {
        <div class="private-confirm stack-tight" role="alert">
          @if (confirming()) {
            <strong>Make this board private?</strong>
            <p class="small">It disappears from the team's board list, search and exports. Only you and people you send its
              link to can open it, team admins included.</p>
          } @else {
            <strong>Make this board visible to the whole team?</strong>
            <p class="small">Everyone on the team sees it again. Its private link{{ board().hasPassword ? ' and password' : '' }} stop working.</p>
          }
          <div class="row wrap">
            <button type="button" class="btn small" [class.primary]="confirming()" [class.danger]="!confirming()" [disabled]="busy()"
                    (click)="setPrivate(confirming()!)">{{ confirming() ? 'Make Private' : 'Make Visible' }}</button>
            <button type="button" class="btn small ghost" (click)="confirming.set(null)">Cancel</button>
          </div>
        </div>
      }
      @if (board().private && link(); as code) {
        <div class="private-link">
          <code class="grow">{{ url(code) }}</code>
          <button type="button" class="btn" (click)="copy(code)">Copy Link</button>
          <button type="button" class="btn ghost" (click)="newLink()" [disabled]="busy()"
                  title="Everyone who opened the old link loses access">New Link</button>
        </div>
        <form class="row wrap private-password" (ngSubmit)="setPassword(next)">
          <label class="grow">{{ board().hasPassword ? 'New password' : 'Password (optional)' }}
            <input name="pw" type="password" [(ngModel)]="next" minlength="4" maxlength="200" autocomplete="new-password"
                   [placeholder]="board().hasPassword ? 'Leave as it is' : 'No password'"></label>
          <button type="submit" class="btn" [disabled]="busy() || next.length < 4">{{ board().hasPassword ? 'Change' : 'Set' }} Password</button>
          @if (board().hasPassword) {
            <button type="button" class="btn ghost danger" [disabled]="busy()" (click)="setPassword(null)">Remove Password</button>
          }
        </form>
        @if (board().hasPassword) {
          <label class="check stacked"><input type="checkbox" [checked]="withKey()" (change)="withKey.set($any($event.target).checked)">
            <span>Copied link skips the password
              <span class="muted small">Holds a key, not the password. It leaves the address bar once the board opens and stops
                working when the password changes.</span></span></label>
        }
        <p class="muted small">{{ board().hasPassword ? (withKey() ? '🔒 Anyone with the copied link gets in without the password.' : '🔒 Everyone who opens the link types the password once; you never do.')
          : 'With a password, people who open the link also type it once.' }} Changing it asks everyone again.</p>
      }
    </section>
  `,
})
export class PrivateSettings {
  private api = inject(Api);
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  readonly board = input.required<BoardDto>();
  /** The team's current board (its only open board everyone sees): it can't be made private */
  readonly teamCurrent = input(false);
  /** The link's code (only facilitators get it) */
  readonly link = input<string | null | undefined>(null);
  /** Something changed: the board page loads the board again */
  readonly changed = output<void>();
  protected busy = signal(false);
  protected next = '';

  /** Built from PUBLIC_URL when you're on localhost but the site is shared at another address */
  protected url(code: string) {
    const shared = this.auth.config()?.publicUrl;
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    const base = local && shared && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]?/.test(shared) ? shared : location.origin;
    return `${base}/b/${code}`;
  }

  /** Copy Link adds a key that stands in for the password */
  protected withKey = signal(false);

  protected async copy(code: string) {
    let url = this.url(code);
    let done = 'Link copied. Anyone with it can open this board';
    if (this.board().hasPassword && this.withKey()) {
      try {
        const { key } = await this.api.get<{ key: string | null }>(`/api/boards/${this.board().id}/link-key`);
        if (!key) throw new Error();
        url = unlockLink('', url, this.board().id, key);
        done = 'Link copied. It opens this board without the password';
      } catch {
        this.toast.show("Couldn't make the link. Reload and try again");
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      this.toast.show(done);
    } catch {
      prompt('Copy this link', url);
    }
  }

  private async run(work: () => Promise<unknown>, done: string) {
    this.busy.set(true);
    try {
      await work();
      this.toast.show(done);
      this.changed.emit();
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.busy.set(false);
    }
  }

  /** The change the box asked for, waiting on its button (null: nothing asked) */
  protected confirming = signal<boolean | null>(null);

  protected askPrivate(event: Event) {
    const box = event.target as HTMLInputElement;
    const want = box.checked;
    box.checked = !!this.board().private;
    this.confirming.set(want);
  }

  protected setPrivate(on: boolean) {
    this.confirming.set(null);
    void this.run(() => this.api.put(`/api/boards/${this.board().id}/private`, { private: on }),
      on ? 'Private: only its link opens it' : 'Visible to the team again');
  }

  protected newLink() {
    if (!confirm('Make a new link? Everyone who opened the old one loses access until you send them the new one.')) return;
    void this.run(() => this.api.post(`/api/boards/${this.board().id}/private/new-link`, {}), 'New link made. The old one no longer works');
  }

  protected setPassword(password: string | null) {
    if (password === null && !confirm('Remove the password? Anyone with the link can then open the board.')) return;
    void this.run(async () => {
      await this.api.put(`/api/boards/${this.board().id}/password`, { password });
      this.next = '';
    }, password ? 'Password set' : 'Password removed');
  }
}
