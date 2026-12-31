import { Routes } from '@angular/router';
import { LayoutComponent } from '../layout/layout.component';
import { AwOnlineLinkComponent } from '../pages/awOnlineLink/awOnlineLink.component';

export const routes: Routes = [
  {
    path: '',
    component: LayoutComponent, // persistent sidebar
    children: [
      { path: 'advanceWarsLink', component: AwOnlineLinkComponent },
      { path: 'maps', loadComponent: () => import('../pages/maps/maps.component').then(page => page.MapsComponent) },
      { path: '**', redirectTo: 'advanceWarsLink' },
    ]
  }
];
