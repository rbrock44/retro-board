import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ToastService } from '../core/toast.service';
import { Modal } from '../shared/modal';
import { RelativeTimePipe } from '../shared/relative-time.pipe';
import { DemoService, LOCK_SHOWCASE } from './demo.service';
import { TourService } from './tour.service';
import { Icon } from '../shared/icon';
import { ClickOutside } from '../shared/click-outside';

/** The strip across the top in demo mode, and the "Your Demos" panel behind it. */
@Component({
  selector: 'app-demo-banner',
  imports: [Icon, ClickOutside, FormsModule, Modal, RelativeTimePipe],
  template: `
    <div class="demo-banner" role="status">
      <span class="demo-tag">Demo</span>
      <span class="demo-text">
        <strong>{{ demo.currentName() }}</strong>
        <span class="demo-reason">
        @switch (demo.reason()) {
          @case ('no-server') { · Sample data. Change anything; it's saved in this browser only. }
          @case ('shared') { · Someone shared this demo with you. Your changes stay in this browser. }
          @case ('lock') { · {{ lockTeam }} has a password, <strong>{{ lockPassword }}</strong>, set in "another browser". Open it to see what
            your team would. Then set your own on Corn Belt Platform (History → Settings → Password): this browser can always change it, even without the old one. }
          @default { · Sample data. Your changes are saved in this browser only. }
        }
        @if (offerTour()) { New here? A one-minute tour shows you around. }
        </span>
        @if (demo.saveFailed()) { <span class="error"> Couldn't save (browser storage is full or blocked).</span> }
      </span>
      <span class="demo-actions">
        <!-- first visit: the tour offer lives here rather than in a second strip -->
        @if (offerTour()) {
          <button type="button" class="btn small primary" data-tour="tour" (click)="tour.start(); offerTour.set(false)">Take the Tour</button>
          <button type="button" class="btn small ghost hide-sm" (click)="tour.markSeen(); offerTour.set(false)">No Thanks</button>
        } @else {
          <button type="button" class="btn small primary hide-sm" data-tour="tour" (click)="tour.start()"><app-icon name="compass" /> Tour</button>
        }
        <button type="button" class="btn small hide-sm" data-tour="share" (click)="share()" [disabled]="sharing()"><app-icon name="link" /> Share</button>
        <button type="button" class="btn small ghost hide-sm" (click)="panelOpen.set(true)">Demos</button>
        <button type="button" class="btn small ghost hide-sm" (click)="reset()">Reset</button>
        <!-- phones: the rest behind ⋯, so the banner stays one line -->
        <span class="menu-wrap show-sm" (clickOutside)="moreOpen.set(false)">
          <button type="button" class="icon-btn" data-tour="share" (click)="moreOpen.set(!moreOpen())" [attr.aria-expanded]="moreOpen()"
                  aria-haspopup="menu" aria-label="Demo options"><app-icon name="ellipsis" /></button>
          @if (moreOpen()) {
            <div class="menu right" role="menu" (click)="moreOpen.set(false)">
              <p class="menu-note">{{ reasonText() }}</p>
              @if (offerTour()) { <button type="button" role="menuitem" (click)="tour.markSeen(); offerTour.set(false)">No Thanks to the Tour</button> }
              @else { <button type="button" role="menuitem" (click)="tour.start()"><app-icon name="compass" /> Tour</button> }
              <button type="button" role="menuitem" (click)="share()" [disabled]="sharing()"><app-icon name="link" /> Share</button>
              <button type="button" role="menuitem" (click)="panelOpen.set(true)">Demos</button>
              <button type="button" role="menuitem" (click)="reset()">Reset</button>
            </div>
          }
        </span>
      </span>
    </div>

    @if (panelOpen()) {
      <app-modal heading="Your Demos" [wide]="true" (closed)="panelOpen.set(false)">
        <div class="stack">
          <p class="muted">Each demo is its own set of teams and retros, saved in this browser. Share one as a link and
            whoever opens it gets their own copy to play with.</p>
          <ul class="demo-list">
            @for (e of demo.entries(); track e.id) {
              <li [class.current]="e.id === demo.currentId()">
                <input [ngModel]="e.name" (change)="rename(e.id, $any($event.target).value)" maxlength="60" [attr.aria-label]="'Name of ' + e.name">
                <span class="muted small">saved {{ e.updatedAt | ago }}</span>
                @if (e.id === demo.currentId()) { <span class="chip">open</span> }
                @else { <button type="button" class="btn small" (click)="demo.load(e.id)">Open</button> }
                <button type="button" class="btn small ghost danger" (click)="remove(e.id, e.name)" aria-label="Delete"><app-icon name="x" /></button>
              </li>
            }
          </ul>
          <form class="row" (ngSubmit)="create()">
            <input name="newName" [(ngModel)]="newName" placeholder="New demo name" maxlength="60" class="grow">
            <button type="submit" class="btn">New Demo</button>
          </form>
          @if (link()) {
            <label>Share link <input [value]="link()" readonly (focus)="$any($event.target).select()"></label>
          }
          <p class="muted small">Want the real thing? Run it with Docker: one command, see the README.</p>
        </div>
      </app-modal>
    }
  `,
})
export class DemoBanner {
  protected demo = inject(DemoService);
  protected tour = inject(TourService);
  /** Offered once per browser, until they take it or say no (not over the password showcase, which has its own story) */
  protected offerTour = signal(!this.tour.seen() && this.demo.reason() !== 'lock');
  protected lockTeam = LOCK_SHOWCASE.teamName;
  protected lockPassword = LOCK_SHOWCASE.password;
  private toast = inject(ToastService);
  protected panelOpen = signal(false);
  /** Phones: the banner's ⋯ menu */
  protected moreOpen = signal(false);
  /** What this demo is, for the phone menu (the banner itself only has room for the name) */
  protected reasonText(): string {
    switch (this.demo.reason()) {
      case 'no-server': return "Sample data. Change anything; it's saved in this browser only.";
      case 'shared': return 'Someone shared this demo with you. Your changes stay in this browser.';
      case 'lock': return this.lockTeam + ' has a password, ' + this.lockPassword + ', set in "another browser".';
      default: return 'Sample data. Your changes are saved in this browser only.';
    }
  }
  protected sharing = signal(false);
  protected link = signal('');
  protected newName = '';

  async share() {
    this.sharing.set(true);
    try {
      const { url, droppedFiles } = await this.demo.shareLink();
      this.link.set(url);
      try {
        await navigator.clipboard.writeText(url);
        this.toast.show(droppedFiles
          ? `Link copied. ${droppedFiles} large upload${droppedFiles > 1 ? 's were' : ' was'} left out to keep it short.`
          : 'Link copied. Whoever opens it gets their own copy of this demo.');
      } catch {
        this.panelOpen.set(true); // clipboard blocked: show the link to copy by hand
      }
    } catch {
      this.toast.show("This browser can't make share links", 'error');
    } finally {
      this.sharing.set(false);
    }
  }

  reset() {
    if (confirm(`Put "${this.demo.currentName()}" back to the sample data? Your changes to it will be lost.`)) this.demo.reset();
  }

  rename(id: string, name: string) {
    this.demo.rename(id, name);
  }

  remove(id: string, name: string) {
    if (confirm(`Delete the demo "${name}"?`)) this.demo.remove(id);
  }

  create() {
    this.demo.create(this.newName);
  }
}
