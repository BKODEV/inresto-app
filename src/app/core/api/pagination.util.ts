import { EMPTY, Observable, expand, reduce } from 'rxjs';

import { Pagination } from './api.types';

/** Une page d'une liste paginée par l'API. */
export interface PageDe<T> {
  items: T[];
  pagination: Pagination;
}

/**
 * Lit une liste paginée en entier, page après page, et la rend d'un bloc.
 *
 * Pour les écrans et sélecteurs qui doivent tout voir (référentiel des matières,
 * état du stock d'un site) : un plafond `per_page` y masquerait silencieusement
 * les dernières lignes dès que le référentiel grossit.
 */
export function toutesLesPages<T>(
  page: (numero: number) => Observable<PageDe<T>>,
): Observable<T[]> {
  return page(1).pipe(
    expand((p) =>
      p.pagination.page_courante < p.pagination.derniere_page
        ? page(p.pagination.page_courante + 1)
        : EMPTY,
    ),
    reduce((tout, p) => tout.concat(p.items), [] as T[]),
  );
}
