import { HttpClient } from '@angular/common/http';
import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Observable, catchError, map, of, tap } from 'rxjs';

import { environment } from '../../../environments/environment';
import { ApiMessage, AuthUser, LoginRequest, LoginResponse, MeResponse } from './auth.models';
import { AUTH_TOKEN_STORAGE_KEY, AUTH_USER_STORAGE_KEY, SUPER_ADMIN_ROLE } from './auth.tokens';

/** Délai minimal entre deux rechargements du profil au retour sur l'onglet. */
const DELAI_RAFRAICHISSEMENT_MS = 60_000;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  private readonly _token = signal<string | null>(this.readStorage(AUTH_TOKEN_STORAGE_KEY));
  private readonly _user = signal<AuthUser | null>(this.parseStoredUser());
  private dernierRafraichissement = 0;

  readonly token = this._token.asReadonly();
  readonly user = this._user.asReadonly();
  readonly isAuthenticated = computed(() => this._token() !== null);

  /** Le super-admin détient implicitement toutes les permissions. */
  readonly isSuperAdmin = computed(() => this._user()?.roles.includes(SUPER_ADMIN_ROLE) ?? false);

  /**
   * Une entrée sans permission est visible par tout utilisateur connecté.
   * Le super-admin a accès à tout sans vérification.
   * Sinon, l'utilisateur doit détenir la permission correspondante.
   */
  hasPermission(permission?: string): boolean {
    if (!permission || this.isSuperAdmin()) {
      return true;
    }
    return this._user()?.permissions.includes(permission) ?? false;
  }

  /**
   * Vrai si l'utilisateur détient AU MOINS UNE des permissions fournies.
   * Utile pour une entrée de navigation qui ouvre plusieurs écrans gardés
   * séparément (ex. « Stock & inventaire » = `stock.view` OU `inventaire.view`).
   */
  hasAnyPermission(permissions?: string | string[]): boolean {
    if (!permissions || this.isSuperAdmin()) {
      return true;
    }
    if (!Array.isArray(permissions)) {
      return this.hasPermission(permissions);
    }
    return permissions.length === 0 || permissions.some((p) => this.hasPermission(p));
  }

  login(payload: LoginRequest): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${environment.apiUrl}/auth/login`, payload)
      .pipe(tap((res) => this.persistSession(res.data.token, res.data.user)));
  }

  me(): Observable<MeResponse> {
    return this.http
      .get<MeResponse>(`${environment.apiUrl}/auth/me`)
      .pipe(tap((res) => this.setUser(res.data)));
  }

  /**
   * Recharge rôles, permissions et sites depuis l'API. Le profil gardé en
   * localStorage date du login : sans ce rechargement, une permission donnée
   * ou retirée au rôle n'apparaîtrait qu'après une reconnexion.
   *
   * Sans session, ou si l'API ne répond pas, le profil courant est conservé
   * (un 401 est traité par l'intercepteur, qui déconnecte).
   */
  rafraichirProfil(): Observable<AuthUser | null> {
    if (!this.isBrowser || !this.isAuthenticated()) {
      return of(null);
    }
    this.dernierRafraichissement = Date.now();
    return this.me().pipe(
      map((res) => res.data),
      catchError(() => of(null)),
    );
  }

  /**
   * Recharge le profil quand l'onglet revient au premier plan (au plus une
   * fois par minute) : une caisse ouverte toute la journée suit ainsi les
   * changements de rôle sans rechargement de page.
   */
  surveillerProfil(): void {
    if (!this.isBrowser) {
      return;
    }
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - this.dernierRafraichissement >= DELAI_RAFRAICHISSEMENT_MS
      ) {
        this.rafraichirProfil().subscribe();
      }
    });
  }

  logout(): Observable<ApiMessage> {
    return this.http
      .post<ApiMessage>(`${environment.apiUrl}/auth/logout`, {})
      .pipe(tap(() => this.clearSession()));
  }

  /**
   * Route publique : consomme le token reçu par email (lien déclenché par un
   * administrateur) et applique le nouveau mot de passe choisi par l'utilisateur.
   */
  resetPassword(payload: {
    email: string;
    token: string;
    password: string;
    password_confirmation: string;
  }): Observable<ApiMessage> {
    return this.http.post<ApiMessage>(`${environment.apiUrl}/auth/reset-password`, payload);
  }

  clearSession(): void {
    this._token.set(null);
    this._user.set(null);
    if (this.isBrowser) {
      localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      localStorage.removeItem(AUTH_USER_STORAGE_KEY);
    }
  }

  private persistSession(token: string, user: AuthUser): void {
    this._token.set(token);
    this._user.set(user);
    if (this.isBrowser) {
      localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
    }
  }

  private setUser(user: AuthUser): void {
    this._user.set(user);
    if (this.isBrowser) {
      localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
    }
  }

  private readStorage(key: string): string | null {
    if (!this.isBrowser) {
      return null;
    }
    return localStorage.getItem(key);
  }

  private parseStoredUser(): AuthUser | null {
    const raw = this.readStorage(AUTH_USER_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  }
}
