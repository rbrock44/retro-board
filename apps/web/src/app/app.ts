import { Component, inject, signal, HostListener } from '@angular/core';
import { NavigationStart, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { ThemeService } from './core/theme.service';
import { ToastService } from './core/toast.service';
import { Avatar } from './shared/avatar';
import { ClickOutside } from './shared/click-outside';
import { NamePrompt } from './shared/name-prompt';
import { DemoBanner } from './demo/demo-banner';
import { TourOverlay } from './demo/tour-overlay';
import { DemoService } from './demo/demo.service';
import { TeamLockService } from './core/team-lock.service';
import { TeamUnlock } from './shared/team-unlock';
import { Icon } from './shared/icon';
import { TeamPhoto } from './shared/team-photo';
import { TouchTips } from './shared/touch-tips';

@Component({
  selector: 'app-root',
  imports: [Icon, ClickOutside, RouterOutlet, RouterLink, RouterLinkActive, Avatar, NamePrompt, DemoBanner, TourOverlay, TeamUnlock, TeamPhoto],
  template: `
    <a class="skip-link" href="#main">Skip to content</a>
    @if (demo.active()) { <app-demo-banner /> }
    @if (auth.me(); as me) {
      <header class="topbar" [class.tucked]="tucked() && !menuOpen()">
        <a routerLink="/" class="brand" [attr.aria-label]="auth.siteName() + ' home'">
          <span class="brand-mark"><app-icon name="columns" /></span> <span class="brand-name">{{ auth.siteName() }}</span>
        </a>
        <nav class="topnav" aria-label="Main">
          <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">Teams</a>
          @if (auth.isAdmin()) { <a routerLink="/admin" routerLinkActive="active">Admin</a> }
          <!-- the favorite team (☆ on a team): straight to its current board -->
          @if (me.favoriteTeam; as f) {
            <a class="fav-team" [routerLink]="['/teams', f.id]" [title]="f.name + ': your favorite team'">
              <app-team-photo [team]="f" [size]="20" /><span class="fav-name">{{ f.name }}</span></a>
          }
        </nav>
        <div class="spacer"></div>
        <button type="button" class="icon-btn" (click)="toggleDark()" [attr.aria-label]="theme.isDark() ? 'Use light theme' : 'Use dark theme'"
                [title]="theme.isDark() ? 'Light theme' : 'Dark theme'">@if (theme.isDark()) { <app-icon name="sun" /> } @else { <app-icon name="moon" /> }</button>
        <div class="menu-wrap" (clickOutside)="menuOpen.set(false)">
          <button type="button" class="user-btn" (click)="menuOpen.set(!menuOpen())" [attr.aria-expanded]="menuOpen()" aria-haspopup="menu">
            <app-avatar [user]="me" [size]="28" /> <span class="hide-sm">{{ me.name }}</span>
          </button>
          @if (menuOpen()) {
            <div class="menu" role="menu" (click)="menuOpen.set(false)">
              <a role="menuitem" routerLink="/settings">Profile &amp; Theme</a>
              @if (auth.isAdmin()) { <a role="menuitem" routerLink="/admin">Instance Admin</a> }
              @else if (auth.open()) { <a role="menuitem" routerLink="/claim-admin">Claim Admin</a> }
              @if (me.guest) { <button role="menuitem" type="button" (click)="auth.switchPerson()">Switch Person</button> }
              @else { <button role="menuitem" type="button" (click)="logout()">Sign Out</button> }
            </div>
          }
        </div>
      </header>
    }
    <main id="main" tabindex="-1">
      @if (lock.locked(); as l) { <app-team-unlock [team]="l" /> }
      <div [hidden]="!!lock.locked()"><router-outlet /></div>
    </main>
    @if (auth.whoPrompt(); as w) { <app-name-prompt [mode]="w.mode" /> }
    @if (demo.active()) { <app-tour-overlay /> }
    <div class="toasts" aria-live="polite">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class.error]="t.kind === 'error'" (click)="toast.dismiss(t.id)">{{ t.text }}</div>
      }
    </div>
  `,
})
export class App {
  protected auth = inject(AuthService);
  protected theme = inject(ThemeService);
  protected toast = inject(ToastService);
  protected demo = inject(DemoService);
  protected lock = inject(TeamLockService);
  private router = inject(Router);
  protected menuOpen = signal(false);
  /** Scrolling down tucks the top bar away (phones only, in CSS); any scroll up brings it back */
  protected tucked = signal(false);
  private lastY = 0;

  @HostListener('window:scroll')
  onScroll() {
    const y = window.scrollY;
    if (Math.abs(y - this.lastY) < 8) return;
    this.tucked.set(y > this.lastY && y > 120);
    this.lastY = y;
  }

  constructor() {
    inject(TouchTips).listen();
    // a team's password prompt belongs to the page that asked for it: going elsewhere clears it
    this.router.events.subscribe(e => { if (e instanceof NavigationStart) this.lock.locked.set(null); });
    void this.auth.ensureLoaded().then(() => {
      // A share link has been read into this browser; take the (long) #demo=... off the address bar.
      if (location.hash.startsWith('#demo=')) void this.router.navigateByUrl(this.router.url.split('#')[0], { replaceUrl: true });
    });
  }

  async toggleDark() {
    this.theme.usePreset(this.theme.isDark() ? 'light' : 'dark');
    await this.auth.updateMe({ prefs: { theme: this.theme.current() } }).catch(() => {});
  }

  async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/login');
  }
}
