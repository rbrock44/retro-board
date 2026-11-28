import { Component, inject, OnInit, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { MeDto } from '@retro/shared';
import { Api, errorMessage } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';

/**
 * `/rejoin#<code>`: someone's rejoin link (no-sign-in mode). Signs this browser in as them, so they're the same
 * person on their phone and their laptop. The code is in the fragment, so it never reaches a server log, and it
 * leaves the address bar straight away.
 */
@Component({
  selector: 'app-rejoin-page',
  imports: [RouterLink],
  template: `
    <div class="page narrow">
      @if (error(); as e) {
        <h1>That link doesn't work</h1>
        <p class="muted">{{ e }}. It may have been replaced with a new one: make a fresh link in Settings on a browser
          where you're already you.</p>
        <a routerLink="/">Go to your teams</a>
      } @else {
        <p class="muted" role="status">Signing you in…</p>
      }
    </div>
  `,
})
export class RejoinPage implements OnInit {
  private api = inject(Api);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(ToastService);
  protected error = signal('');

  async ngOnInit() {
    const code = decodeURIComponent(location.hash.replace(/^#/, ''));
    history.replaceState(history.state, '', location.pathname);
    if (!code) { this.error.set('The link is missing its code'); return; }
    try {
      await this.auth.ensureLoaded();
      const me = await this.api.post<MeDto>('/api/auth/rejoin', { code });
      this.auth.setMe(me);
      this.toast.show(`Welcome back, ${me.name}`);
      await this.router.navigate(['/'], { replaceUrl: true });
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
