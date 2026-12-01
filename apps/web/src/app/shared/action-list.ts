import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { ActionItemDto, ActionProgressDto, UserDto } from '@retro/shared';
import { AuthService } from '../core/auth.service';
import { Api } from '../core/api.service';
import { ToastService } from '../core/toast.service';
import { Avatar } from './avatar';
import { Icon } from './icon';

/** Action items with inline editing, used on the team page and in the board sidebar. */
@Component({
  selector: 'app-action-list',
  imports: [Icon, FormsModule, RouterLink, Avatar],
  template: `
    @if (canEdit()) {
      <form class="row action-add" (ngSubmit)="add()">
        <input name="title" [(ngModel)]="title" placeholder="New action item…" class="grow" maxlength="300" aria-label="New action item">
        <button class="btn primary" type="submit" [disabled]="!title.trim()">Add</button>
      </form>
    }
    <ul class="action-list">
      @for (a of sorted(); track a.id) {
        <li [class.done]="a.status === 'done'">
          <!-- a round check: shows its ✓ on hover, so it reads as "mark done" before it's clicked -->
          <label class="done-check" [title]="!canEdit() ? (a.status === 'done' ? 'Done' : 'Open') : a.status === 'done' ? 'Done. Click to reopen' : 'Mark done'">
            <input type="checkbox" [checked]="a.status === 'done'" [disabled]="!canEdit()" (change)="toggle(a)"
                   [attr.aria-label]="'Mark ' + a.title + (a.status === 'done' ? ' open' : ' done')">
            <app-icon name="check" />
          </label>
          <div class="grow stack-tight">
            @if (canEdit()) {
              <input class="inline-edit" [value]="a.title" (change)="rename(a, $event)" aria-label="Action title">
              <!-- notes: more than the title holds; saved on leaving the box -->
              <textarea class="inline-edit action-notes" [rows]="noteRows(a.description)" [value]="a.description ?? ''" (change)="setDescription(a, $event)"
                        (input)="grow($any($event.target))" (focus)="grow($any($event.target))" maxlength="4000"
                        placeholder="Add notes…" aria-label="Notes"></textarea>
            } @else {
              <span>{{ a.title }}</span>
              @if (a.description) { <p class="muted small action-desc-full">{{ a.description }}</p> }
            }
            <div class="row wrap meta">
              @if (canEdit()) {
                <select [ngModel]="a.owner?.id ?? ''" (ngModelChange)="setOwner(a, $event)" aria-label="Owner">
                  <option value="">No owner</option>
                  @for (m of members(); track m.id) { <option [value]="m.id">{{ m.name }}</option> }
                </select>
                <input type="date" [value]="a.dueDate ?? ''" (change)="setDue(a, $event)" aria-label="Due date">
              } @else {
                @if (a.owner) { <span class="row"><app-avatar [user]="a.owner" [size]="18" /> {{ a.owner.name }}</span> }
                @if (a.dueDate) { <span>due {{ a.dueDate }}</span> }
              }
              @if (showBoard() && a.boardId) { <span>From <a [routerLink]="['/boards', a.boardId]">{{ a.boardTitle }}</a></span> }
              @if (overdue(a)) { <span class="tag danger">Overdue</span> }
              @if (a.status === 'done') { <span class="tag done-tag">Done</span> }
              <button type="button" class="link-btn details-toggle" (click)="toggleOpen(a.id)" [attr.aria-expanded]="isOpen(a.id)">
                {{ isOpen(a.id) ? 'Hide progress' : 'Progress' }}@if (a.progress.length && !isOpen(a.id)) { · {{ a.progress.length }} {{ a.progress.length === 1 ? 'update' : 'updates' }}}<app-icon name="chevron-down" /></button>
            </div>

            <!-- progress: what's been done and when, then done -->
            @if (isOpen(a.id)) {
              <div class="action-details stack-tight">
                @if (a.progress.length) {
                  <ol class="progress-log">
                    @for (p of a.progress; track p.id) {
                      <li>
                        <time class="progress-date" [attr.datetime]="p.doneOn">{{ day(p.doneOn) }}</time>
                        <span class="grow">{{ p.body }} @if (p.author) { <span class="muted small">· {{ p.author.name }}</span> }</span>
                        @if (canEdit() && p.author?.id === auth.me()?.id) {
                          <button type="button" class="icon-btn small" (click)="removeProgress(a, p)" [attr.aria-label]="'Remove ' + p.body" title="Remove this update"><app-icon name="x" /></button>
                        }
                      </li>
                    }
                  </ol>
                } @else {
                  <p class="muted small">Nothing logged yet.</p>
                }
                @if (canEdit()) {
                  <form class="row wrap progress-add" (ngSubmit)="addProgress(a, $any($event.target))">
                    <input type="date" name="doneOn" [value]="today()" aria-label="When it was done" required>
                    <input name="body" class="grow" placeholder="What you did…" maxlength="2000" aria-label="What was done" required>
                    <button type="submit" class="btn small">Log It</button>
                  </form>
                  @if (a.status !== 'done') {
                    <div><button type="button" class="btn primary small" (click)="toggle(a)"><app-icon name="check" /> Mark Done</button></div>
                  }
                }
              </div>
            }
          </div>
          @if (canEdit()) { <button class="icon-btn" type="button" (click)="remove(a)" [attr.aria-label]="'Delete ' + a.title"><app-icon name="trash" /></button> }
        </li>
      } @empty {
        <li class="muted">No action items.</li>
      }
    </ul>
  `,
})
export class ActionList {
  private api = inject(Api);
  private toast = inject(ToastService);
  protected auth = inject(AuthService);

  /** Items showing their details (this viewer only) */
  private open = signal<ReadonlySet<string>>(new Set());
  protected isOpen(id: string) { return this.open().has(id); }
  protected toggleOpen(id: string) {
    const next = new Set(this.open());
    if (!next.delete(id)) next.add(id);
    this.open.set(next);
  }
  /** Today in this browser's time zone, as YYYY-MM-DD */
  protected today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  protected day(iso: string) {
    return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date().getFullYear() === +iso.slice(0, 4) ? undefined : 'numeric' });
  }

  /** Saved notes show in full: one row per line (long lines wrap; typing grows it further) */
  protected noteRows(text: string | null) { return Math.min(10, Math.max(1, (text ?? '').split(/\r?\n/).length)); }

  /** The notes box grows with what's written in it */
  protected grow(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }

  setDescription(a: ActionItemDto, e: Event) {
    const description = (e.target as HTMLTextAreaElement).value.trim() || null;
    if (description !== a.description) return this.run(this.api.patch(`/api/actions/${a.id}`, { description }));
    return undefined;
  }

  async addProgress(a: ActionItemDto, form: HTMLFormElement) {
    const data = new FormData(form);
    const body = String(data.get('body') ?? '').trim();
    if (!body) return;
    if (await this.run(this.api.post(`/api/actions/${a.id}/progress`, { body, doneOn: String(data.get('doneOn') || '') || undefined }))) {
      (form.elements.namedItem('body') as HTMLInputElement).value = '';
    }
  }

  removeProgress(a: ActionItemDto, p: ActionProgressDto) {
    return this.run(this.api.delete(`/api/actions/${a.id}/progress/${p.id}`));
  }

  readonly actions = input.required<ActionItemDto[]>();
  readonly members = input<UserDto[]>([]);
  readonly teamId = input.required<string>();
  readonly boardId = input<string | null>(null);
  readonly canEdit = input(false);
  readonly showBoard = input(false);
  readonly changed = output<void>();

  protected title = '';

  /** Open before done; then soonest due first, items with no due date after them, oldest first */
  protected sorted = computed(() => [...this.actions()].sort((a, b) =>
    Number(a.status === 'done') - Number(b.status === 'done')
      || (a.dueDate && b.dueDate ? a.dueDate.localeCompare(b.dueDate) : a.dueDate ? -1 : b.dueDate ? 1 : 0)
      || a.createdAt.localeCompare(b.createdAt)));

  overdue(a: ActionItemDto) {
    return a.status === 'open' && !!a.dueDate && a.dueDate < new Date().toISOString().slice(0, 10);
  }

  private async run(p: Promise<unknown>): Promise<boolean> {
    try {
      await p;
      this.changed.emit();
      return true;
    } catch (err) {
      this.toast.error(err);
      return false;
    }
  }

  add() {
    const title = this.title.trim();
    this.title = '';
    return this.run(this.api.post(`/api/teams/${this.teamId()}/actions`, { title, boardId: this.boardId() }));
  }
  async toggle(a: ActionItemDto) {
    const done = a.status !== 'done';
    if (await this.run(this.api.patch(`/api/actions/${a.id}`, { status: done ? 'done' : 'open' }))) this.toast.show(done ? `Marked done: ${a.title}` : `Reopened: ${a.title}`);
  }
  rename(a: ActionItemDto, e: Event) {
    const title = (e.target as HTMLInputElement).value.trim();
    if (title && title !== a.title) return this.run(this.api.patch(`/api/actions/${a.id}`, { title }));
    return undefined;
  }
  setOwner(a: ActionItemDto, ownerId: string) { return this.run(this.api.patch(`/api/actions/${a.id}`, { ownerId: ownerId || null })); }
  setDue(a: ActionItemDto, e: Event) { return this.run(this.api.patch(`/api/actions/${a.id}`, { dueDate: (e.target as HTMLInputElement).value || null })); }
  remove(a: ActionItemDto) {
    if (!confirm(`Delete “${a.title}”?`)) return undefined;
    return this.run(this.api.delete(`/api/actions/${a.id}`));
  }
}
