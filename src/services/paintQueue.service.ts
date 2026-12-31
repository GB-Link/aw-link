import {inject, Injectable, NgZone} from '@angular/core';

/** Paints large pictures one after another and lets the page show each of them before it goes on with the next. */
@Injectable({ providedIn: 'root' })
export class PaintQueueService {
  private readonly zone = inject(NgZone);
  private readonly waiting = new Set<() => void>();
  private isPainting = false;

  /** Returns what takes the picture out again, in case it isn't wanted anymore. */
  add(paint: () => void): () => void {
    this.waiting.add(paint);
    if (!this.isPainting) {
      this.isPainting = true;
      this.zone.runOutsideAngular(() => setTimeout(() => this.next()));
    }
    return () => this.waiting.delete(paint);
  }

  private next(): void {
    const [paint] = this.waiting;
    this.isPainting = !!paint;
    if (!paint) return;
    this.waiting.delete(paint);
    setTimeout(() => this.next());
    paint();
  }
}
