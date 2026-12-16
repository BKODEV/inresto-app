import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withNavigationErrorHandler } from '@angular/router';
import { provideClientHydration, withEventReplay, withNoIncrementalHydration } from '@angular/platform-browser';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideEchartsCore } from 'ngx-echarts';
import { firstValueFrom, of, timeout } from 'rxjs';

import { routes } from './app.routes';
import { gererErreurNavigation } from './core/navigation/erreur-navigation';
import { authInterceptor } from './core/auth/auth.interceptor';
import { AuthService } from './core/auth/auth.service';
import { loadEchartsCore } from './shared/chart/echarts-core';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      // Une navigation en échec restait muette : le clic « ne faisait rien ».
      withNavigationErrorHandler(gererErreurNavigation),
    ),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    provideClientHydration(withEventReplay(), withNoIncrementalHydration()),
    // ECharts chargé paresseusement, modules tree-shakés (cf. echarts-core.ts).
    provideEchartsCore({ echarts: loadEchartsCore }),
    // Rôles et permissions rechargés à chaque ouverture de l'app, avant la
    // première navigation, pour que les gardes et le menu soient à jour.
    // L'API qui tarde ne bloque pas le démarrage plus de 4 s.
    provideAppInitializer(() => {
      const auth = inject(AuthService);
      auth.surveillerProfil();
      return firstValueFrom(auth.rafraichirProfil().pipe(timeout({ first: 4000, with: () => of(null) })));
    }),
  ],
};
