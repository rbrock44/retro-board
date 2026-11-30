import { DestroyRef, Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/** Grid row height the cards are measured in (px); small, so cards pack closely */
const ROW = 1;

/**
 * Packs a column's cards like bricks when several sit side by side (wide screens): each card spans as many thin
 * grid rows as it's tall, so a short card tucks up under the one above it instead of waiting for the tallest card
 * in the row. Cards still fill left to right, so the order reads the same. Phones (one card per row) aren't
 * affected: the list is a plain column there, and the row counts are ignored.
 */
@Directive({ selector: '[appMasonry]' })
export class Masonry {
  private host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const sizes = new ResizeObserver(entries => { for (const e of entries) this.fit(e.target as HTMLElement); });
    const watch = (el: Node) => { if (el instanceof HTMLElement) { sizes.observe(el); this.fit(el); } };
    // cards come and go (new ones, filters, moves): measure each one as it arrives
    const children = new MutationObserver(records => {
      for (const r of records) r.addedNodes.forEach(watch);
    });
    afterNextRender(() => {
      [...this.host.children].forEach(watch);
      children.observe(this.host, { childList: true });
    });
    inject(DestroyRef).onDestroy(() => { sizes.disconnect(); children.disconnect(); });
  }

  /** How many rows this card takes: its height plus the gap below it */
  private fit(el: HTMLElement) {
    const gap = parseFloat(getComputedStyle(this.host).getPropertyValue('--masonry-gap')) || 8;
    const rows = Math.max(1, Math.ceil((el.getBoundingClientRect().height + gap) / ROW));
    if (el.style.getPropertyValue('--rows') !== String(rows)) el.style.setProperty('--rows', String(rows));
  }
}
