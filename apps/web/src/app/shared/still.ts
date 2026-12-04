import { DestroyRef, Directive, ElementRef, effect, inject, input, untracked } from '@angular/core';
import { AutoplayService } from '../core/autoplay.service';

/**
 * On an animated <img> (a GIF): while GIFs don't play on their own, a still of its first frame covers it, with a GIF
 * badge. Hovering (or focusing) its button plays it; opening it in the viewer plays it too.
 */
@Directive({ selector: 'img[appStill]', host: { '(load)': 'sync()' } })
export class Still {
  /** False for pictures that never move (photos), so they're left alone */
  readonly appStill = input(true, { transform: (v: boolean | '') => v !== false });
  private autoplay = inject(AutoplayService);
  private img: HTMLImageElement = inject(ElementRef).nativeElement;
  private canvas: HTMLCanvasElement | null = null;
  private resize: ResizeObserver | null = null;

  constructor() {
    effect(() => {
      this.appStill();
      this.autoplay.on();
      untracked(() => this.sync());
    });
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  protected sync() {
    if (!this.appStill() || this.autoplay.on()) return this.clear();
    const img = this.img;
    const host = img.parentElement;
    if (!host || !img.complete || !img.naturalWidth) return; // drawn on load
    const c = this.canvas ??= document.createElement('canvas');
    c.className = 'still';
    c.setAttribute('aria-hidden', 'true');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    // the first frame (a canvas never animates); a picture from another site still shows, it just can't be read back
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    c.style.objectFit = getComputedStyle(img).objectFit;
    host.classList.add('still-host');
    if (c.parentElement !== host) img.after(c);
    this.place();
    if (!this.resize && typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(() => this.place());
      this.resize.observe(img);
    }
  }

  /** Exactly over the picture, wherever it sits in its button */
  private place() {
    const c = this.canvas;
    if (!c) return;
    c.style.left = `${this.img.offsetLeft}px`;
    c.style.top = `${this.img.offsetTop}px`;
    c.style.width = `${this.img.offsetWidth}px`;
    c.style.height = `${this.img.offsetHeight}px`;
  }

  private clear() {
    this.resize?.disconnect();
    this.resize = null;
    this.img.parentElement?.classList.remove('still-host');
    this.canvas?.remove();
    this.canvas = null;
  }
}
