import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  COLOR_PRESETS, FEATURES, MAX_STORAGE_GB_LIMIT, MAX_UPLOAD_MB_LIMIT, THEME_PRESETS, type FeatureKey, type Features,
  type ColumnSpec, type InstanceSettings, type InstanceSettingsAdminDto, type TemplateDto, type ThemePreference, type UpdateStatusDto,
} from '@retro/shared';
import { Api } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { DemoService } from '../demo/demo.service';
import { ColorPicker } from '../shared/color-picker';
import { ThemeEditor } from '../shared/theme-editor';
import { Icon } from '../shared/icon';
import { MarkdownPipe } from '../core/markdown.pipe';
import { RelativeTimePipe } from '../shared/relative-time.pipe';

type Key = keyof InstanceSettings;

/**
 * Admin → Customize: instance-wide settings. They start from the launch settings (.env) and every change here
 * is saved in the database; "Reset" goes back to the launch value.
 */
@Component({
  selector: 'app-customize',
  imports: [Icon, FormsModule, ThemeEditor, ColorPicker, MarkdownPipe, RelativeTimePipe],
  template: `
    @if (data(); as d) {
      <div class="stack customize">
        <section class="card-surface stack">
          <h2>Name</h2>
          <label>Site name <input [(ngModel)]="form.siteName" maxlength="60"></label>
          <p class="muted small">{{ hint('siteName') }}
            @if (overridden('siteName')) { <button type="button" class="link-btn" (click)="reset('siteName')">Reset</button> }</p>
        </section>

        <section class="card-surface stack">
          <h2>Look</h2>
          <p class="muted">The colors everyone sees until they pick their own in Profile &amp; theme.</p>
          <div class="radio-group" role="radiogroup" aria-label="Site look">
            <label class="check"><input type="radio" name="themeMode" [checked]="!form.theme" (change)="form.theme = null"> Light or dark, following each person's device</label>
            <label class="check"><input type="radio" name="themeMode" [checked]="!!form.theme" (change)="useSiteTheme()"> One look for the whole site</label>
          </div>
          @if (form.theme) {
            <app-theme-editor [value]="form.theme" (valueChange)="form.theme = $event" />
          }
          <p class="muted small">{{ hint('theme') }}
            @if (overridden('theme')) { <button type="button" class="link-btn" (click)="reset('theme')">Reset</button> }</p>
        </section>

        <section class="card-surface stack">
          <h2>Columns</h2>
          <label>New boards start with
            <select [(ngModel)]="form.defaultTemplateId">
              @for (t of d.templates; track t.id) { <option [value]="t.id">{{ t.name }}{{ t.instance ? ' (yours)' : '' }}</option> }
            </select>
          </label>
          <p class="swatch-row">
            @for (c of selectedTemplate()?.columns ?? []; track $index) { <span class="col-chip" [style.border-color]="c.color">{{ c.title }}</span> }
          </p>
          <p class="muted small">Teams can pick their own default, and pick any template when they start a board. {{ hint('defaultTemplateId') }}
            @if (overridden('defaultTemplateId')) { <button type="button" class="link-btn" (click)="reset('defaultTemplateId')">Reset</button> }</p>

          <h3>Your Templates</h3>
          <p class="muted small">Column sets every team can choose from, next to the built-in ones.</p>
          @for (t of instanceTemplates(); track t.id) {
            <div class="row">
              <strong>{{ t.name }}</strong>
              <span class="swatch-row">@for (c of t.columns; track $index) { <span class="col-chip" [style.border-color]="c.color">{{ c.title }}</span> }</span>
              <div class="spacer"></div>
              <button type="button" class="btn ghost small danger" (click)="deleteTemplate(t)">Delete</button>
            </div>
          } @empty { <p class="muted small">None yet.</p> }

          <details class="new-template">
            <summary>New Template</summary>
            <div class="stack">
              <label>Name <input [(ngModel)]="draftName" maxlength="80" placeholder="e.g. Rose / Thorn / Bud"></label>
              @for (c of draftColumns; track $index; let i = $index) {
                <div class="row">
                  <app-color-picker [value]="c.color" (valueChange)="c.color = $event" [presets]="colorPresets" />
                  <input class="grow" [(ngModel)]="c.title" maxlength="80" [attr.aria-label]="'Column ' + (i + 1) + ' title'" placeholder="Column title">
                  <button type="button" class="icon-btn" (click)="draftColumns.splice(i, 1)" [disabled]="draftColumns.length === 1" aria-label="Remove column"><app-icon name="x" /></button>
                </div>
              }
              <div class="row">
                <button type="button" class="btn ghost small" (click)="addDraftColumn()" [disabled]="draftColumns.length >= 12"><app-icon name="plus" /> Column</button>
                <div class="spacer"></div>
                <button type="button" class="btn small" (click)="createTemplate()" [disabled]="!draftName.trim() || !draftColumns.every(c => c.title.trim())">Add Template</button>
              </div>
            </div>
          </details>
        </section>

        <section class="card-surface stack">
          <div class="row"><h2>Features</h2><div class="spacer"></div>
            <button type="button" class="btn ghost small" (click)="setAllFeatures(true)">Turn All On</button></div>
          <p class="muted">Switch off anything your organization doesn't want, for every team. It's hidden in the app and the
            server refuses it too, so nobody can use it by going around the screen. Press ⓘ for what each one does.</p>
          @for (g of featureGroups; track g.name) {
            <fieldset class="feature-group">
              <legend>{{ g.name }}</legend>
              @for (f of g.items; track f.key) {
                <!-- One row, three columns: the switch, ⓘ, and the name; the explanation opens underneath -->
                <div class="feature-row">
                  <input type="checkbox" [id]="'feature-' + f.key" [checked]="form.features[f.key]"
                         (change)="setFeature(f.key, $any($event.target).checked)">
                  <button type="button" class="info-btn" [class.open]="infoOpen() === f.key" [attr.aria-expanded]="infoOpen() === f.key"
                          [attr.aria-label]="'About ' + f.label" [title]="f.info" (click)="infoOpen.set(infoOpen() === f.key ? null : f.key)"><app-icon name="info" /></button>
                  <label [attr.for]="'feature-' + f.key" [class.off]="!form.features[f.key]">{{ f.label }}</label>
                  @if (infoOpen() === f.key) { <p class="feature-info" role="note">{{ f.info }}</p> }
                  @if ((f.key === 'images' && form.features.images) || (f.key === 'videos' && form.features.videos)) {
                    @let sizeKey = f.key === 'videos' ? 'maxVideoMb' : 'maxImageMb';
                    <div class="feature-sub">
                      <label class="size-limit">Largest {{ f.key === 'videos' ? 'video' : 'image or GIF' }}
                        <input type="number" min="1" [max]="sizeLimit" step="1" [(ngModel)]="form[sizeKey]"> MB</label>
                      <p class="muted small">{{ hint(sizeKey) }}
                        @if (overridden(sizeKey)) { <button type="button" class="link-btn" (click)="reset(sizeKey)">Reset</button> }</p>
                    </div>
                  }
                  @if (f.key === 'anonymous' && form.features.anonymous) {
                    <div class="feature-sub">
                      <label class="check"><input type="checkbox" [(ngModel)]="form.allowAnonymous"> On by default for new boards</label>
                      <p class="muted small">Facilitators can change it per board. {{ hint('allowAnonymous') }}
                        @if (overridden('allowAnonymous')) { <button type="button" class="link-btn" (click)="reset('allowAnonymous')">Reset</button> }</p>
                    </div>
                  }
                </div>
              }
            </fieldset>
          }
          <p class="muted small">{{ featuresHint() }}
            @if (overridden('features')) { <button type="button" class="link-btn" (click)="reset('features')">Reset</button> }</p>
        </section>

        @if (!auth.open()) {
          <section class="card-surface stack">
            <h2>Sign-in</h2>
            <label>Who can create an email and password account
              <select [(ngModel)]="form.signup">
                <option value="open">Anyone who can reach the site</option>
                <option value="invite">Only people with a team invite link</option>
                <option value="closed">Nobody (use sign-in providers, or add people yourself)</option>
              </select>
            </label>
            <p class="muted small">{{ hint('signup') }}
              @if (overridden('signup')) { <button type="button" class="link-btn" (click)="reset('signup')">Reset</button> }</p>
            <p class="muted small">Google, GitHub, Microsoft, Okta and other providers are set when you launch
              (<code>./launch.sh</code> asks, or see <code>docs/auth.md</code>), since they need secret keys.</p>
          </section>
        }

        <section class="card-surface stack">
          <h2>Your Data</h2>
          <p>Everything stays on the computer or server running this app. Nothing is sent anywhere else, except
            GIF searches (to Giphy or Tenor, if turned on) and signing in with a provider you set up.</p>
          <!-- how much uploads take up, and the most they may -->
          <div class="storage-use">
            <p><strong>Uploads use {{ size(d.storage.used.bytes) }}</strong>
              ({{ d.storage.used.files }} {{ d.storage.used.files === 1 ? 'file' : 'files' }})@if (form.maxStorageGb) { of {{ form.maxStorageGb }} GB }</p>
            @if (form.maxStorageGb) {
              <div class="meter" role="meter" aria-label="Room used for uploads" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="usedPct()">
                <span [style.width.%]="usedPct()" [class.full]="usedPct() >= 90"></span></div>
            }
            <label class="check"><input type="checkbox" [checked]="form.maxStorageGb !== null" (change)="setStorageCap($any($event.target).checked)">
              Limit the room for all uploads together</label>
            @if (form.maxStorageGb !== null) {
              <label class="size-limit">At most <input type="number" min="1" step="1" [max]="storageLimit" [(ngModel)]="form.maxStorageGb"> GB</label>
              <p class="muted small">When it's full, new uploads are refused (with a message saying so) until files are deleted or this goes up.</p>
            }
            <p class="muted small">{{ hint('maxStorageGb') }}
              @if (overridden('maxStorageGb')) { <button type="button" class="link-btn" (click)="reset('maxStorageGb')">Reset</button> }</p>
          </div>
          @if (d.storage.location) {
            <p>It's kept in <code>{{ d.storage.location }}</code>.</p>
          } @else {
            <ul class="muted small">
              <li>Database: <code>{{ d.storage.database }}</code></li>
              <li>Uploads: <code>{{ d.storage.uploads }}</code></li>
            </ul>
          }
          @if (demo.active()) {
            <p class="muted small">Backups aren't available in the demo: its data lives in this browser. Use Share to keep a copy.</p>
          } @else {
            <h3>Backup and Restore</h3>
            <p class="muted small">One file with every team, board, card, person and upload. Keep it somewhere safe: it holds everyone's
              data, including sign-in details. Restore it here on this or any other Retro Board, such as when moving to a server.</p>
            <div class="row wrap">
              <a class="btn" href="/api/admin/backup" download>Download Backup</a>
              <label class="btn ghost danger" [class.disabled]="restoring()">{{ restoring() ? 'Restoring…' : 'Restore from Backup…' }}
                <input type="file" accept=".gz,.tgz,application/gzip" hidden [disabled]="restoring()" (change)="restore($event)"></label>
            </div>
            <p class="muted small">Restoring <strong>replaces everything</strong> here with the backup, and everyone signs in again.
              A <code>./launch.sh backup</code> file goes back with <code>./launch.sh restore</code> instead.</p>
          }
        </section>

        <section class="card-surface stack" id="updates">
          <h2>Updates</h2>
          @let u = updates();
          <p class="muted">This is version {{ u?.current ?? '…' }}. New versions come out on GitHub, each with notes on what's new.</p>
          <label class="check"><input type="checkbox" [(ngModel)]="form.updateCheck"> Look for new versions once a day</label>
          <p class="muted small">It asks GitHub for the newest release, so it's off until you turn it on; nothing else is sent.
            {{ hint('updateCheck') }}
            @if (overridden('updateCheck')) { <button type="button" class="link-btn" (click)="reset('updateCheck')">Reset</button> }</p>
          <div class="row wrap">
            <button type="button" class="btn" (click)="checkForUpdates()" [disabled]="checking()">{{ checking() ? 'Checking…' : 'Check for Updates' }}</button>
            @if (u?.checkedAt) { <span class="muted small">Last checked {{ u!.checkedAt | ago }}</span> }
          </div>
          @if (u?.error) { <p class="error" role="alert">{{ u!.error }}</p> }

          <!-- Update Now (a server set up with ./launch.sh update-button): progress while it runs, and how it went -->
          @if (restarting()) {
            <p class="update-progress" role="status"><span class="spinner" aria-hidden="true"></span>
              Restarting with the new version. This page reloads when it's back, usually within a minute.</p>
          } @else if (u?.oneClick?.state === 'waiting') {
            <p class="update-progress" role="status"><span class="spinner" aria-hidden="true"></span>
              Update Now was pressed. The server starts it within a minute…</p>
          } @else if (u?.oneClick?.state === 'running') {
            <p class="update-progress" role="status"><span class="spinner" aria-hidden="true"></span>
              Updating{{ u!.oneClick.version ? ' to version ' + u!.oneClick.version : '' }}: saving a backup, getting the new version, then restarting…</p>
          } @else if (u?.oneClick?.state === 'failed') {
            <div class="update-failed stack-tight" role="alert">
              <strong>The last update didn't finish.</strong>
              <p class="small">Retro Board keeps running the version it had. The server's <code>update.log</code> has the whole story.</p>
              @if (u!.oneClick.log) { <details><summary>What the update said</summary><pre class="update-log">{{ u!.oneClick.log }}</pre></details> }
            </div>
          }

          @if (u?.available && u?.latest && !busy()) {
            <div class="update-available stack-tight" role="status">
              <strong>Version {{ u!.latest!.version }} is out.</strong>
              @if (u!.latest!.notes) { <div class="md update-notes" [innerHTML]="u!.latest!.notes | markdown"></div> }
              @if (u!.oneClick.available) {
                  @if (confirmUpdate()) {
                    <p class="small">This saves a backup, installs version {{ u!.latest!.version }} and restarts Retro Board. Everyone
                      on it is disconnected for a minute or two, then picks up where they were.</p>
                    <div class="row wrap">
                      <button type="button" class="btn primary small" (click)="installUpdate()">Update Now</button>
                      <button type="button" class="btn ghost small" (click)="confirmUpdate.set(false)">Cancel</button>
                    </div>
                  } @else {
                    <div class="row wrap">
                      <button type="button" class="btn primary small" (click)="confirmUpdate.set(true)">Update to {{ u!.latest!.version }}…</button>
                      <a class="btn small ghost" [href]="u!.latest!.url" target="_blank" rel="noopener">Release Notes on GitHub</a>
                    </div>
                  }
              } @else {
                <p class="small">To upgrade, run this where Retro Board is installed (Windows: <code>launch.cmd update</code>). It saves a
                  backup first, then gets the new version and restarts.</p>
                <div class="row wrap">
                  <code class="update-command">./launch.sh update</code>
                  <button type="button" class="btn small" (click)="copyCommand()">Copy</button>
                  <a class="btn small ghost" [href]="u!.latest!.url" target="_blank" rel="noopener">Release Notes on GitHub</a>
                </div>
                <p class="muted small">On a Linux server, run <code>./launch.sh update-button</code> there once and you can update from
                  this page with one click.</p>
              }
            </div>
          } @else if (u?.latest && !u?.error && !busy()) {
            <p class="small" role="status">You're up to date.</p>
          }
        </section>

        <!-- floats over the page only while there is something to save; otherwise it waits at the end -->
        <div class="row end sticky-save" [class.floating]="dirty() || saving()">
          <button type="button" class="btn primary" (click)="save()" [disabled]="saving() || !dirty()">Save Changes</button>
        </div>
      </div>
    } @else {
      <p class="muted">Loading…</p>
    }
  `,
})
export class Customize {
  protected auth = inject(AuthService);
  private api = inject(Api);
  private toast = inject(ToastService);
  protected demo = inject(DemoService);
  protected restoring = signal(false);

  /** Replaces all data with a backup file, then starts over (the restore signs everyone out) */
  async restore(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!confirm(`Replace ALL data here with the backup "${file.name}"?

Every team, board and person here now is removed and the backup's take their place. Everyone signs in again afterwards. This can't be undone, so download a backup first if you might want today's data.`)) return;
    this.restoring.set(true);
    try {
      const r = await this.api.upload<{ rows: number; files: number }>('/api/admin/restore', file);
      alert(`Restored: ${r.rows} records and ${r.files} files. Sign in again to continue.`);
      location.href = '/';
    } catch (err) {
      this.toast.error(err);
      this.restoring.set(false);
    }
  }
  protected data = signal<InstanceSettingsAdminDto | null>(null);
  protected saving = signal(false);
  protected form: InstanceSettings = null!;
  protected sizeLimit = MAX_UPLOAD_MB_LIMIT;
  protected storageLimit = MAX_STORAGE_GB_LIMIT;

  /** Bytes as people read them: 820 KB, 14.2 MB, 1.3 GB */
  protected size(bytes: number) {
    const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
    let v = bytes, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${i ? v.toFixed(v < 10 ? 1 : 0) : v} ${units[i]}`;
  }

  protected usedPct() {
    const cap = this.form.maxStorageGb, used = this.data()?.storage.used.bytes ?? 0;
    return cap ? Math.min(100, Math.round((used / (cap * 1024 ** 3)) * 100)) : 0;
  }

  protected setStorageCap(on: boolean) {
    // a starting point: room for what's there now and then some, in whole GB
    const used = (this.data()?.storage.used.bytes ?? 0) / 1024 ** 3;
    this.form.maxStorageGb = on ? Math.max(10, Math.ceil(used * 2)) : null;
  }
  private loaded = '';
  protected colorPresets = COLOR_PRESETS;
  protected draftName = '';
  protected draftColumns: ColumnSpec[] = [];

  protected instanceTemplates = computed(() => this.data()?.templates.filter(t => t.instance) ?? []);

  constructor() {
    void this.load();
    this.resetDraft();
    void this.api.get<UpdateStatusDto>('/api/admin/updates').then(u => {
      this.updates.set(u);
      // an update already on its way (pressed in another tab, or before a reload): follow it too
      if (u.oneClick.state === 'waiting' || u.oneClick.state === 'running') { this.startedOn = u.current; this.follow(); }
    }, () => {});
    inject(DestroyRef).onDestroy(() => { if (this.pollTimer) clearTimeout(this.pollTimer); });
  }

  async load(dto?: InstanceSettingsAdminDto) {
    const d = dto ?? await this.api.get<InstanceSettingsAdminDto>('/api/admin/settings');
    this.form = structuredClone(d.settings);
    this.loaded = JSON.stringify(d.settings);
    this.data.set(d);
  }

  protected selectedTemplate(): TemplateDto | undefined {
    return this.data()?.templates.find(t => t.id === this.form.defaultTemplateId);
  }

  protected dirty() {
    return JSON.stringify(this.form) !== this.loaded;
  }

  protected overridden(key: Key) {
    return this.data()?.overridden.includes(key) ?? false;
  }

  /** "Launch setting: …" so people know what Reset goes back to */
  protected hint(key: Key): string {
    const d = this.data()!.launchDefaults;
    const v = d[key];
    const shown = key === 'theme' ? (v ? (v as ThemePreference).preset : 'light or dark') :
      key === 'defaultTemplateId' ? this.data()!.templates.find(t => t.id === v)?.name ?? v :
      key === 'allowAnonymous' ? `anonymous ${v ? 'on' : 'off'}` :
      key === 'maxImageMb' || key === 'maxVideoMb' ? `${v} MB` :
      key === 'maxStorageGb' ? (v === null ? 'no limit' : `${v} GB`) :
      key === 'updateCheck' ? (v ? 'on' : 'off') : v;
    return `${this.overridden(key) ? 'Changed here. ' : ''}Launch setting: ${shown}.`;
  }

  /** The features list, in the groups the page shows */
  protected featureGroups = (['Media', 'Cards', 'Retros', 'People'] as const).map(name => ({ name, items: FEATURES.filter(f => f.group === name) }));
  protected infoOpen = signal<FeatureKey | null>(null);

  protected setFeature(key: FeatureKey, on: boolean) {
    this.form.features = { ...this.form.features, [key]: on };
  }

  protected setAllFeatures(on: boolean) {
    this.form.features = Object.fromEntries(FEATURES.map(f => [f.key, on])) as Features;
  }

  protected featuresHint(): string {
    const off = FEATURES.filter(f => !this.data()!.launchDefaults.features[f.key]).map(f => f.label);
    return `${this.overridden('features') ? 'Changed here. ' : ''}Launch setting: ${off.length ? off.join(', ') + ' off' : 'everything on'}.`;
  }

  protected useSiteTheme() {
    const p = THEME_PRESETS[0];
    this.form.theme = this.data()?.launchDefaults.theme ?? { preset: p.id, tokens: { ...p.tokens } };
  }

  async save() {
    this.saving.set(true);
    try {
      const was = JSON.parse(this.loaded) as InstanceSettings;
      const changed = Object.fromEntries(
        (Object.keys(this.form) as Key[]).filter(k => JSON.stringify(this.form[k]) !== JSON.stringify(was[k])).map(k => [k, this.form[k]]),
      );
      await this.load(await this.api.patch<InstanceSettingsAdminDto>('/api/admin/settings', changed));
      await this.auth.refresh();
      this.toast.show('Saved. Everyone sees the changes on their next page load.');
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.saving.set(false);
    }
  }

  /** Admin → Customize → Updates: GitHub's last answer (fetching this asks nobody) */
  protected updates = signal<UpdateStatusDto | null>(null);
  protected checking = signal(false);

  /** Update Now: pressed once, then confirmed */
  protected confirmUpdate = signal(false);
  /** The server went away mid-update: it's restarting with the new version */
  protected restarting = signal(false);
  protected busy = computed(() => this.restarting() || ['waiting', 'running'].includes(this.updates()?.oneClick?.state ?? ''));
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  /** The version this page was loaded with: once the server reports another, the update is done */
  private startedOn: string | null = null;

  /** Update Now: the server's watcher picks it up within a minute; this page follows along until it's done */
  async installUpdate() {
    this.confirmUpdate.set(false);
    try {
      const u = await this.api.post<UpdateStatusDto>('/api/admin/updates/install', {});
      this.startedOn = u.current;
      this.updates.set(u);
      this.follow();
    } catch (err) {
      this.toast.error(err);
    }
  }

  /** Asks every few seconds how it's going. While the server restarts the asking fails; that's expected */
  private follow() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(async () => {
      try {
        const u = await this.api.get<UpdateStatusDto>('/api/admin/updates');
        this.restarting.set(false);
        this.updates.set(u);
        if (this.startedOn && u.current !== this.startedOn) {
          this.toast.show(`Updated to version ${u.current}. Reloading…`);
          setTimeout(() => location.reload(), 1500);
          return;
        }
        if (u.oneClick.state === 'waiting' || u.oneClick.state === 'running') this.follow();
      } catch {
        this.restarting.set(true);
        this.follow();
      }
    }, 4000);
  }

  /** Check for Updates: asks GitHub now */
  async checkForUpdates() {
    this.checking.set(true);
    try {
      this.updates.set(await this.api.post<UpdateStatusDto>('/api/admin/updates/check', {}));
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.checking.set(false);
    }
  }

  protected async copyCommand() {
    try {
      await navigator.clipboard.writeText('./launch.sh update');
      this.toast.show('Copied. Run it where Retro Board is installed.');
    } catch {
      this.toast.show('Copy this: ./launch.sh update');
    }
  }

  async reset(...keys: Key[]) {
    try {
      await this.load(await this.api.patch<InstanceSettingsAdminDto>('/api/admin/settings', { reset: keys }));
      await this.auth.refresh();
    } catch (err) {
      this.toast.error(err);
    }
  }

  protected addDraftColumn() {
    this.draftColumns.push({ title: '', color: COLOR_PRESETS[this.draftColumns.length % COLOR_PRESETS.length] });
  }

  private resetDraft() {
    this.draftName = '';
    this.draftColumns = [];
    for (let i = 0; i < 3; i++) this.addDraftColumn();
  }

  async createTemplate() {
    try {
      await this.api.post('/api/admin/templates', { name: this.draftName.trim(), columns: this.draftColumns.map(c => ({ ...c, title: c.title.trim() })) });
      this.resetDraft();
      await this.reloadKeepingEdits();
      this.toast.show('Template added. Every team can pick it now.');
    } catch (err) {
      this.toast.error(err);
    }
  }

  async deleteTemplate(t: TemplateDto) {
    if (!confirm(`Delete the template "${t.name}"? Boards already made from it keep their columns.`)) return;
    try {
      await this.api.delete(`/api/templates/${t.id}`);
      await this.reloadKeepingEdits();
    } catch (err) {
      this.toast.error(err);
    }
  }

  /** Refreshes the template list without throwing away unsaved edits above */
  private async reloadKeepingEdits() {
    const d = await this.api.get<InstanceSettingsAdminDto>('/api/admin/settings');
    this.data.set(d);
  }
}
