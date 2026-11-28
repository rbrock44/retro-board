import { Component, computed, input } from '@angular/core';
import { encode } from 'uqr';

/**
 * A QR code for a link, drawn as one SVG path (no images, no innerHTML), so a phone can open it with its camera.
 * Always dark on white with a quiet border, whatever the theme: inverted codes don't scan on every phone.
 */
@Component({
  selector: 'app-qr-code',
  template: `
    <svg class="qr-code" [attr.viewBox]="'0 0 ' + view().size + ' ' + view().size" [attr.width]="px()" [attr.height]="px()"
         role="img" [attr.aria-label]="label()" shape-rendering="crispEdges">
      <rect [attr.width]="view().size" [attr.height]="view().size" fill="#fff" />
      <path [attr.d]="view().path" fill="#000" />
    </svg>
  `,
})
export class QrCode {
  readonly text = input.required<string>();
  /** What a screen reader hears */
  readonly label = input('QR code');
  readonly px = input(200);

  protected view = computed(() => {
    const { data } = encode(this.text(), { ecc: 'M', border: 0 });
    const quiet = 4;
    let path = '';
    data.forEach((row, y) => row.forEach((dark, x) => { if (dark) path += `M${x + quiet} ${y + quiet}h1v1h-1z`; }));
    return { size: data.length + quiet * 2, path };
  });
}
