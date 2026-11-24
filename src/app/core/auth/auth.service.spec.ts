import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { environment } from '../../../environments/environment';
import { AuthService } from './auth.service';
import { AuthUser } from './auth.models';
import { AUTH_TOKEN_STORAGE_KEY, AUTH_USER_STORAGE_KEY } from './auth.tokens';

function utilisateur(permissions: string[], roles = ['caissier']): AuthUser {
  return { id: 'u1', nom: 'Kone', prenom: 'Awa', roles, permissions } as unknown as AuthUser;
}

/**
 * Le profil en localStorage date du login : ces tests verrouillent son
 * rechargement, sans lequel un changement de rôle exigeait une reconnexion.
 */
describe('AuthService — rafraîchissement du profil', () => {
  let http: HttpTestingController;

  function creerService(): AuthService {
    TestBed.configureTestingModule({
      providers: [AuthService, provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    return TestBed.inject(AuthService);
  }

  beforeEach(() => {
    localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, 'jeton');
    localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(utilisateur(['commande_client.view'])));
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    localStorage.removeItem(AUTH_USER_STORAGE_KEY);
    TestBed.resetTestingModule();
  });

  it('remplace les permissions du login par celles du rôle actuel', () => {
    const auth = creerService();
    expect(auth.hasPermission('paiement.create')).toBe(false);

    auth.rafraichirProfil().subscribe();
    http
      .expectOne(`${environment.apiUrl}/auth/me`)
      .flush({ message: 'ok', data: utilisateur(['paiement.create']) });

    expect(auth.hasPermission('paiement.create')).toBe(true);
    expect(auth.hasPermission('commande_client.view')).toBe(false);
    expect(JSON.parse(localStorage.getItem(AUTH_USER_STORAGE_KEY)!).permissions).toEqual(['paiement.create']);
  });

  it('garde le profil courant si l’API ne répond pas', () => {
    const auth = creerService();
    let resultat: AuthUser | null | undefined;

    auth.rafraichirProfil().subscribe((u) => (resultat = u));
    http.expectOne(`${environment.apiUrl}/auth/me`).flush(null, { status: 500, statusText: 'Erreur' });

    expect(resultat).toBeNull();
    expect(auth.hasPermission('commande_client.view')).toBe(true);
  });

  it('n’appelle pas l’API sans session', () => {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    const auth = creerService();
    let resultat: AuthUser | null | undefined;

    auth.rafraichirProfil().subscribe((u) => (resultat = u));

    http.expectNone(`${environment.apiUrl}/auth/me`);
    expect(resultat).toBeNull();
  });
});
