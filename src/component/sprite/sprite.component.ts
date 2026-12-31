import {Component, effect, ElementRef, inject, input, viewChild} from '@angular/core';
import {paintSprite} from '../../maps/mapPainter';
import {drawPicture} from '../../maps/pictureUrl';
import {SpriteName} from '../../maps/modelArt';
import {Army} from '../../maps/terrain';
import {ArtService} from '../../services/art.service';

/** One of the map's pictures as decoration, in the color of an army. */
@Component({
  selector: 'wars-sprite',
  template: `<canvas #canvas class="pixelated block w-full h-full object-contain object-bottom" aria-hidden="true"></canvas>`,
  host: { class: 'inline-block w-8 h-8 shrink-0' }
})
export class SpriteComponent {
  readonly name = input.required<SpriteName>();
  readonly army = input(Army.OrangeStar);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const art = inject(ArtService).page;
    effect(() => {
      const pictures = art();
      if (pictures !== undefined) drawPicture(this.canvas().nativeElement, paintSprite(this.name(), this.army(), pictures));
    });
  }
}
