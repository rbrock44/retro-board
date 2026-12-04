import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ComposerStyle, TeamDto, ThemePreference, CardColors } from '@retro/shared';
import { Api } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';
import { ToastService } from '../core/toast.service';
import { Avatar } from '../shared/avatar';
import { ThemeEditor } from '../shared/theme-editor';
import { ExportDialog } from '../shared/export-dialog';
import { QrCode } from '../shared/qr-code';
import { PasswordReveal } from '../shared/password-reveal';
import { AutoplayService } from '../core/autoplay.service';

@Component({
  selector: 'app-settings-page',
  imports: [PasswordReveal, FormsModule, Avatar, ThemeEditor, ExportDialog, QrCode],
  template: `
    @if (auth.me(); as me) {
      <div class="page narrow stack">
        <h1>Settings</h1>

        <section class="card-surface stack">
          <h2>Profile</h2>
          <div class="row"><app-avatar [user]="me" [size]="48" /><div><strong>{{ me.name }}</strong><br><span class="muted">{{ me.email }}</span></div></div>
          <label>Display name <input [(ngModel)]="name" maxlength="100"></label>
          <label>Avatar URL <input [(ngModel)]="avatarUrl" type="url" placeholder="https://…"></label>
          <div class="row"><button class="btn primary" type="button" (click)="saveProfile()">Save Profile</button></div>
        </section>

        <section class="card-surface stack">
          <div class="row"><h2>Theme</h2><div class="spacer"></div>
            <button class="btn ghost" type="button" (click)="followSystem()">Follow System Light/Dark</button></div>
          <p class="muted">Changes apply right away and follow you to any device you sign in on.</p>
          <app-theme-editor [value]="theme.current()" (valueChange)="setTheme($event)" />
        </section>

        <section class="card-surface stack">
          <h2>Board</h2>
          <fieldset class="radio-group composer-style">
            <legend>Add-card box at the top of each column</legend>
            @for (o of composerOptions; track o.value) {
              <label class="check"><input type="radio" name="composerStyle" [value]="o.value" [checked]="(me.prefs.composerStyle ?? 'compact') === o.value"
                                          (change)="setComposerStyle(o.value)"> <span><strong>{{ o.label }}</strong> <span class="muted small">{{ o.hint }}</span></span></label>
            }
          </fieldset>
          @if (auth.siteOn('personShades')) {
            <fieldset class="radio-group composer-style">
              <legend>Card colors</legend>
              @for (o of cardColorOptions; track o.label) {
                <label class="check"><input type="radio" name="cardColors" [checked]="(me.prefs.cardColors ?? null) === o.value" (change)="setCardColors(o.value)">
                  <span><strong>{{ o.label }}</strong> <span class="muted small">{{ o.hint }}</span></span></label>
              }
            </fieldset>
          }
          <label class="check"><input type="checkbox" [checked]="me.prefs.replyBoxOpen === false" (change)="setReplyBox(!$any($event.target).checked)">
            Tuck the reply box behind a Reply button</label>
          <p class="muted small">On: an open thread shows <strong>↩ Reply</strong>, and the box opens when you click it. Off: the
            <strong>Write a reply…</strong> box is there as soon as a thread opens. Either way, Cancel folds it back to ↩ Reply.
            Full screen always tucks it away.</p>
          @if (auth.on('gifs')) {
            <label class="check"><input type="checkbox" [checked]="autoplay.on()" (change)="autoplay.set($any($event.target).checked)">
              Play GIFs on their own</label>
            <p class="muted small">Off: each GIF shows a still until you hover it or open it. Also on the board, beside the other board buttons.</p>
          }
        </section>

        @if (me.guest) {
          <!-- no sign-in: being the same person on a phone and a laptop -->
          <section class="card-surface stack" data-tour="rejoin">
            <h2>Your Rejoin Link</h2>
            <p class="muted">Open it on your phone or another computer to be you there too: the same name, teams and cards,
              counted once, and you can add and edit from both. Anyone with it can be you, so keep it to yourself.</p>
            @if (rejoinUrl(); as url) {
              <div class="rejoin-share">
                <!-- on a phone: point its camera at this -->
                <app-qr-code [text]="url" [px]="180" label="QR code of your rejoin link: scan it with your phone's camera" />
                <div class="stack-tight grow">
                  <p class="small"><strong>On your phone:</strong> point its camera at the code. Or copy the link and open it there.</p>
                  <div class="private-link">
                    <code class="grow">{{ url }}</code>
                    <button type="button" class="btn" (click)="copyRejoin(url)">Copy Link</button>
                  </div>
                </div>
              </div>
              <p class="muted small">Shown only now. Lost it? Make a new one (the old one stops working; browsers already signed in stay in).</p>
            }
            <div class="row wrap">
              <button type="button" class="btn" [class.primary]="!me.hasRejoinLink" (click)="makeRejoin()" [disabled]="rejoinBusy()">
                {{ me.hasRejoinLink ? 'New Link' : 'Make My Rejoin Link' }}</button>
              @if (me.hasRejoinLink) {
                <button type="button" class="btn ghost danger" (click)="dropRejoin()" [disabled]="rejoinBusy()">Turn Off</button>
              }
            </div>
            @if (me.needsName) { <p class="muted small">Give yourself a name above first.</p> }
          </section>
        }

        <section class="card-surface stack">
          <h2>Full-Screen Column</h2>
          <label class="check"><input type="checkbox" [checked]="me.prefs.focusRepliesOpen !== false" (change)="setFocusReplies($any($event.target).checked)">
            Open every reply thread when a column goes full screen</label>
          <p class="muted small">So the discussion under each card is right there while you go over it. ⇊ in the full-screen header still opens or closes them all.</p>
        </section>

        @if (!me.guest) {
          <section class="card-surface stack">
            <h2>Password</h2>
            @if (me.hasPassword) { <label>Current password <input type="password" [(ngModel)]="current" autocomplete="current-password"></label> }
            @else { <p class="muted">You sign in with an external provider. Set a password to also sign in with email.</p> }
            <label>New password <input type="password" [(ngModel)]="next" minlength="8" autocomplete="new-password"></label>
            <div class="row"><button class="btn" type="button" (click)="changePassword()" [disabled]="next.length < 8">{{ me.hasPassword ? 'Change Password' : 'Set Password' }}</button></div>
          </section>
        }

        @if (providers().length || me.identities.length) {
          <section class="card-surface stack">
            <h2>Linked Sign-Ins</h2>
            <ul class="member-list">
              @for (p of providers(); track p.id) {
                <li>
                  <span class="grow"><strong>{{ p.name }}</strong>
                    @if (linked(p.id); as l) { <span class="muted"> · linked{{ l.email ? ' as ' + l.email : '' }}</span> }</span>
                  @if (linked(p.id)) { <button class="btn ghost danger" type="button" (click)="unlink(p.id)">Unlink</button> }
                  @else { <button class="btn" type="button" (click)="auth.startProvider(p.id, { next: '/settings' })">Link</button> }
                </li>
              }
            </ul>
          </section>
        }

        @if (auth.on('export') && adminSomewhere()) {
        <section class="card-surface stack">
          <h2>Export</h2>
          <p class="muted">Download retros from any of your teams, the current board and the history, as one Markdown or spreadsheet file.</p>
          <div class="row"><button class="btn" type="button" (click)="exportOpen.set(true)">Export Retros…</button></div>
        </section>
        }
      </div>
      @if (exportOpen()) { <app-export-dialog (closed)="exportOpen.set(false)" /> }
    }
  `,
})
export class SettingsPage {
  protected exportOpen = signal(false);
  /** Exports are for team admins, so the section shows only to someone who admins a team */
  protected adminSomewhere = signal(false);
  protected auth = inject(AuthService);
  protected autoplay = inject(AutoplayService);
  protected theme = inject(ThemeService);
  private api = inject(Api);
  private toast = inject(ToastService);

  protected name = this.auth.me()?.name ?? '';
  protected avatarUrl = this.auth.me()?.avatarUrl ?? '';
  protected current = '';
  protected next = '';
  protected providers = computed(() => this.auth.config()?.providers ?? []);
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = signal<ThemePreference | null>(null);

  constructor() {
    if (this.auth.on('export')) {
      this.api.get<TeamDto[]>('/api/teams')
        .then(teams => this.adminSomewhere.set(teams.some(t => t.myRole === 'admin')))
        .catch(() => this.adminSomewhere.set(false));
    }
  }

  protected rejoinUrl = signal<string | null>(null);
  protected rejoinBusy = signal(false);

  /** Built from PUBLIC_URL when you're on localhost but the site is shared at another address */
  private shareBase() {
    const shared = this.auth.config()?.publicUrl;
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    return local && shared && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]?/.test(shared) ? shared : location.origin;
  }

  async makeRejoin() {
    if (this.auth.me()?.hasRejoinLink && !confirm('Make a new link? The old one stops working (browsers already signed in with it stay in).')) return;
    this.rejoinBusy.set(true);
    try {
      const { code } = await this.api.post<{ code: string }>('/api/auth/rejoin-link', {});
      this.rejoinUrl.set(`${this.shareBase()}/rejoin#${code}`);
      await this.auth.refresh();
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.rejoinBusy.set(false);
    }
  }

  async dropRejoin() {
    if (!confirm('Turn off your rejoin link? It stops working; browsers already signed in with it stay in.')) return;
    this.rejoinBusy.set(true);
    try {
      await this.api.delete('/api/auth/rejoin-link');
      this.rejoinUrl.set(null);
      await this.auth.refresh();
      this.toast.show('Rejoin link turned off');
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.rejoinBusy.set(false);
    }
  }

  async copyRejoin(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      this.toast.show('Copied. Open it on your other device');
    } catch {
      prompt('Copy this link', url);
    }
  }

  linked(id: string) { return this.auth.me()?.identities.find(i => i.provider === id); }

  /** Applies instantly; saves to the account after the color wheel stops moving. */
  setTheme(pref: ThemePreference) {
    this.theme.set(pref);
    this.pending.set(pref);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const p = this.pending();
      if (p) void this.auth.updateMe({ prefs: { theme: p } }).catch(err => this.toast.error(err));
    }, 600);
  }

  async followSystem() {
    this.theme.resetToSystem();
    await this.auth.updateMe({ prefs: { theme: null } });
    this.toast.show('Following your system theme');
  }

  async setFocusReplies(on: boolean) {
    await this.auth.updateMe({ prefs: { focusRepliesOpen: on } }).catch(err => this.toast.error(err));
  }

  protected composerOptions: { value: ComposerStyle; label: string; hint: string }[] = [
    { value: 'compact', label: 'Compact', hint: 'a one-line "＋ Add a card" that opens into the full box' },
    { value: 'button', label: 'Header button', hint: 'just ＋ next to the column name, so cards start at the top' },
    { value: 'full', label: 'Full', hint: 'the box is always open in every column' },
  ];

  protected readonly cardColorOptions: { value: CardColors | null; label: string; hint: string }[] = [
    { value: null, label: "Team's choice", hint: 'each team decides (Team Settings > Card colors)' },
    { value: 'person', label: "Each person's color", hint: 'on every board, whatever the team chose' },
    { value: 'column', label: 'Column color', hint: 'every card in a column looks the same, on every board' },
  ];
  async setCardColors(value: CardColors | null) {
    await this.auth.updateMe({ prefs: { cardColors: value } }).catch(err => this.toast.error(err));
  }

  async setReplyBox(on: boolean) {
    await this.auth.updateMe({ prefs: { replyBoxOpen: on } }).catch(err => this.toast.error(err));
  }

  async setComposerStyle(style: ComposerStyle) {
    await this.auth.updateMe({ prefs: { composerStyle: style } }).catch(err => this.toast.error(err));
  }

  async saveProfile() {
    try {
      await this.auth.updateMe({ name: this.name, avatarUrl: this.avatarUrl || null });
      this.toast.show('Profile saved');
    } catch (err) {
      this.toast.error(err);
    }
  }

  async changePassword() {
    try {
      await this.api.post('/api/auth/password', { current: this.current || undefined, next: this.next });
      this.current = this.next = '';
      await this.auth.refresh();
      this.toast.show('Password saved');
    } catch (err) {
      this.toast.error(err);
    }
  }

  async unlink(id: string) {
    try {
      await this.api.delete(`/api/auth/identities/${id}`);
      await this.auth.refresh();
    } catch (err) {
      this.toast.error(err);
    }
  }
}
