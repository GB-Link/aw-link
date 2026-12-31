import {afterNextRender, Component, effect, ElementRef, inject, input, NgZone, OnDestroy, output, signal, viewChild} from '@angular/core';
import {DesignMap} from '../../maps/mapData';
import type {MapScene} from '../../maps/mapScene';
import {mapTerrain} from '../../maps/terrain';
import {ARTIST_URL} from '../../shared/site';

/** A design map in 3D, to turn and to look at from close by. */
@Component({
  selector: 'wars-map-scene',
  template: `
    <div class="relative w-full aspect-square sm:aspect-3/2 max-h-[var(--scene-height,calc(100dvh-12rem))] overflow-hidden border-2 border-(--line) bg-linear-to-b from-(--sky) to-(--sky-low)">
      <canvas #canvas class="block w-full h-full cursor-grab active:cursor-grabbing" tabindex="0" role="img" [attr.aria-label]="'Map ' + map().info.name + ' in 3D. The arrow keys move it.'"></canvas>
      @if (!isReady()) {
        <p class="absolute inset-0 grid place-content-center font-display text-2xl text-white" role="status">Loading the 3D view</p>
      }
    </div>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <button type="button" class="btn btn-sm text-base" [disabled]="!isReady()" (click)="reset()">Whole map</button>
      <p class="min-w-0 grow basis-60">
        <span class="pointer-coarse:hidden">Drag to turn, drag with the right button to move, scroll to zoom.</span>
        <span class="hidden pointer-coarse:inline">Drag to turn, use two fingers to move and zoom.</span>
        @if (hasUnits()) { Pick a ground unit to see it move and attack. }
      </p>
      <p class="text-lg leading-tight">3D models by <a class="underline" [href]="artistUrl" target="_blank" rel="noopener">Nova Odos</a></p>
    </div>
  `,
  host: { class: 'flex flex-col gap-3' }
})
export class MapSceneComponent implements OnDestroy {
  readonly map = input.required<DesignMap>();
  /** The browser can't show it, or it didn't load. */
  readonly failed = output<void>();
  protected readonly isReady = signal(false);
  protected readonly hasUnits = signal(false);
  protected readonly artistUrl = ARTIST_URL;
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly zone = inject(NgZone);
  private readonly sizes = new ResizeObserver(() => this.fit());
  private scene: MapScene | null = null;
  private isGone = false;

  constructor() {
    effect(() => {
      const map = this.map();
      if (this.isReady()) this.show(map);
    });
    afterNextRender(() => void this.open());
  }

  ngOnDestroy(): void {
    this.isGone = true;
    this.sizes.disconnect();
    this.scene?.dispose();
  }

  protected reset(): void {
    this.scene?.resetView();
  }

  private async open(): Promise<void> {
    const canvas = this.canvas().nativeElement, isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      // It draws all the time, which is no reason for the page to look for changes
      const scene = await this.zone.runOutsideAngular(async () => (await import('../../maps/mapScene')).MapScene.open(canvas, isCalm));
      if (this.isGone) return scene.dispose();
      this.scene = scene;
      this.fit();
      this.sizes.observe(canvas.parentElement!);
      this.isReady.set(true);
    } catch (error) {
      console.error(error);
      if (!this.isGone) this.failed.emit();
    }
  }

  private show(map: DesignMap): void {
    this.scene?.show(mapTerrain(map));
    this.hasUnits.set(!!this.scene?.hasLivelyUnits);
  }

  private fit(): void {
    const { clientWidth, clientHeight } = this.canvas().nativeElement.parentElement!;
    this.scene?.resize(clientWidth, clientHeight);
  }
}
