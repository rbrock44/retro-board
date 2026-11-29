import { Injectable } from '@angular/core';

const HOLD_MS = 450;
const SHOW_MS = 1800;

/**
 * Touch screens have no hover, so a `title` or hover label never shows there. Pressing and holding a control
 * shows its name in a small bubble above it instead, and the tap that ends the hold doesn't press the control.
 * Links are left alone: holding one opens the phone's own link menu.
 */
@Injectable({ providedIn: 'root' })
export class TouchTips {
  private timer = 0;
  private hideTimer = 0;
  private start: { x: number; y: number } | null = null;
  private bubble: HTMLElement | null = null;

  listen() {
    document.addEventListener('pointerdown', e => this.down(e), { passive: true });
    document.addEventListener('pointermove', e => this.move(e), { passive: true });
    document.addEventListener('pointerup', () => this.cancel(), { passive: true });
    document.addEventListener('pointercancel', () => this.cancel(), { passive: true });
    document.addEventListener('scroll', () => this.cancel(), { passive: true, capture: true });
  }

  private down(e: PointerEvent) {
    if (e.pointerType !== 'touch') return;
    const el = (e.target as Element | null)?.closest<HTMLElement>('[title], [data-tip], [aria-label]');
    if (!el || el.closest('a[href]') || el.matches('input, textarea, select, [contenteditable]')) return;
    const text = el.getAttribute('title') || el.dataset['tip'] || el.getAttribute('aria-label');
    if (!text) return;
    this.cancel();
    this.start = { x: e.clientX, y: e.clientY };
    this.timer = window.setTimeout(() => this.show(el, text), HOLD_MS);
  }

  private move(e: PointerEvent) {
    if (this.start && Math.hypot(e.clientX - this.start.x, e.clientY - this.start.y) > 10) this.cancel();
  }

  private cancel() {
    clearTimeout(this.timer);
    this.start = null;
  }

  private show(el: HTMLElement, text: string) {
    this.start = null;
    this.hide();
    const r = el.getBoundingClientRect();
    const b = document.createElement('span');
    b.className = 'person-tip touch-tip';
    b.setAttribute('role', 'tooltip');
    b.textContent = text;
    b.style.top = `${Math.max(r.top - 8, 8)}px`;
    document.body.append(b);
    // centered over the control, but kept on screen
    const half = b.offsetWidth / 2;
    b.style.left = `${Math.min(Math.max(r.left + r.width / 2, half + 8), window.innerWidth - half - 8)}px`;
    this.bubble = b;
    this.hideTimer = window.setTimeout(() => this.hide(), SHOW_MS);
    // the finger lifting would otherwise press the control: swallow that one click
    const swallow = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 700);
    navigator.vibrate?.(10);
  }

  private hide() {
    clearTimeout(this.hideTimer);
    this.bubble?.remove();
    this.bubble = null;
  }
}
