import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { ToastService } from './toast.service';

const reducedMotion = (): boolean => {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/**
 * Whether GIFs play on their own, saved with the person (so it holds after a refresh and on other devices).
 * Unset: they play, unless the device asks for reduced motion.
 */
@Injectable({ providedIn: 'root' })
export class AutoplayService {
  private auth = inject(AuthService);
  private toast = inject(ToastService);
  /** The choice just made, shown at once while it saves */
  private pending = signal<boolean | null>(null);
  readonly on = computed(() => this.pending() ?? this.auth.me()?.prefs.autoplay ?? !reducedMotion());

  async set(on: boolean) {
    this.pending.set(on);
    try {
      await this.auth.updateMe({ prefs: { autoplay: on } });
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.pending.set(null);
    }
  }
}
