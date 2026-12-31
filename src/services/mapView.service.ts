import {Injectable, signal} from '@angular/core';

const VIEW_KEY = 'wars-map-view';

/** How a map is shown when it is opened: as a picture, or in 3D. */
@Injectable({ providedIn: 'root' })
export class MapViewService {
  private readonly in3d = signal(readChoice());
  readonly is3d = this.in3d.asReadonly();

  choose(is3d: boolean): void {
    this.in3d.set(is3d);
    try {
      localStorage.setItem(VIEW_KEY, is3d ? '3d' : '2d');
    } catch { /* storage blocked */ }
  }

  /** Back to the picture for now; the player's choice stays. */
  leave3d(): void {
    this.in3d.set(false);
  }
}

function readChoice(): boolean {
  try {
    return localStorage.getItem(VIEW_KEY) === '3d';
  } catch {
    return false;
  }
}
