import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { ListeFiltree } from './liste-filtree';

/**
 * Barre au-dessus d'une liste : recherche, filtres (projetés), nombre de
 * résultats et remise à zéro.
 *
 *   <app-barre-filtres [liste]="liste" placeholder="Rechercher un produit…">
 *     <select class="field-select" …>…</select>
 *   </app-barre-filtres>
 */
@Component({
  selector: 'app-barre-filtres',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filters">
      @if (rechercheVisible()) {
        <input
          class="field-input filter-search"
          type="search"
          [placeholder]="placeholder()"
          [value]="liste().recherche()"
          (input)="liste().recherche.set($any($event.target).value)"
        />
      }
      <ng-content />
      <span class="filters-compte">
        {{ liste().resultat().length }}
        @if (liste().restreinte()) {
          sur {{ total() }}
        }
        résultat{{ liste().resultat().length > 1 ? 's' : '' }}
      </span>
      @if (liste().restreinte()) {
        <button class="btn btn-secondary" type="button" (click)="liste().reinitialiser()">
          Réinitialiser
        </button>
      }
    </div>
  `,
})
export class BarreFiltresComponent<T> {
  readonly liste = input.required<ListeFiltree<T>>();
  /** Nombre d'éléments avant filtrage. */
  readonly total = input.required<number>();
  readonly placeholder = input('Rechercher…');
  /** Faux pour une liste sans texte à chercher (sessions numérotées) : seuls les filtres restent. */
  readonly rechercheVisible = input(true);
}
