import { Component, computed, ElementRef, EventEmitter, inject, Input, Output, signal, viewChild } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SpriteComponent } from '../component/sprite/sprite.component';
import { GameVariant } from '../emulator/link/awProtocol';
import { GAME_NAMES } from '../maps/mapFile';
import { ArtService, PageArt } from '../services/art.service';
import { ARTIST_URL, HARDWARE_URL, LAUNCHER_URL, SITE_NAME, SOURCE_URL } from '../shared/site';

// Whether this client was opened from the GB Link launcher (?from=gblink-launcher).
// Captured at module load — before Angular's router runs its initial navigation,
// which strips the query param from the URL. We also remember it in sessionStorage
// so the state survives page reloads (the URL no longer carries ?from by then).
// sessionStorage is per-tab and clears when the tab closes, so a fresh tab opened
// straight to this client won't show the button.
const FROM_LAUNCHER = (() => {
  const KEY = 'gblink-from-launcher';
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('from') === 'gblink-launcher';
    if (fromUrl) sessionStorage.setItem(KEY, '1');
    return fromUrl || sessionStorage.getItem(KEY) === '1';
  } catch {
    return new URLSearchParams(window.location.search).get('from') === 'gblink-launcher';
  }
})();

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, SpriteComponent],
  templateUrl: './sidebar.component.html',
  host: { '(window:resize)': 'closeArtMenu()' },
})
export class SidebarComponent {
  @Input() dark = false;
  @Output() themeToggle = new EventEmitter<void>();

  // When this client was opened from the GB Link launcher (?from=gblink-launcher),
  // show a "Return to Launcher" sidebar item so users can hop back to it.
  protected readonly launcherUrl = LAUNCHER_URL;
  protected readonly fromLauncher = FROM_LAUNCHER;
  protected readonly siteName = SITE_NAME.split(' ');
  protected readonly sourceUrl = SOURCE_URL;
  protected readonly hardwareUrl = HARDWARE_URL;
  protected readonly artistUrl = ARTIST_URL;

  protected readonly art = inject(ArtService);
  protected readonly artChoices = computed<{ value: PageArt; title: string; isHere: boolean }[]>(() => [
    { value: 'models', title: '3D Models', isHere: true },
    ...[GameVariant.Aw1, GameVariant.Aw2].map(game => ({ value: game, title: GAME_NAMES[game], isHere: this.art.hasGame(game) })),
  ]);
  protected readonly hasGameArt = computed(() => this.artChoices().some(({ value, isHere }) => value !== 'models' && isHere));

  protected readonly isArtMenuOpen = signal(false);
  private readonly artButton = viewChild.required<ElementRef<HTMLElement>>('artButton');
  private readonly artMenu = viewChild.required<ElementRef<HTMLElement>>('artMenu');

  /** Puts the choices beside the menu, level with their button. They grow away from the nearer end of the screen. */
  protected placeArtMenu(event: Event): void {
    const isOpening = (event as ToggleEvent).newState === 'open';
    this.isArtMenuOpen.set(isOpening);
    if (!isOpening) return;
    const button = this.artButton().nativeElement, { style } = this.artMenu().nativeElement;
    const { top, bottom } = button.getBoundingClientRect();
    const isLow = bottom > window.innerHeight / 2;
    style.top = isLow ? 'auto' : `${top}px`;
    style.bottom = isLow ? `${window.innerHeight - bottom}px` : 'auto';
    style.setProperty('--beside', `${button.parentElement!.getBoundingClientRect().right}px`);
  }

  protected closeArtMenu(): void {
    this.artMenu().nativeElement.hidePopover();
  }

  protected chooseArt(art: PageArt): void {
    this.art.choose(art);
    this.closeArtMenu();
  }
}
