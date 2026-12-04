import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { TeamDto } from '@retro/shared';
import { Api } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { DemoService } from '../demo/demo.service';
import { Modal } from '../shared/modal';

import { FavoriteStar } from '../shared/favorite-star';
import { TeamPhoto } from '../shared/team-photo';
import { Icon } from '../shared/icon';
@Component({
  selector: 'app-teams-page',
  imports: [Icon, RouterLink, FormsModule, Modal, TeamPhoto, FavoriteStar],
  template: `
    <div class="page">
      <div class="page-head">
        <h1>Your Teams</h1>
        <div class="spacer"></div>
        <!-- people see the teams they're on; a site admin can see every team -->
        @if (auth.isAdmin()) {
          <label class="check"><input type="checkbox" [checked]="showAll()" (change)="toggleAll()"> Show Every Team</label>
        }
        <button class="btn primary" type="button" (click)="creating.set(true)">New Team</button>
      </div>

      @if (auth.config()?.needsAdmin) {
        <!-- no sign-in, and nobody runs the site yet -->
        <p class="notice">Nobody runs this site yet. If you set it up, <a routerLink="/claim-admin">claim admin</a> with the setup
          code from the server (<code>./launch.sh admin-code</code>).</p>
      }
      @if (teams() === null) {
        <p class="muted">Loading…</p>
      } @else if (!teams()!.length) {
        <div class="empty card-surface">
          <h2>No Teams Yet</h2>
          <p>Create a team, then invite people with a link. Each team keeps its own boards, history and action items.</p>
          <button class="btn primary" type="button" (click)="creating.set(true)">Create Your First Team</button>
        </div>
      } @else {
        <ul class="grid-cards">
          @for (t of teams(); track t.id) {
            <li class="team-tile-wrap">
              @if (t.myRole) { <app-favorite-star class="tile-star" [teamId]="t.id" [name]="t.name" /> }
              <a class="team-tile card-surface" [routerLink]="['/teams', t.id]">
                <div class="team-tile-head"><app-team-photo [team]="t" [size]="44" /><h2>{{ t.name }}</h2>
                  @if (t.password.set) {
                    <span class="lock-tag" [title]="t.password.unlocked ? 'Has a password; this browser can get in' : 'Needs a password'">
                      @if (t.password.unlocked) { <app-icon name="lock-open" /> } @else { <app-icon name="lock" /> }<span class="sr-only">{{ t.password.unlocked ? 'Unlocked' : 'Needs a password' }}</span></span>
                  }</div>
                @if (t.description) { <p class="muted">{{ t.description }}</p> }
                <p class="meta">{{ t.memberCount }} {{ t.memberCount === 1 ? 'member' : 'members' }} · {{ t.myRole ?? 'not a member' }}</p>
              </a>
            </li>
          }
        </ul>
      }
    </div>

    @if (creating()) {
      <app-modal heading="New Team" (closed)="creating.set(false)">
        <form class="stack" (ngSubmit)="create()">
          <label>Name <input name="name" [(ngModel)]="name" required maxlength="80" autofocus></label>
          <label>Description <textarea name="desc" [(ngModel)]="description" maxlength="500" rows="3"></textarea></label>
          <div class="row end"><button class="btn primary" type="submit" [disabled]="!name.trim()">Create Team</button></div>
        </form>
        <!-- or bring one in whole, from a team file (another team's Team Settings > Team File) -->
        @if (auth.isAdmin()) {
        <div class="import-team stack-tight">
          <h3>Import a Team</h3>
          @if (demo.active()) {
            <p class="muted small">Importing a team isn't available in the demo: its data lives in this browser.</p>
          } @else {
            <p class="muted small">Made from a team file, downloaded from a team's Team Settings on this or another Retro Board.
              It brings every board, card, reply and action item, and its members, matched to accounts here by email.</p>
            <div class="row"><label class="btn" [class.disabled]="importing()">{{ importing() ? 'Importing…' : 'Choose Team File…' }}
              <input type="file" accept=".gz,.tgz,application/gzip" hidden [disabled]="importing()" (change)="importTeam($event)"></label></div>
          }
        </div>
        }
      </app-modal>
    }
  `,
})
export class TeamsPage {
  protected auth = inject(AuthService);
  private api = inject(Api);
  private router = inject(Router);
  private toast = inject(ToastService);
  protected demo = inject(DemoService);
  protected teams = signal<TeamDto[] | null>(null);
  protected creating = signal(false);
  protected showAll = signal(false);
  protected name = '';
  protected description = '';

  constructor() {
    void this.load();
  }

  async load() {
    this.teams.set(await this.api.get<TeamDto[]>(`/api/teams${this.showAll() ? '?all=1' : ''}`));
  }

  toggleAll() {
    this.showAll.update(v => !v);
    void this.load();
  }

  protected importing = signal(false);
  /** A new team from a team file; it opens once it's in */
  async importTeam(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.importing.set(true);
    try {
      const r = await this.api.upload<{ teamId: string; boards: number; people: number; files: number }>('/api/teams/import', file);
      this.toast.show(`Team imported: ${r.boards} ${r.boards === 1 ? 'board' : 'boards'}` + (r.people ? `, ${r.people} new ${r.people === 1 ? 'person' : 'people'}` : ''));
      await this.router.navigate(['/teams', r.teamId]);
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.importing.set(false);
    }
  }

  async create() {
    try {
      const t = await this.api.post<TeamDto>('/api/teams', { name: this.name, description: this.description });
      await this.router.navigate(['/teams', t.id]);
    } catch (err) {
      this.toast.error(err);
    }
  }
}
