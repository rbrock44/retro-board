import { Directive, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';

const EYE = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

/**
 * Every password box gets an eye inside its right edge that shows what was typed, so a long password can be
 * checked before it's saved, and hides it again. Imported where a page has password boxes.
 */
@Directive({ selector: 'input[type=password]' })
export class PasswordReveal implements OnInit, OnDestroy {
  private input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private wrap: HTMLSpanElement | null = null;

  ngOnInit() {
    const wrap = document.createElement('span');
    wrap.className = 'pw-field';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pw-reveal';
    const show = (on: boolean) => {
      this.input.type = on ? 'text' : 'password';
      button.innerHTML = on ? EYE_OFF : EYE;
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', on ? 'Hide password' : 'Show password');
      button.title = on ? 'Hide password' : 'Show password';
    };
    show(false);
    button.addEventListener('click', () => { show(this.input.type === 'password'); this.input.focus(); });
    // a submitted form starts hidden again next time
    this.input.form?.addEventListener('submit', () => show(false));
    this.input.parentNode?.insertBefore(wrap, this.input);
    wrap.append(this.input, button);
    this.wrap = wrap;
  }

  ngOnDestroy() {
    this.wrap?.remove();
  }
}
