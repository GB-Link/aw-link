import {Component, effect, ElementRef, input, viewChild} from '@angular/core';
import {brushPicture} from '../../maps/brushPicture';
import {Brush} from '../../maps/mapEditing';
import {Art} from '../../maps/mapPainter';
import {drawPicture} from '../../maps/pictureUrl';

/** What a brush of the map editor paints, as a small picture. */
@Component({
  selector: 'wars-brush-icon',
  template: `<canvas #canvas class="pixelated block w-full h-full object-contain object-bottom" aria-hidden="true"></canvas>`,
  host: { class: 'block w-9 h-9 shrink-0' }
})
export class BrushIconComponent {
  readonly brush = input.required<Exclude<Brush, { kind: 'noUnit' }>>();
  /** Nothing is painted before it is known. */
  readonly art = input.required<Art | undefined>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    effect(() => {
      const art = this.art();
      if (art) drawPicture(this.canvas().nativeElement, brushPicture(this.brush(), art));
    });
  }
}
