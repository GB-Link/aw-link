import {Component, effect, ElementRef, inject, input, viewChild} from '@angular/core';
import {DesignMap} from '../../maps/mapData';
import {paintTerrain} from '../../maps/mapPainter';
import {drawPicture, halved} from '../../maps/pictureUrl';
import {mapTerrain} from '../../maps/terrain';
import {ArtService} from '../../services/art.service';
import {PaintQueueService} from '../../services/paintQueue.service';

/** A design map as a picture, in the art of its game. */
@Component({
  selector: 'wars-map-preview',
  template: `<canvas #canvas class="block w-full h-auto aspect-3/2" role="img" [attr.aria-label]="'Map ' + map().info.name"></canvas>`,
  host: { class: 'block' }
})
export class MapPreviewComponent {
  readonly map = input.required<DesignMap>();
  /** Whether it is shown as large as the screen takes it. */
  readonly large = input(false);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const art = inject(ArtService), queue = inject(PaintQueueService);
    effect(onCleanup => {
      const map = this.map(), pictures = art.ofGame(map.variant), isLarge = this.large(), canvas = this.canvas().nativeElement;
      if (!pictures) return;
      onCleanup(queue.add(() => {
        const picture = paintTerrain(mapTerrain(map), pictures);
        drawPicture(canvas, picture.smooth && !isLarge ? halved(picture) : picture);
      }));
    });
  }
}
