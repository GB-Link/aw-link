import {Component, computed, inject, Injectable, Input} from '@angular/core';
import {COUNTRY} from '../../maps/country';
import {paintTerrain} from '../../maps/mapPainter';
import {pictureUrl} from '../../maps/pictureUrl';
import {ArtService} from '../../services/art.service';

/** The strip of battlefield, painted once for all pages. */
@Injectable({ providedIn: 'root' })
class CountryPicture {
  private readonly art = inject(ArtService).page;
  readonly picture = computed(() => {
    const art = this.art(), picture = art && paintTerrain(COUNTRY, art);
    return picture && { background: `url(${pictureUrl(picture)})`, scaling: picture.smooth ? 'auto' : 'pixelated' };
  });
}

/** A page's title on a strip of battlefield. */
@Component({
  selector: 'wars-country',
  template: `
    <div class="country" [style.background-image]="picture()?.background" [style.image-rendering]="picture()?.scaling" [style.background-position-x]="offset">
      <div class="title-plate"><h1 class="outlined">{{ heading }}</h1></div>
    </div>
  `
})
export class CountryComponent {
  @Input({ required: true }) heading = '';
  /** Moves the strip along, so each page looks onto another part of it. */
  @Input() offset = '0';

  protected readonly picture = inject(CountryPicture).picture;
}
