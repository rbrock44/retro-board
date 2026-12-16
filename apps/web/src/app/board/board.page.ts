import { CdkDrag, CdkDragPlaceholder, CdkDropList, CdkDropListGroup, type CdkDragDrop, type CdkDragMove } from '@angular/cdk/drag-drop';
import { afterNextRender, Component, computed, DestroyRef, effect, ElementRef, inject, Injector, input, OnDestroy, signal, untracked, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import {
  CARD_STATUSES, CARD_STATUS_LABELS, COLOR_PRESETS, type CardDto, type CardStatus, type ColumnDto,
  type BoardDto, type TemplateDto, type UserDto, isCarriedOverColumn, isHexColor, readableTextOn,
} from '@retro/shared';
import { Api } from '../core/api.service';
import { themeStyle } from '../core/theme.service';
import { ToastService } from '../core/toast.service';
import { DemoService } from '../demo/demo.service';
import { AuthService } from '../core/auth.service';
import { ActionList } from '../shared/action-list';
import { Avatar } from '../shared/avatar';
import { ColorPicker } from '../shared/color-picker';
import { Modal } from '../shared/modal';
import { BoardStore, boardTabTitle, type DropSpot } from './board.store';
import { dropSpotAt } from './drop-spot';
import { TeamPhoto } from '../shared/team-photo';
import { Card } from './card';
import { Composer, type ComposerResult } from './composer';
import { ClickOutside } from '../shared/click-outside';
import { PersonDetails } from './person-details';
import { PersonShades } from '../core/person-shades.service';
import { Masonry } from './masonry';
import { Lanes } from './lanes';
import { PresenterPicker } from './presenter-picker';
import { PrivateSettings } from './private-settings';
import { Icon } from '../shared/icon';
import { AutoplayService } from '../core/autoplay.service';

/** focusColumn's value while the popup shows the action items rather than a column */
const FOCUS_ACTIONS = '__actions__';

const CARD_SIZE_KEY = 'retro.cardSize';
function readCardSize(): number {
  try { const n = Number(localStorage.getItem(CARD_SIZE_KEY)); return n >= 1 && n <= 5 ? n : 3; } catch { return 3; }
}

@Component({
  selector: 'app-board-page',
  providers: [BoardStore],
  imports: [Icon, TeamPhoto, ClickOutside, PrivateSettings,
    FormsModule, RouterLink, CdkDropListGroup, CdkDropList, CdkDrag, CdkDragPlaceholder,
    Card, Composer, Avatar, ActionList, Modal, ColorPicker, DatePipe, PersonDetails, PresenterPicker, Masonry, Lanes, NgTemplateOutlet,
  ],
  host: {
    '(document:keydown)': 'onKey($event)',
  },
  template: `
    @if (store.error(); as err) {
      <div class="page"><p class="error" role="alert">{{ err }}</p><a routerLink="/">Back to teams</a></div>
    } @else if (store.state(); as s) {
      <div class="board-root" [style]="boardStyle()">
        <header class="board-bar">
          <div class="board-title">
            <p class="crumbs board-crumbs"><app-team-photo [team]="s.team" [size]="32" /><span><a class="team-link" [routerLink]="['/teams', s.team.id, s.permissions.role === 'admin' ? 'settings' : 'boards']"
              [title]="s.permissions.role === 'admin' ? 'Team settings' : 'The team'">{{ s.team.name }}</a> · <a [routerLink]="['/teams', s.team.id, 'boards']">History</a></span></p>
            <!-- the title and its tags: part of the row above on wide screens; its own line under the team and faces on phones -->
            <div class="board-title-line">
            @if (editingTitle()) {
              <input class="title-edit" [value]="s.board.title" (change)="rename($event)" (blur)="editingTitle.set(false)"
                     (keydown.enter)="$any($event.target).blur()" autofocus aria-label="Board title">
            } @else {
              <h1 (dblclick)="editingTitle.set(perm().canFacilitate)">{{ s.board.title }}</h1>
            }
            <span class="status" [attr.data-status]="s.board.status">{{ s.board.status }}</span>
            @if (s.board.status === 'open') { <span class="board-since">Started {{ s.board.createdAt | date: 'MMM d' }}</span> }
            @if (s.board.private) { <span class="tag" title="Hidden from the team: only its link opens it"><app-icon name="eye-off" /> private</span> }
            @if (s.board.settings.locked) { <span class="tag" title="Only facilitators can add or edit cards; voting still works"><app-icon name="lock" /> locked</span> }
            @if (!store.connected()) { <span class="tag danger" title="Reconnecting for live updates">offline</span> }
            </div>
          </div>
          <div class="spacer"></div>
          @if (auth.on('presence')) {
            <div class="presence-wrap">
              <div class="presence" role="group" aria-label="People here now">
                <!-- each face opens that person's details, like a name on a card; an eye marks viewers, who can only watch -->
                @for (u of store.presence().slice(0, 8); track u.id) {
                  <button type="button" class="person-btn" [class.watching]="store.watching().has(u.id)" (click)="store.personOpen.set(u)"
                        [attr.aria-label]="'About ' + u.name + (store.watching().has(u.id) ? ', watching' : '')"
                        [title]="u.name + (store.watching().has(u.id) ? ' (watching: no cards here yet)' : '')"><app-avatar [user]="u" [size]="26" />@if (store.watching().has(u.id)) { <span class="watch-badge"><app-icon name="eye" /></span> }</button>
                }
                @if (store.presence().length > 8) { <span class="more">+{{ store.presence().length - 8 }}</span> }
                <!-- wrote cards here but aren't on the board now: dimmed, after a divider -->
                @if (store.away().length) {
                  <span class="away-faces" role="group" aria-label="Wrote cards, not here">
                    @for (a of store.away().slice(0, 6); track a.user.id) {
                      <button type="button" class="person-btn away" (click)="store.personOpen.set(a.user)"
                              [attr.aria-label]="'About ' + a.user.name + ', ' + a.cards + (a.cards === 1 ? ' card' : ' cards') + ', not here'"
                              [title]="a.user.name + ': ' + a.cards + (a.cards === 1 ? ' card' : ' cards') + ', not here'"><app-avatar [user]="a.user" [size]="26" /></button>
                    }
                    @if (store.away().length > 6) { <span class="more">+{{ store.away().length - 6 }}</span> }
                  </span>
                }
              </div>
              @if (store.presence().length) {
                <span class="presence-count">{{ store.presence().length }} here@if (store.watching().size) { · {{ store.watching().size }} watching }@if (store.away().length) { · {{ store.away().length }} not here }</span>
              }
            </div>
          }
        </header>

        @if (s.board.status !== 'open') {
          <div class="history-note no-print" role="note">
            <span><app-icon name="history" /> This board is in the team's history{{ s.board.closedAt ? ', archived ' + (s.board.closedAt | date: 'mediumDate') : '' }}. It's read-only.</span>
            <a class="btn small" [routerLink]="['/teams', s.team.id]">Go to the Current Board</a>
            <a class="btn small ghost" [routerLink]="['/teams', s.team.id, 'boards']">All Past Boards</a>
          </div>
        }

        <div class="board-tools no-print" [class.filters-open]="filtersOpen()">
          <!-- phones: Show and Sort fold behind this, with a dot while either is changed -->
          @let filtered = store.statusFilter() !== 'all' || store.sortChoice() !== 'position';
          <button type="button" class="icon-btn filter-toggle" (click)="filtersOpen.set(!filtersOpen())" [attr.aria-expanded]="filtersOpen()"
                  [attr.aria-label]="filtered ? 'Show and sort (changed)' : 'Show and sort'" title="Show and sort">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
            @if (filtered) { <span class="filter-dot" aria-hidden="true"></span> }
          </button>
          <ng-container *ngTemplateOutlet="viewControls" />
          <!-- pick who presents next, for teams that go over the board without the full-screen view -->
          <span class="pick-presenter">
            <button type="button" class="icon-btn" (click)="pickerOpen.set(true)" [disabled]="!canPick()"
                    aria-label="Pick who presents next" [title]="canPick() ? 'Pick someone at random to present next' : pickHint">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
                <path d="M17 4.5h4.5V9M21.5 4.5l-5 5M17 14.5h4.5V19M21.5 19l-3-3" /></svg>
            </button>
            @if (presenter(); as p) {
              @if (p.columnId === null) {
                <span class="presenter-chip" title="Presenting next"><app-avatar [user]="p.user" [size]="22" /> {{ p.user.name }}
                  <button type="button" class="chip-x" (click)="presenter.set(null)" aria-label="Clear who's presenting" title="Clear"><app-icon name="x" /></button></span>
              }
            }
          </span>
          @if (auth.on('replies')) {
            <!-- every reply thread on the board at once -->
            <!-- one button: opens every thread, or closes them all once they're all open -->
            <span class="reply-all">
              @let allOpen = boardReplyIds().length > 0 && !closedReplyIds().length;
              <button type="button" class="icon-btn" (click)="setAllReplies(!allOpen)" [disabled]="!boardReplyIds().length"
                      [attr.aria-label]="allOpen ? 'Close all replies on the board' : 'Open all replies on the board'"
                      [title]="!boardReplyIds().length ? 'No replies on this board yet' : allOpen ? 'Close all replies (every column)' : 'Open all replies (every column)'">
                @if (allOpen) {
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 11l5-5 5 5M7 18l5-5 5 5" /></svg>
                } @else {
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 6l5 5 5-5M7 13l5 5 5-5" /></svg>
                }
              </button>
            </span>
          }
          @if (auth.on('gifs')) {
            <!-- GIFs play on their own, or sit still until hovered (saved with the person) -->
            <button type="button" class="icon-btn autoplay-toggle" (click)="autoplay.set(!autoplay.on())" [attr.aria-pressed]="!autoplay.on()"
                    [attr.aria-label]="autoplay.on() ? 'Pause GIFs' : 'Play GIFs'"
                    [title]="autoplay.on() ? 'Pause GIFs: they sit still until you hover one' : 'Play GIFs on their own'">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="3" />
                @if (autoplay.on()) { <path d="M10 9.5v5M14 9.5v5" /> } @else { <path d="M10 9l5 3-5 3z" /> }</svg>
            </button>
          }
          <div class="spacer"></div>
          @if (auth.on('actions')) {
            <button type="button" class="btn ghost hide-sm" data-tour="actions" (click)="toggleActions($any($event.currentTarget))" [attr.aria-expanded]="sidebar()">
              <svg class="actions-glyph" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path d="M4 6.5l1.6 1.6L8.5 5M4 12.5l1.6 1.6 2.9-3.1M4 18.5l1.6 1.6 2.9-3.1M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5" /></svg>
              Action Items ({{ store.openActions().length }})
            </button>
          }
          @if (s.board.status !== 'open' && auth.on('export') && s.permissions.role === 'admin') {
          <span class="menu-wrap" (clickOutside)="exportOpen.set(false)">
            <button type="button" class="btn ghost" (click)="exportOpen.set(!exportOpen())" [attr.aria-expanded]="exportOpen()">Export</button>
            @if (exportOpen()) {
              <div class="menu right" role="menu" (click)="exportOpen.set(false)">
                <a role="menuitem" [href]="'/api/boards/' + s.board.id + '/export?format=md'" download (click)="exportDemo($event, 'md')">Markdown (.md)</a>
                <a role="menuitem" [href]="'/api/boards/' + s.board.id + '/export?format=csv'" download (click)="exportDemo($event, 'csv')">Spreadsheet (.csv)</a>
                <button type="button" role="menuitem" (click)="print()">Print / PDF</button>
              </div>
            }
          </span>
          }
          @if (perm().canFacilitate && s.board.status === 'open') {
            <button type="button" class="btn primary hide-sm" data-tour="archive" (click)="openArchive()" title="Move this board to the history and start a fresh one"><app-icon name="archive" /><span>Archive<span class="hide-sm"> Board</span></span></button>
          }
          @if (perm().canFacilitate) { <button type="button" class="btn hide-sm" data-tour="board-settings" (click)="openSettings()"><app-icon name="settings" /><span><span class="hide-sm">Board </span>Settings</span></button> }
          <!-- phones: Action Items (with the number still open), Archive and Settings as icons at the right end, so the
               tools fit on one line (press and hold names them) -->
          <span class="tool-icons show-sm">
            @if (auth.on('actions')) {
              <button type="button" class="icon-btn tool-icon" data-tour="actions" (click)="toggleActions($any($event.currentTarget))" [attr.aria-expanded]="sidebar()"
                      [attr.aria-label]="'Action Items, ' + store.openActions().length + ' open'" data-tip="Action Items">
                <app-icon name="list-checks" />
                @if (store.openActions().length) { <span class="tool-badge" aria-hidden="true">{{ store.openActions().length }}</span> }
              </button>
            }
            @if (perm().canFacilitate) {
              @if (s.board.status === 'open') {
                <button type="button" class="icon-btn tool-icon" data-tour="archive" (click)="openArchive()" aria-label="Archive Board" data-tip="Archive Board"><app-icon name="archive" /></button>
              }
              <button type="button" class="icon-btn tool-icon" data-tour="board-settings" (click)="openSettings()" aria-label="Board Settings" data-tip="Board Settings"><app-icon name="settings" /></button>
            }
          </span>
        </div>

        @if (store.arrangeMode()) {
          <div class="arrange-strip no-print" role="status">
            <span class="am-icon"><app-icon name="move" /></span>
            <span><strong>Arrange Mode is on.</strong> Drag cards to move them.
              @if (auth.on('groups')) { Drop on the middle of a card or group to group them, or on its top or bottom edge to place it there. }
              @else { Drop on the top or bottom half of a card to place it there. }</span>
            <button type="button" class="btn small primary" (click)="store.arrangeMode.set(false)">Done</button>
          </div>
        }
        @if (store.pickingGroupFor()) {
          <div class="banner" role="status">Click a card to create a group with it, or a group to add to it. <button type="button" class="link-btn" (click)="store.pickingGroupFor.set(null)">Cancel</button></div>
        }
        @if (s.board.status !== 'open') {
          <div class="banner" role="status">This board is {{ s.board.status }} and read-only.
            @if (perm().canFacilitate) { <button type="button" class="link-btn" (click)="store.updateBoard({ status: 'open' })">Reopen</button> }</div>
        }

        @if (s.columns.length > 1) {
          <!-- Phones show one column at a time: these tabs say which, and jump to the others -->
          <nav class="col-jump no-print" #colJump aria-label="Columns">
            @for (col of s.columns; track col.id) {
              <button type="button" [style.--col]="col.color" [class.active]="(activeColumn() ?? s.columns[0].id) === col.id"
                      [attr.aria-current]="(activeColumn() ?? s.columns[0].id) === col.id ? 'true' : null" [attr.data-jump-id]="col.id"
                      (click)="jumpToColumn(col.id)">{{ col.title }} <span class="n">{{ (store.columnCards().get(col.id) ?? []).length }}</span></button>
            }
          </nav>
        }

        <div class="board-body">
          <div class="columns" #columnsEl [style.--card-min.px]="cardSizes[cardSize() - 1].min" [style.--card-zoom]="cardSizes[cardSize() - 1].zoom"
               [class.arrange-mode]="store.arrangeMode()" [class.cards-by-column]="byColumn()" cdkDropListGroup (scroll)="onColumnsScroll()">
            @for (col of s.columns; track col.id) {
              <section class="column" [style.--col]="col.color" [attr.aria-label]="col.title" [attr.data-col-id]="col.id">
                <header class="column-head">
                  <span class="col-bar"></span>
                  <h2>{{ col.title }}</h2>
                  <span class="count">{{ (store.columnCards().get(col.id) ?? []).length }}</span>
                  <div class="spacer"></div>
                  @if (perm().canArrange) {
                    <button type="button" class="icon-btn small no-print arrange-toggle hide-sm" [class.on]="store.arrangeMode()"
                            [attr.aria-pressed]="store.arrangeMode()" aria-label="Arrange Mode" (click)="store.arrangeMode.set(!store.arrangeMode())"
                            [title]="store.arrangeMode() ? 'Arrange Mode is on. Click to lock the cards again (A)' : 'Arrange Mode: drag cards to move' + (auth.on('groups') ? ' or group' : '') + ' them (A)'"><app-icon name="move" /></button>
                  }
                  @if (auth.on('replies')) {
                    @let colIds = colReplyIds(col.id);
                    @let colOpen = repliesOpen(colIds);
                    <button type="button" class="icon-btn small no-print hide-sm" (click)="store.setReplies(colIds, !colOpen)" [disabled]="!colIds.length"
                            [attr.aria-label]="(colOpen ? 'Close replies in ' : 'Open replies in ') + col.title"
                            [title]="!colIds.length ? 'No replies in this column yet' : colOpen ? 'Close replies in just this column' : 'Open replies in just this column'">
                      @if (colOpen) {
                        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 11l5-5 5 5M7 18l5-5 5 5" /></svg>
                      } @else {
                        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 6l5 5 5-5M7 13l5 5 5-5" /></svg>
                      }
                    </button>
                  }
                  <button type="button" class="icon-btn small no-print hide-sm" (click)="focusColumn.set(col.id)"
                          [attr.aria-label]="'Focus on ' + col.title" title="Focus on this column (full screen)"><app-icon name="maximize" /></button>
                  @if (perm().canFacilitate) {
                    <button type="button" class="icon-btn small no-print hide-sm" (click)="editColumn(col)" [attr.aria-label]="'Edit column ' + col.title"><app-icon name="pencil" /></button>
                  }
                  <!-- phones: the three buttons above, named, in one menu -->
                  <span class="menu-wrap show-sm no-print" (clickOutside)="colMenu() === col.id && colMenu.set(null)">
                    <button type="button" class="icon-btn small" (click)="colMenu.set(colMenu() === col.id ? null : col.id)"
                            [attr.aria-expanded]="colMenu() === col.id" aria-haspopup="menu" [attr.aria-label]="col.title + ' options'"><app-icon name="ellipsis" /></button>
                    @if (colMenu() === col.id) {
                      <div class="menu right" role="menu" (click)="colMenu.set(null)">
                        <span class="menu-label">{{ col.title }}</span>
                        @if (perm().canArrange) {
                          <button type="button" role="menuitem" (click)="store.arrangeMode.set(!store.arrangeMode())"><app-icon name="move" />
                            {{ store.arrangeMode() ? 'Lock the Cards Again' : 'Arrange Cards' }}</button>
                        }
                        @if (auth.on('replies') && colReplyIds(col.id).length) {
                          @let colOpen = repliesOpen(colReplyIds(col.id));
                          <button type="button" role="menuitem" (click)="store.setReplies(colReplyIds(col.id), !colOpen)">
                            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="colOpen ? 'M7 11l5-5 5 5M7 18l5-5 5 5' : 'M7 6l5 5 5-5M7 13l5 5 5-5'" /></svg>
                            {{ colOpen ? 'Close Replies in This Column' : 'Open Replies in This Column' }}</button>
                        }
                        <button type="button" role="menuitem" (click)="focusColumn.set(col.id)"><app-icon name="maximize" /> Full Screen</button>
                        @if (perm().canFacilitate) {
                          <button type="button" role="menuitem" (click)="editColumn(col)"><app-icon name="pencil" /> Edit Column</button>
                        }
                      </div>
                    }
                  </span>
                  @if (perm().canWrite && composerStyle() === 'button') {
                    <button type="button" class="icon-btn small no-print add-card-btn" [class.on]="composing() === col.id"
                            [attr.aria-expanded]="composing() === col.id" (click)="toggleComposer(col.id)"
                            [attr.aria-label]="'Add a card to ' + col.title" title="Add a card (N)"><app-icon name="plus" /></button>
                  }
                </header>
                @if (col.description) { <p class="col-desc">{{ col.description }}</p> }

                @if (perm().canWrite) {
                  <!-- the add-card box: always open, a one-line bar, or behind ＋ in the header (Settings > Board) -->
                  <div class="no-print">
                    @if (composerStyle() === 'full' || composing() === col.id) {
                      <app-composer [boardId]="s.board.id" [allowAnonymous]="s.board.settings.allowAnonymous"
                                    [cancellable]="composerStyle() !== 'full'" [autofocus]="composerStyle() !== 'full'"
                                    (submitted)="add(col.id, $event)" (typed)="store.sendTyping(col.id)" (cancelled)="composing.set(null)" />
                    } @else if (composerStyle() === 'compact') {
                      <button type="button" class="add-card-bar" (click)="composing.set(col.id)" title="Add a card (N)"><app-icon name="plus" /> Add a card</button>
                    }
                  </div>
                }
                @if (auth.on('presence') && store.typingIn(col.id).length) {
                  <p class="typing">{{ store.typingIn(col.id).join(', ') }} typing…</p>
                }

                <div class="card-list" appMasonry cdkDropList [cdkDropListData]="col.id" [id]="'col-' + col.id" [cdkDropListEnterPredicate]="columnTakes"
                     [cdkDropListSortingDisabled]="true" (cdkDropListDropped)="drop($event)">
                  @for (card of store.columnCards().get(col.id) ?? []; track card.id) {
                    <div cdkDrag [cdkDragData]="card" [cdkDragDisabled]="!perm().canArrange || !store.arrangeMode()" class="drag-wrap"
                         [attr.data-wrap-id]="card.id" [class.drop-before]="spotAt(card.id, 'before')" [class.drop-after]="spotAt(card.id, 'after')"
                         (cdkDragMoved)="dragMoved($event)" (cdkDragEnded)="store.dropSpot.set(null)">
                      <app-card [card]="card" [boardId]="s.board.id" />
                      <div *cdkDragPlaceholder class="drag-placeholder"></div>
                    </div>
                  } @empty {
                    <p class="empty-col">No cards yet</p>
                  }
                </div>
              </section>
            }
            @if (perm().canFacilitate || auth.on('actions')) {
              <div class="side-rail no-print">
                @if (perm().canFacilitate) {
                  <button type="button" class="add-column" (click)="newColumn()" aria-label="Add Column" data-tip="Add Column"><app-icon name="plus" /></button>
                }
                @if (auth.on('actions')) {
                  <!-- Action Items, with the number still open; the popup grows out of this button and shrinks back into it -->
                  <button type="button" class="add-column actions-btn" [class.on]="sidebar()" (click)="toggleActions($any($event.currentTarget))"
                          [attr.aria-label]="'Action Items, ' + store.openActions().length + ' open'" [attr.aria-expanded]="sidebar()" data-tip="Action Items">
                    <!-- the same checklist as full screen's Action Items button -->
                    <svg class="actions-glyph" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                      <path d="M4 6.5l1.6 1.6L8.5 5M4 12.5l1.6 1.6 2.9-3.1M4 18.5l1.6 1.6 2.9-3.1M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5" /></svg>
                    @if (store.openActions().length) { <span class="badge" aria-hidden="true">{{ store.openActions().length }}</span> }
                  </button>
                }
              </div>
            }
          </div>

          @if (sidebar() && auth.on('actions')) {
            <aside #actionsPanel class="sidebar card-surface" aria-label="Action Items" (keydown.escape)="closeActions()">
              <!-- a set width inside, so nothing rewraps while the column widens or folds -->
              <div class="sidebar-inner">
                <div class="row"><h2>Action Items</h2><div class="spacer"></div>
                  <button type="button" class="icon-btn" (click)="closeActions()" aria-label="Close action items"><app-icon name="x" /></button></div>
                <p class="muted small">Open items from every retro in this team, plus the ones made here.</p>
                <app-action-list [actions]="store.boardActions()" [members]="s.members" [teamId]="s.team.id" [boardId]="s.board.id"
                                 [canEdit]="perm().canVote" [showBoard]="true" />
              </div>
            </aside>
          }
        </div>

        <!-- phones: add a card to the column in view, from where the thumb already is -->
        @if (perm().canWrite && s.board.status === 'open' && !sidebar()) {
          @let fabCol = fabColumn();
          @if (fabCol && composing() !== fabCol.id) {
            <button type="button" class="fab no-print" (click)="addFromFab(fabCol.id)" [style.--col]="fabCol.color" [style.--fab-ink]="ink(fabCol.color)"
                    [attr.aria-label]="'Add a card to ' + fabCol.title"><app-icon name="plus" /></button>
          }
        }
      </div>

      @if (focused() || focusOnActions()) {
        <!-- one column as a big popup, for going over it together. ‹ › (or the arrow keys) step through the columns,
             then the action items; clicking the dimmed margin around it closes it -->
        <div class="column-focus-backdrop" (click)="closeFocusFromBackdrop($event)">
        <div class="column-focus" role="dialog" aria-modal="true" [attr.aria-label]="focused()?.col?.title ?? 'Action Items'"
             [style.--col]="focused()?.col?.color ?? 'var(--accent)'">
          <header class="focus-head">
            <span class="col-bar"></span>
            <!-- left: the people side of going over a column: open or close every thread, pick who leads it, who's here -->
            <div class="focus-tools no-print">
              @if (focused(); as fc) {
                @if (auth.on('replies')) {
                  <button type="button" class="icon-btn" (click)="toggleFocusReplies()" [disabled]="!focusReplyIds().length"
                          [attr.aria-pressed]="focusRepliesOpen()"
                          [attr.aria-label]="focusRepliesOpen() ? 'Close replies in this column' : 'Open replies in this column'"
                          [title]="!focusReplyIds().length ? 'No replies in this column yet' : focusRepliesOpen() ? 'Close replies in just this column' : 'Open replies in just this column'">
                    @if (focusRepliesOpen()) {
                      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 11l5-5 5 5M7 18l5-5 5 5" /></svg>
                    } @else {
                      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 6l5 5 5-5M7 13l5 5 5-5" /></svg>
                    }
                  </button>
                }
                <button type="button" class="icon-btn" (click)="pickerOpen.set(true)" [disabled]="!canPick()"
                        aria-label="Pick someone to go over this column" [title]="canPick() ? 'Pick someone at random to go over this column' : pickHint">
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                    <circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" />
                    <path d="M17 4.5h4.5V9M21.5 4.5l-5 5M17 14.5h4.5V19M21.5 19l-3-3" /></svg>
                </button>
                <!-- minimized cards (the squares on the left) all come back at once; minimizing is one card at a time -->
                <button type="button" class="icon-btn restore-all" (click)="restoreAll()" [disabled]="!miniCards().length"
                        [attr.aria-label]="'Show all minimized cards (' + miniCards().length + ')'"
                        [title]="miniCards().length ? 'Show all ' + miniCards().length + ' minimized cards' : 'No cards minimized'">
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
                  @if (miniCards().length) { <span class="tool-badge" aria-hidden="true">{{ miniCards().length }}</span> }
                </button>
                @if (presenter(); as p) {
                  @if (p.columnId === fc.col.id) {
                    <span class="presenter-chip" title="Going over this column"><app-avatar [user]="p.user" [size]="22" /> {{ p.user.name }}</span>
                  }
                }
              }
              @if (auth.on('presence') && store.presence().length) {
                <div class="presence focus-presence" role="group" [attr.aria-label]="store.presence().length + ' here now'">
                  @for (u of store.presence().slice(0, 6); track u.id) {
                    <button type="button" class="person-btn" [class.watching]="store.watching().has(u.id)" (click)="store.personOpen.set(u)"
                        [attr.aria-label]="'About ' + u.name + (store.watching().has(u.id) ? ', watching' : '')"
                        [title]="u.name + (store.watching().has(u.id) ? ' (watching: no cards here yet)' : '')"><app-avatar [user]="u" [size]="26" /></button>
                  }
                  @if (store.presence().length > 6) { <span class="more">+{{ store.presence().length - 6 }}</span> }
                  @if (store.away().length) {
                    <span class="away-faces" role="group" aria-label="Wrote cards, not here">
                      @for (a of store.away().slice(0, 4); track a.user.id) {
                        <button type="button" class="person-btn away" (click)="store.personOpen.set(a.user)"
                                [attr.aria-label]="'About ' + a.user.name + ', ' + a.cards + (a.cards === 1 ? ' card' : ' cards') + ', not here'"
                                [title]="a.user.name + ': ' + a.cards + (a.cards === 1 ? ' card' : ' cards') + ', not here'"><app-avatar [user]="a.user" [size]="26" /></button>
                      }
                      @if (store.away().length > 4) { <span class="more">+{{ store.away().length - 4 }}</span> }
                    </span>
                  }
                </div>
              }
            </div>
            <!-- title centered; SVG icons rather than glyphs, which sit off-center in most fonts -->
            <div class="focus-title">
              @if (focused(); as fc) { <h2>{{ fc.col.title }}</h2><span class="count">{{ fc.cards.length }}</span> }
              @else { <h2>Action Items</h2><span class="count">{{ store.openActions().length }}</span> }
            </div>
            <!-- right: Show, Sort and card size, then the arrows and close, all on the title's line -->
            <div class="focus-right">
            @if (focused()) {
              <div class="focus-view no-print"><ng-container *ngTemplateOutlet="viewControls" /></div>
            }
            <div class="focus-nav">
              @if (auth.on('actions')) {
                <button type="button" class="icon-btn focus-actions-btn" [class.on]="focusOnActions()" (click)="toggleActionsFocus()"
                        [attr.aria-pressed]="focusOnActions()" [attr.aria-label]="focusOnActions() ? 'Back to the column' : 'Action items, full screen'"
                        [title]="focusOnActions() ? 'Back to the column' : 'Action items, full screen'">
                  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                    <path d="M4 6.5l1.6 1.6L8.5 5M4 12.5l1.6 1.6 2.9-3.1M4 18.5l1.6 1.6 2.9-3.1M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5" /></svg>
                </button>
              }
              <button type="button" class="icon-btn" (click)="stepFocus(-1)" [disabled]="focusIndex() === 0" aria-label="Previous" title="Previous (←)">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
              <span class="muted small">{{ focusIndex() + 1 }} / {{ focusSteps() }}</span>
              <button type="button" class="icon-btn" (click)="stepFocus(1)" [disabled]="focusIndex() === focusSteps() - 1" aria-label="Next" title="Next (→)">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>
              <button type="button" class="icon-btn" (click)="focusColumn.set(null)" aria-label="Close" title="Close (Esc)">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
            </div>
            </div>
          </header>
          <div class="focus-body">
            @if (focused(); as fc) {
              @if (fc.col.description) { <p class="col-desc">{{ fc.col.description }}</p> }
              <div class="focus-main">
              <!-- minimized cards: small squares (like Add column and Action Items on the board); a click brings one back.
                   The rail keeps its room even when empty, so the first square doesn't narrow the cards and reflow them -->
              <div class="mini-rail no-print" [class.no-minis]="!miniCards().length" [attr.aria-hidden]="miniCards().length ? null : true" role="group" aria-label="Minimized cards">
                  @for (card of miniCards(); track card.id) {
                    <button type="button" class="add-column mini-card" (click)="restoreCard(card.id)"
                            [attr.aria-label]="'Show card: ' + snippet(card.body)" [attr.data-tip]="snippet(card.body)">
                      @if (card.author) { <app-avatar [user]="card.author" [size]="24" /> } @else { ? }
                    </button>
                  }
              </div>
              <!-- cards keep their lane: minimizing one closes the gap in its own lane and leaves the others as they were -->
              <div class="focus-cards" [appLanes]="focusCardMin()" (lanes)="focusLaneCount.set($event)" [style.--card-zoom]="cardSizes[cardSize() - 1].zoom">
                @if (!fc.cards.length) {
                  <p class="empty-col">No cards yet</p>
                } @else if (miniCards().length === fc.cards.length) {
                  <p class="empty-col">Every card is minimized. Click a square on the left, or Show All, to bring them back.</p>
                } @else {
                  @for (lane of focusLanes(); track $index) {
                    <div class="focus-lane">
                      @for (card of lane; track card.id) {
                        @if (!minimized().has(card.id)) {
                          <div class="focus-card">
                            <app-card [card]="card" [boardId]="s.board.id" [compactReply]="true" [minimizable]="true" (minimize)="minimizeCard(card.id)" />
                          </div>
                        }
                      }
                    </div>
                  }
                }
              </div>
              </div>
            } @else {
              <div class="focus-actions">
                <p class="muted">Open items from every retro in this team, plus the ones made here.</p>
                <app-action-list [actions]="store.boardActions()" [members]="s.members" [teamId]="s.team.id" [boardId]="s.board.id"
                                 [canEdit]="perm().canVote" [showBoard]="true" />
              </div>
            }
          </div>
        </div>
        </div>
      }

      <!-- Show, Sort and card size: in the board's tools and, for going over a column, in full screen's header too -->
      <ng-template #viewControls>
      <label class="filter-field">Show
        <select [ngModel]="store.statusFilter()" (ngModelChange)="store.statusFilter.set($event)">
          <option value="all">All Cards</option>
          @for (st of statuses; track st) { @if (st !== 'carry_over' || auth.on('carryOver')) { <option [value]="st">{{ labels[st] }}</option> } }
        </select>
      </label>
      <label class="filter-field">Sort
        <select [ngModel]="store.sortChoice()" (ngModelChange)="store.setSort($event)">
          <!-- the board's own order, named for what it is; Custom once anyone rearranges cards -->
          <option value="position">{{ arrangementLabel() }}</option>
          @if (store.arrangement() !== 'oldest') { <option value="oldest">Oldest First</option> }
          @if (store.arrangement() !== 'newest') { <option value="newest">Newest First</option> }
          @if (auth.on('likes')) { <option value="likes">Most Liked</option> }
        </select>
      </label>
      <!-- this viewer's card size: bigger cards read easier; on a wide screen smaller ones sit two or three to a row -->
      <label class="filter-field card-size hide-sm" title="Card size (just for you)">
        <span class="sr-only">Card size</span>
        <span class="size-glyph small" aria-hidden="true">A</span>
        <input type="range" min="1" max="5" step="1" [value]="cardSize()" (input)="setCardSize(+$any($event.target).value)"
               aria-label="Card size" [attr.aria-valuetext]="cardSizeNames[cardSize() - 1]">
        <span class="size-glyph large" aria-hidden="true">A</span>
      </label>
      </ng-template>

      @if (store.personOpen(); as person) {
        <app-person-details [user]="person" (closed)="store.personOpen.set(null)" />
      }

      @if (pickerOpen()) {
        <!-- from a full-screen column: who goes over it; from the board's tools: who presents next -->
        <app-presenter-picker [columnTitle]="focused()?.col?.title ?? null" (picked)="presenter.set({ columnId: focused()?.col?.id ?? null, user: $event })"
                              (closed)="pickerOpen.set(false)" />
      }

      @if (columnEdit(); as ce) {
        <app-modal [heading]="columnDelete() ? 'Delete “' + ce.title + '”' : ce.id ? 'Edit Column' : 'New Column'" (closed)="closeColumnEdit()">
          @if (columnDelete(); as cd) {
            <!-- A column with cards: keep them by moving them, or delete them with it -->
            <form class="stack" (ngSubmit)="confirmDeleteColumn()">
              <p class="delete-col-ask">This column has {{ cd.count }} {{ cd.count === 1 ? 'card' : 'cards' }}. What should happen to {{ cd.count === 1 ? 'it' : 'them' }}?</p>
              <fieldset class="radio-group delete-col-choice">
                <legend class="sr-only">Cards in this column</legend>
                @if (cd.others.length) {
                  <label class="check"><input type="radio" name="fate" value="move" [(ngModel)]="cd.fate"> Move them to
                    <select name="moveTo" [(ngModel)]="cd.moveTo" (focus)="cd.fate = 'move'" aria-label="Column to move the cards to">
                      @for (o of cd.others; track o.id) { <option [value]="o.id">{{ o.title }}</option> }
                    </select></label>
                  <p class="muted small choice-note">Groups, likes, reactions and replies come along.</p>
                }
                <label class="check danger-text"><input type="radio" name="fate" value="delete" [(ngModel)]="cd.fate"> Delete them for good</label>
              </fieldset>
              <div class="row wrap">
                <button type="button" class="btn ghost" (click)="columnDelete.set(null)">Back</button>
                <div class="spacer"></div>
                <button type="submit" class="btn danger">{{ cd.fate === 'move' ? 'Move Cards and Delete Column' : 'Delete Column and Cards' }}</button>
              </div>
            </form>
          } @else {
          <form class="stack" (ngSubmit)="saveColumn()">
            <label>Title <input name="title" [(ngModel)]="ce.title" required maxlength="80" autofocus></label>
            <label>Description <input name="desc" [(ngModel)]="ce.description" maxlength="300" placeholder="Optional prompt shown under the title"></label>
            <div><span class="token-label">Color</span><app-color-picker [(value)]="ce.color" label="Column color" /></div>
            <div class="row wrap">
              @if (ce.id) {
                <button type="button" class="btn ghost" (click)="shiftColumn(-1)">← Move Left</button>
                <button type="button" class="btn ghost" (click)="shiftColumn(1)">Move Right →</button>
                <button type="button" class="btn ghost danger" (click)="deleteColumn()">Delete Column</button>
              }
              <div class="spacer"></div>
              <button type="submit" class="btn primary" [disabled]="!ce.title.trim()">Save</button>
            </div>
          </form>
          }
        </app-modal>
      }

      @if (archiveOpen()) {
        <app-modal heading="Archive Board" (closed)="archiveOpen.set(false)">
          <form class="stack" (ngSubmit)="archiveBoard()">
            <p>This board moves to the team's history, kept exactly as it is now, and a fresh board takes its place, with the
              columns set in Team Settings (Columns for new boards), or these same columns if the team hasn't picked any.
              You can open, read and export it from History any time.</p>
            @if (!s.board.private) {
              <label class="check"><input type="checkbox" name="keepColumns" [(ngModel)]="keepColumns">
                Keep this board's columns on the fresh board</label>
            }
            <label>Name (optional)
              <input name="archiveName" [(ngModel)]="archiveName" maxlength="80" placeholder="e.g. Sprint 42" autofocus>
            </label>
            <p class="muted">Filed as <strong>{{ today }}{{ archiveName.trim() ? ' · ' + archiveName.trim() : '' }}</strong></p>
            <p class="muted">
              @if (carryCount()) { {{ carryCount() }} card{{ carryCount() === 1 ? '' : 's' }} marked <em>Carry Over</em> will move to the fresh board. }
              @else { No cards are marked <em>Carry Over</em>, so the fresh board starts empty. }
              Open action items show on it too.
            </p>
            <div class="row end">
              <button type="button" class="btn ghost" (click)="archiveOpen.set(false)">Cancel</button>
              <button type="submit" class="btn primary" [disabled]="archiving()">Archive and Start Fresh</button>
            </div>
          </form>
        </app-modal>
      }
      @if (settingsOpen()) {
        <app-modal heading="Board Settings" [wide]="true" (closed)="settingsOpen.set(false)">
          <div class="stack">
            <h3 class="settings-head">This Board</h3>
            <dl class="settings-grid">
              @if (auth.on('anonymous')) {
                <dt>Anonymous cards</dt><dd>{{ s.board.settings.allowAnonymous ? 'Allowed' : 'Off' }}</dd>
              }
              <dt>Lock</dt><dd>{{ s.board.settings.locked ? 'Locked: no new or edited cards' : 'Open' }}</dd>
              <dt>Colors</dt>
              <dd>
                @if (s.board.settings.theme; as t) {
                  <span class="swatch" [style.background]="t['accent'] ?? null"></span> Team colors
                } @else { Each person's own theme }
              </dd>
              <dt>Columns</dt>
              <dd class="col-chips">
                @for (c of s.columns; track c.id) { <span class="col-chip" [style.border-color]="c.color">{{ c.title }}</span> }
              </dd>
              <dt>Status</dt><dd>{{ s.board.status === 'open' ? 'Current' : 'Archived' }}</dd>
            </dl>
            <hr>
            <app-private-settings [board]="s.board" [link]="s.privateLink" [teamCurrent]="!!s.teamCurrent" (changed)="store.reload()" />
            <hr>
            <div class="row wrap">
              @if (s.permissions.role === 'admin') {
                @if (matchingTemplate(); as mt) {
                  <button type="button" class="btn ghost btn-wrap" disabled [title]="'These columns match the “' + mt.name + '” template'"><app-icon name="check" /> Template: {{ mt.name }}</button>
                } @else {
                  <button type="button" class="btn ghost" (click)="saveTemplate()">Save Columns as Template</button>
                }
              }
              @if (s.board.status === 'open') {
                <button type="button" class="btn primary" (click)="settingsOpen.set(false); openArchive()" title="Move this board to the history and start a fresh one"><app-icon name="archive" /><span>Archive Board</span></button>
              }
              @if (s.permissions.role === 'admin') { <button type="button" class="btn ghost danger" (click)="deleteBoard()">Delete Board</button> }
            </div>
            <p class="settings-foot muted small">
              @if (s.permissions.role === 'admin') {
                <a [routerLink]="['/teams', s.team.id, 'settings']" (click)="settingsOpen.set(false)">Change in Team Settings →</a>
              } @else { Anonymous cards, lock and colors are set by a team admin in the team's Settings. }
            </p>
          </div>
        </app-modal>
      }
    } @else {
      <div class="page"><p class="muted">Loading board…</p></div>
    }
  `,
})
export class BoardPage implements OnDestroy {
  protected store = inject(BoardStore);
  private api = inject(Api);
  private router = inject(Router);
  private toast = inject(ToastService);
  private demo = inject(DemoService);
  protected auth = inject(AuthService);
  protected autoplay = inject(AutoplayService);
  readonly boardId = input.required<string>();

  protected labels = CARD_STATUS_LABELS;
  protected statuses: CardStatus[] = CARD_STATUSES;
  protected sidebar = signal(false);
  private injector = inject(Injector);
  private actionsPanel = viewChild<ElementRef<HTMLElement>>('actionsPanel');
  /** The button that opened Action Items: the column grows out of it and folds back into it */
  private actionsFrom: HTMLElement | null = null;
  private actionsMotion: Animation | null = null;

  toggleActions(from: HTMLElement) {
    if (this.sidebar()) { this.closeActions(); return; }
    this.actionsFrom = from;
    this.sidebar.set(true);
    afterNextRender(() => {
      const panel = this.actionsPanel()?.nativeElement;
      if (!panel) return;
      this.actionsMotion = this.morph(panel, from, false);
      panel.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  closeActions() {
    const panel = this.actionsPanel()?.nativeElement, from = this.actionsFrom;
    const done = () => { this.sidebar.set(false); from?.focus({ preventScroll: true }); };
    if (!panel || !from?.isConnected) { done(); return; }
    this.actionsMotion?.cancel();
    const shrink = this.morph(panel, from, true);
    if (shrink) shrink.finished.then(done, done); else done();
  }

  /**
   * Grows the Action Items column out of `button` (or, reversed, folds it back in): it widens from nothing, so the
   * columns slide over to make room, while its contents grow from the button. Phones, where it's a full-screen sheet,
   * only get the growing. Nothing moves for people who'd rather it didn't.
   */
  private morph(panel: HTMLElement, button: HTMLElement, reverse: boolean): Animation | null {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    const p = panel.getBoundingClientRect(), b = button.getBoundingClientRect();
    if (!p.width || !p.height) return null;
    const origin = `${b.left + b.width / 2 - p.left}px ${b.top + b.height / 2 - p.top}px`;
    const sheet = matchMedia('(max-width: 720px)').matches;
    const pad = getComputedStyle(panel).paddingLeft;
    const closed: Keyframe = { transform: 'scale(0.12)', opacity: 0, transformOrigin: origin,
      ...(sheet ? {} : { width: '0px', paddingLeft: '0px', paddingRight: '0px', marginLeft: '-1rem' }) };
    const open: Keyframe = { transform: 'none', opacity: 1, transformOrigin: origin,
      ...(sheet ? {} : { width: `${p.width}px`, paddingLeft: pad, paddingRight: pad, marginLeft: '0px' }) };
    const frames = reverse ? [open, { opacity: 1, offset: 0.6 }, closed] : [closed, { opacity: 1, offset: 0.4 }, open];
    panel.style.overflow = 'hidden'; // while it changes width; scrolls again once settled
    const a = panel.animate(frames, { duration: reverse ? 240 : 320, easing: reverse ? 'cubic-bezier(.4,0,.8,.6)' : 'cubic-bezier(.2,.8,.2,1)',
      fill: reverse ? 'forwards' : 'none' });
    if (!reverse) a.finished.then(() => panel.style.removeProperty('overflow'), () => panel.style.removeProperty('overflow'));
    return a;
  }
  protected exportOpen = signal(false);
  /** Phones: the board's ⋯ menu (Archive, Settings) */
  /** Phones: the column whose ⋯ menu is open */
  protected colMenu = signal<string | null>(null);
  /** Phones: whether Show and Sort are unfolded */
  protected filtersOpen = signal(false);
  protected editingTitle = signal(false);
  protected settingsOpen = signal(false);
  /** The column most in view, for the phone column tabs (null: the first) */
  protected activeColumn = signal<string | null>(null);
  private columnsEl = viewChild<ElementRef<HTMLElement>>('columnsEl');
  private colJump = viewChild<ElementRef<HTMLElement>>('colJump');
  private scrollFrame = 0;
  protected columnEdit = signal<{ id: string | null; title: string; color: string; description: string } | null>(null);

  /** The Sort menu's name for the board's own order */
  protected arrangementLabel = computed(() =>
    ({ oldest: 'Oldest First', newest: 'Newest First', custom: 'Custom' } as const)[this.store.arrangement()]);
  protected perm = computed(() => this.store.permissions() ?? { role: 'viewer', canWrite: false, canVote: false, canFacilitate: false, canArrange: false, canMark: false });
  protected boardStyle = computed(() => {
    const t = this.store.board()?.settings.theme;
    return t ? themeStyle(t) : {};
  });

  protected archiveOpen = signal(false);
  protected archiveName = '';
  /** Archive Board: the fresh board keeps these columns instead of the team's Columns for New Boards */
  protected keepColumns = false;
  protected archiving = signal(false);
  protected today = localDate();
  protected carryCount = computed(() => this.store.cards().filter(c => c.status === 'carry_over').length);

  openArchive() {
    this.archiveName = '';
    this.keepColumns = false;
    this.today = localDate();
    this.archiveOpen.set(true);
  }

  async archiveBoard() {
    this.archiving.set(true);
    try {
      const r = await this.api.post<{ saved: BoardDto; board: BoardDto }>(`/api/boards/${this.boardId()}/archive`, { name: this.archiveName.trim() || undefined, date: this.today, keepColumns: this.keepColumns });
      this.archiveOpen.set(false);
      this.toast.show(`Archived “${r.saved.title}” to the history. This is the fresh board.`);
      await this.router.navigate(['/boards', r.board.id], { replaceUrl: true });
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.archiving.set(false);
    }
  }

  /** In demo mode there's no server to download from, so the file is built in the browser. */
  exportDemo(e: Event, format: 'md' | 'csv') {
    if (!this.demo.active()) return;
    e.preventDefault();
    this.demo.exportBoard(this.store.board()!.id, format);
  }

  /**
   * A click on the dimmed margin around full screen closes it. A method, not an inline `a && b`: a template handler
   * that comes out false cancels the click, which stopped every checkbox inside full screen from ticking.
   */
  protected closeFocusFromBackdrop(e: MouseEvent) {
    if (e.target === e.currentTarget) this.focusColumn.set(null);
  }

  private shades = inject(PersonShades);

  /** Full screen: cards this viewer minimized to squares, one at a time; all come back with one button */
  protected minimized = signal<ReadonlySet<string>>(new Set());
  protected miniCards = computed(() => (this.focused()?.cards ?? []).filter(c => this.minimized().has(c.id)));
  protected minimizeCard(id: string) { this.minimized.update(s => new Set([...s, id])); }
  protected restoreCard(id: string) { this.minimized.update(s => new Set([...s].filter(x => x !== id))); }
  protected restoreAll() {
    const shown = new Set(this.miniCards().map(c => c.id));
    this.minimized.update(s => new Set([...s].filter(x => !shown.has(x))));
  }
  /** A card's first words, for its square's tip */
  protected snippet(body: string) {
    const text = body.replace(/[*_`#>~\[\]()!]/g, '').replace(/\s+/g, ' ').trim();
    return text.length > 60 ? text.slice(0, 57) + '…' : text || 'A card';
  }
  /** Cards in their column's color: this person's choice (Settings > Board) if they made one, else the team's */
  protected byColumn = computed(() => (this.auth.me()?.prefs.cardColors ?? this.store.board()?.settings.cardColors) === 'column');

  /** Card size, 1 (small) to 5 (large): each card's narrowest width, and how big its insides are drawn */
  protected readonly cardSizes = [
    { min: 230, zoom: 0.88 }, { min: 270, zoom: 0.94 }, { min: 310, zoom: 1 }, { min: 370, zoom: 1.1 }, { min: 440, zoom: 1.22 },
  ];
  protected readonly cardSizeNames = ['Smallest', 'Small', 'Normal', 'Large', 'Largest'];
  /** Full screen draws cards bigger (larger type), so each needs more room than on the board before it wraps */
  /** Full screen: how many lanes of cards fit across */
  protected focusLaneCount = signal(1);
  /**
   * The column's cards dealt into lanes, left to right then down, minimized ones included: a card's lane never
   * depends on what's minimized, so minimizing or restoring one moves only the cards below it in its own lane.
   */
  protected focusLanes = computed(() => {
    const n = this.focusLaneCount();
    const lanes: CardDto[][] = Array.from({ length: n }, () => []);
    (this.focused()?.cards ?? []).forEach((c, i) => lanes[i % n].push(c));
    return lanes;
  });
  protected focusCardMin = computed(() => Math.round(this.cardSizes[this.cardSize() - 1].min * 1.3));
  protected cardSize = signal(readCardSize());
  protected setCardSize(n: number) {
    this.cardSize.set(Math.min(5, Math.max(1, Math.round(n) || 3)));
    try { localStorage.setItem(CARD_SIZE_KEY, String(this.cardSize())); } catch { /* storage off: kept for this visit */ }
  }

  constructor() {
    // Someone else archived the board: follow them to the fresh one.
    effect(() => {
      const next = this.store.next();
      if (!next || this.archiving()) return;
      this.toast.show(`The board was archived as “${next.savedTitle}”. Moved you to the fresh board.`);
      void this.router.navigate(['/boards', next.boardId], { replaceUrl: true });
    });
    // the team's card colors (column or person) for everything drawn on this board; off again when leaving it
    effect(() => this.shades.columnColors.set(this.byColumn()));
    // and the features its team switched off (Team Settings > Features)
    effect(() => this.auth.useTeamFeatures(this, this.store.board()?.settings.featuresOff));
    inject(DestroyRef).onDestroy(() => { this.shades.columnColors.set(false); this.auth.leaveTeamFeatures(this); });
    effect(() => {
      const id = this.boardId();
      void this.store.open(id).then(() => {
        const b = this.store.board();
        if (b) void this.auth.welcome(b.teamId);
      });
    });
    // Tab title follows renames, status changes, the site name and moves to a fresh board. Reading navEnd re-runs
    // this after the route TitleStrategy (which sets the title right after NavigationEnd), so the board's title wins.
    const navEnd = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd)));
    effect(() => {
      navEnd();
      const s = this.store.state();
      if (!s || s.board.id !== this.boardId()) return;
      document.title = boardTabTitle(s.board, s.team.name, this.auth.siteName());
    });
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.scrollFrame);
    this.store.close();
  }

  /** The column shown full screen, if any */
  protected focusColumn = signal<string | null>(null);
  protected focused = computed(() => {
    const id = this.focusColumn();
    const cols = this.store.columns();
    const index = cols.findIndex(c => c.id === id);
    if (index < 0) return null;
    return { col: cols[index], index, cards: this.store.columnCards().get(cols[index].id) ?? [] };
  });

  /** Who said yes: for a column (full screen), or to present next (columnId null) */
  protected presenter = signal<{ columnId: string | null; user: UserDto } | null>(null);
  protected pickerOpen = signal(false);
  /** Picking at random takes at least two people who added a named card */
  protected canPick = computed(() => this.store.contributors().length > 1);
  protected readonly pickHint = 'Needs two or more people with named cards on this board';
  /** Cards in a column, grouped ones too, that have replies to open */
  protected colReplyIds(columnId: string): string[] {
    const kids = this.store.childrenOf();
    return (this.store.columnCards().get(columnId) ?? []).flatMap(c => [c, ...(kids.get(c.id) ?? [])]).filter(c => c.replies.length).map(c => c.id);
  }
  /** Every one of these threads is open */
  protected repliesOpen(ids: string[]): boolean {
    const open = this.store.openReplies();
    return ids.length > 0 && ids.every(id => open.has(id));
  }
  protected focusReplyIds = computed(() => {
    const f = this.focused();
    return f ? this.colReplyIds(f.col.id) : [];
  });
  protected focusRepliesOpen = computed(() => this.repliesOpen(this.focusReplyIds()));

  /** Every card on the board with replies, and the ones whose thread is closed */
  protected boardReplyIds = computed(() => this.store.cards().filter(c => c.replies.length).map(c => c.id));
  protected closedReplyIds = computed(() => {
    const open = this.store.openReplies();
    return this.boardReplyIds().filter(id => !open.has(id));
  });

  setAllReplies(open: boolean) {
    this.store.setReplies(this.boardReplyIds(), open);
  }

  toggleFocusReplies() {
    this.store.setReplies(this.focusReplyIds(), !this.focusRepliesOpen());
  }

  /** Action items, full screen: a step after the last column in the popup */
  protected focusOnActions = computed(() => this.focusColumn() === FOCUS_ACTIONS && this.auth.on('actions'));
  protected focusSteps = computed(() => this.store.columns().length + (this.auth.on('actions') ? 1 : 0));
  protected focusIndex = computed(() => this.focusOnActions() ? this.store.columns().length : this.focused()?.index ?? 0);
  /** The column to go back to from the action items */
  private lastFocusColumn: string | null = null;

  stepFocus(dir: -1 | 1) {
    const next = this.focusIndex() + dir;
    if (next < 0 || next >= this.focusSteps()) return;
    const cols = this.store.columns();
    if (next < cols.length) this.focusColumn.set(cols[next].id);
    else this.toggleActionsFocus();
  }

  toggleActionsFocus() {
    if (this.focusOnActions()) {
      const cols = this.store.columns();
      this.focusColumn.set(cols.find(c => c.id === this.lastFocusColumn)?.id ?? cols.at(-1)?.id ?? null);
    } else {
      this.lastFocusColumn = this.focusColumn();
      this.focusColumn.set(FOCUS_ACTIONS);
    }
  }

  /**
   * Opening a column full screen opens its reply threads (Settings > Full-Screen Column, on unless turned off).
   * Threads opened that way close again on leaving it, so the board looks as it did.
   */
  private autoOpened: string[] = [];
  private focusReplies = effect(() => {
    const id = this.focusColumn();
    untracked(() => {
      if (this.autoOpened.length) this.store.setReplies(this.autoOpened, false);
      this.autoOpened = [];
      if (!id || id === FOCUS_ACTIONS || this.auth.me()?.prefs.focusRepliesOpen === false) return;
      const open = this.store.openReplies();
      this.autoOpened = this.focusReplyIds().filter(c => !open.has(c));
      this.store.setReplies(this.autoOpened, true);
    });
  });

  onKey(e: KeyboardEvent) {
    const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]');
    if (typing) return;
    if (this.focusColumn()) {
      // a popup over the column (the presenter picker, a person's details, an enlarged image) has the keys
      if (document.querySelector('dialog[open], .lightbox')) return;
      if (e.key === 'Escape') this.focusColumn.set(null);
      if (e.key === 'ArrowLeft') this.stepFocus(-1);
      if (e.key === 'ArrowRight') this.stepFocus(1);
      return;
    }
    if (e.key === 'Escape') {
      this.store.pickingGroupFor.set(null);
      this.store.arrangeMode.set(false);
      this.composing.set(null);
    }
    // N: add a card to the column in view (the first one on a wide screen)
    if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && this.perm().canWrite && this.composerStyle() !== 'full') {
      const cols = this.store.columns();
      const id = this.activeColumn() ?? cols[0]?.id;
      if (id) { e.preventDefault(); this.composing.set(id); }
    }
    if (e.key.toLowerCase() === 'a' && !e.ctrlKey && !e.metaKey && !e.altKey && this.perm().canArrange) this.store.arrangeMode.update(v => !v);
  }

  /** How the add-card box shows (Settings > Board); compact unless changed */
  protected composerStyle = computed(() => this.auth.me()?.prefs.composerStyle ?? 'compact');
  /** The column whose add-card box is open when it isn't always open; it stays open for adding several */
  protected composing = signal<string | null>(null);

  /** The column the ＋ button adds to: the one in view */
  protected fabColumn = computed(() => {
    const cols = this.store.columns();
    return cols.find(c => c.id === this.activeColumn()) ?? cols[0] ?? null;
  });

  protected ink(hex: string) { return isHexColor(hex) ? readableTextOn(hex) : null; }

  /** Opens the column's add-card box, brings it under the tabs and puts the cursor in it */
  addFromFab(columnId: string) {
    if (this.composerStyle() !== 'full') this.composing.set(columnId);
    requestAnimationFrame(() => {
      const col = this.columnsEl()?.nativeElement.querySelector<HTMLElement>(`[data-col-id="${columnId}"]`);
      if (!col) return;
      const tabs = this.colJump()?.nativeElement;
      const top = col.getBoundingClientRect().top - (tabs ? tabs.getBoundingClientRect().bottom : 0) - 8;
      const behavior: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      if (top < 0) window.scrollBy({ top, behavior });
      col.querySelector<HTMLTextAreaElement>('form.composer textarea')?.focus({ preventScroll: true });
    });
  }

  toggleComposer(columnId: string) {
    this.composing.update(c => c === columnId ? null : columnId);
  }

  add(columnId: string, r: ComposerResult) {
    void this.store.addCard(columnId, r.body, r.anonymous, r.attachmentIds);
  }

  /** Only in Arrange Mode (cards don't drag otherwise): group, place before or after a card, or move to a column's end */
  drop(e: CdkDragDrop<string, string, CardDto>) {
    const card = e.item.data;
    // A card dragged out of a group leaves it on its own; the rest of the group stays put
    const outOfGroup = e.previousContainer.id.startsWith('grp-');
    const spot = dropSpotAt(this.store, e.dropPoint, card, this.auth.on('groups'));
    if (spot?.mode === 'group') {
      void this.store.groupInto(card.id, spot.id);
      return;
    }
    if (spot) {
      void this.store.moveCard(card, spot.columnId, spot.index, outOfGroup);
      return;
    }
    // Dropped on an empty part of a column: to its end, unless it's already in that column
    const targetColumn = e.container.data;
    if (targetColumn === card.columnId && !outOfGroup) return;
    const list = (this.store.columnCards().get(targetColumn) ?? []).filter(c => c.id !== card.id);
    void this.store.moveCard(card, targetColumn, list.length, outOfGroup);
  }

  /**
   * A card dragged out of a group belongs to the column only once it's off every group: while it's over one, that
   * group's own list gets it (CDK would otherwise hand it to the column the group sits in).
   */
  protected columnTakes = (drag: CdkDrag<CardDto>) => {
    const p = this.store.dragPointer;
    if (!p || !drag.dropContainer?.id?.startsWith('grp-')) return true;
    return !document.elementsFromPoint(p.x, p.y).some(el => el.classList.contains('group-cards'));
  };

  /** Light up where the dragged card would land */
  dragMoved(e: CdkDragMove<CardDto>) {
    const spot = dropSpotAt(this.store, e.pointerPosition, e.source.data, this.auth.on('groups'));
    if (!sameSpot(spot, this.store.dropSpot())) this.store.dropSpot.set(spot);
  }

  protected spotAt(id: string, mode: DropSpot['mode']) {
    const s = this.store.dropSpot();
    return s?.id === id && s.mode === mode;
  }

  rename(e: Event) {
    const title = (e.target as HTMLInputElement).value.trim();
    if (title && title !== this.store.board()?.title) void this.store.updateBoard({ title });
    this.editingTitle.set(false);
  }

  newColumn() {
    const used = new Set(this.store.columns().map(c => c.color));
    this.columnEdit.set({ id: null, title: '', description: '', color: COLOR_PRESETS.find(c => !used.has(c)) ?? COLOR_PRESETS[0] });
  }

  editColumn(c: ColumnDto) {
    this.columnEdit.set({ id: c.id, title: c.title, color: c.color, description: c.description });
  }

  async saveColumn() {
    const ce = this.columnEdit()!;
    if (ce.id) await this.store.updateColumn(ce.id, { title: ce.title, color: ce.color, description: ce.description });
    else {
      const col = await this.store.addColumn(ce.title, ce.color);
      if (col && ce.description) await this.store.updateColumn(col.id, { description: ce.description });
    }
    this.columnEdit.set(null);
  }

  shiftColumn(dir: -1 | 1) {
    const ce = this.columnEdit()!;
    const col = this.store.columns().find(c => c.id === ce.id);
    if (col) void this.store.moveColumn(col, dir);
  }

  /** The delete step for a column that has cards: move them (to the next column by default) or delete them */
  protected columnDelete = signal<{ count: number; others: ColumnDto[]; fate: 'move' | 'delete'; moveTo: string } | null>(null);

  deleteColumn() {
    const ce = this.columnEdit()!;
    const count = this.store.cards().filter(c => c.columnId === ce.id).length;
    if (!count) {
      if (!confirm(`Delete “${ce.title}”?`)) return;
      void this.store.deleteColumn(ce.id!);
      this.closeColumnEdit();
      return;
    }
    const cols = this.store.columns();
    const i = cols.findIndex(c => c.id === ce.id);
    const others = cols.filter(c => c.id !== ce.id);
    // the column to its right, or to its left when it's the last one
    const next = cols[i + 1] ?? cols[i - 1];
    this.columnDelete.set({ count, others, fate: others.length ? 'move' : 'delete', moveTo: next?.id ?? '' });
  }

  confirmDeleteColumn() {
    const ce = this.columnEdit()!, cd = this.columnDelete()!;
    void this.store.deleteColumn(ce.id!, cd.fate === 'move' ? cd.moveTo : undefined);
    this.closeColumnEdit();
  }

  closeColumnEdit() {
    this.columnEdit.set(null);
    this.columnDelete.set(null);
  }

  /** Team templates, loaded when settings open, to tell whether the columns are already one */
  private templates = signal<TemplateDto[]>([]);
  protected matchingTemplate = computed(() => {
    const sig = (cols: { title: string; color: string }[]) => cols.filter(c => !isCarriedOverColumn(c.title))
      .map(c => `${c.title.trim().toLowerCase()}|${c.color.toLowerCase()}`).join('|');
    const want = sig(this.store.columns());
    return want ? this.templates().find(t => sig(t.columns) === want) : undefined;
  });

  /** Tracks which column sits at the left edge as the board scrolls sideways */
  onColumnsScroll() {
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      const box = this.columnsEl()?.nativeElement;
      if (!box) return;
      const left = box.getBoundingClientRect().left + parseFloat(getComputedStyle(box).paddingLeft);
      let best: HTMLElement | null = null, dist = Infinity;
      for (const el of box.querySelectorAll<HTMLElement>('[data-col-id]')) {
        const d = Math.abs(el.getBoundingClientRect().left - left);
        if (d < dist) { dist = d; best = el; }
      }
      const id = best?.dataset['colId'] ?? null;
      if (id && id !== this.activeColumn()) { this.activeColumn.set(id); this.revealTab(id); }
    });
  }

  jumpToColumn(id: string) {
    const box = this.columnsEl()?.nativeElement;
    const el = box?.querySelector<HTMLElement>(`[data-col-id="${id}"]`);
    if (!box || !el) return;
    const behavior: ScrollBehavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const pad = parseFloat(getComputedStyle(box).paddingLeft);
    box.scrollTo({ left: box.scrollLeft + el.getBoundingClientRect().left - box.getBoundingClientRect().left - pad, behavior });
    // Deep in a long column? Start the next one from its top, just under the tabs
    const tabs = this.colJump()?.nativeElement;
    const top = box.getBoundingClientRect().top - (tabs ? tabs.getBoundingClientRect().bottom : 0);
    if (top < 0) window.scrollBy({ top, behavior });
    this.activeColumn.set(id);
    this.revealTab(id);
  }

  /** Keeps the current tab in view when there are more tabs than fit */
  private revealTab(id: string) {
    const strip = this.colJump()?.nativeElement;
    const tab = strip?.querySelector<HTMLElement>(`[data-jump-id="${id}"]`);
    if (!strip || !tab) return;
    const s = strip.getBoundingClientRect(), t = tab.getBoundingClientRect();
    if (t.left < s.left || t.right > s.right) strip.scrollTo({ left: strip.scrollLeft + t.left - s.left - 16 });
  }

  openSettings() {
    this.settingsOpen.set(true);
    void this.loadTemplates();
  }

  private async loadTemplates() {
    const teamId = this.store.state()?.team.id;
    if (!teamId || this.perm().role !== 'admin') return;
    try { this.templates.set(await this.api.get<TemplateDto[]>(`/api/teams/${teamId}/templates`)); } catch { /* button stays enabled */ }
  }


  async saveTemplate() {
    const name = prompt('Template name', this.store.board()?.title);
    if (!name?.trim()) return;
    try {
      const t = await this.api.post<TemplateDto>(`/api/boards/${this.boardId()}/save-template`, { name: name.trim() });
      this.templates.update(list => [t, ...list]);
      this.toast.show(`Saved “${name.trim()}” as a team template`);
    } catch (err) {
      this.toast.error(err);
    }
  }

  async deleteBoard() {
    if (!confirm('Delete this board, its cards and media for good?')) return;
    const teamId = this.store.state()!.team.id;
    try {
      await this.api.delete(`/api/boards/${this.boardId()}`);
      await this.router.navigate(['/teams', teamId, 'boards']);
    } catch (err) {
      this.toast.error(err);
    }
  }

  print() {
    setTimeout(() => window.print(), 50);
  }
}

/** Today as YYYY-MM-DD in the browser's time zone */
function localDate(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function sameSpot(a: DropSpot | null, b: DropSpot | null) {
  return a?.id === b?.id && a?.mode === b?.mode && a?.index === b?.index;
}
