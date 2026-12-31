import { Component, DestroyRef, effect, inject, OnInit } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { SidebarComponent } from './sidebar.component';
import { SITE_NAME } from '../shared/site';
import { GameArt } from '../maps/gameArt';
import { paintSprite } from '../maps/mapPainter';
import { pictureUrl } from '../maps/pictureUrl';
import { Army } from '../maps/terrain';
import { ArtService } from '../services/art.service';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

const THEME_KEY = 'wars-theme';
const THEME_LIGHT = 'wars';
const THEME_DARK = 'wars-dark';
const ICON = 'favicon.png';

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [RouterOutlet, SidebarComponent],
  templateUrl: './layout.component.html'
})
export class LayoutComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly siteName = SITE_NAME;
  protected menuOpen = false;
  protected isDark = document.documentElement.getAttribute('data-theme') === THEME_DARK;

  constructor() {
    const art = inject(ArtService).page, icon = document.querySelector<HTMLLinkElement>('link[rel=icon]');
    // The tank of the logo, also on the browser's tab
    effect(() => {
      const pictures = art();
      if (icon && pictures) icon.href = pictures instanceof GameArt ? pictureUrl(paintSprite('tank', Army.OrangeStar, pictures), 4) : ICON;
    });
  }

  ngOnInit(): void {
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => {
      this.menuOpen = false;
    });
  }

  protected toggleMenu(): void {
    this.menuOpen = !this.menuOpen;
  }

  protected closeMenu(): void {
    this.menuOpen = false;
  }

  protected toggleTheme(): void {
    this.isDark = !this.isDark;
    const theme = this.isDark ? THEME_DARK : THEME_LIGHT;
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
    }
  }
}
