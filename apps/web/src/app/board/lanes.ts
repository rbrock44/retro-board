import { DestroyRef, Directive, ElementRef, afterNextRender, effect, inject, input, output } from '@angular/core';

/**
 * How many lanes of cards fit across the host, each at least `appLanes` px wide with `--lane-gap` between them (the
 * same count `repeat(auto-fill, minmax(min, 1fr))` would give). Emits on start and whenever that count changes.
 */
@Directive({ selector: '[appLanes]' })
export class Lanes {
  readonly appLanes = input.required<number>();
  readonly lanes = output<number>();
  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private last = 0;

  constructor() {
    const sizes = new ResizeObserver(() => this.count());
    afterNextRender(() => { sizes.observe(this.host); this.count(); });
    inject(DestroyRef).onDestroy(() => sizes.disconnect());
    // a new card size changes the count without changing the host's size
    effect(() => { this.appLanes(); this.count(); });
  }

  private count() {
    if (!this.host.isConnected || !this.host.clientWidth) return;
    const gap = parseFloat(getComputedStyle(this.host).getPropertyValue('--lane-gap')) || 0;
    const n = Math.max(1, Math.floor((this.host.clientWidth + gap) / (this.appLanes() + gap)));
    if (n !== this.last) this.lanes.emit(this.last = n);
  }
}
