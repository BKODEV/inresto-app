import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { ListeFiltree } from './liste-filtree';

/**
 * En-tête de colonne triable : `<th [appTri]="'libelle'" [liste]="liste">Libellé</th>`.
 * Un clic trie par la colonne (croissant), un second inverse le sens.
 */
@Component({
  selector: 'th[appTri]',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'th-tri',
    '[class.th-tri-actif]': 'actif()',
    '[attr.aria-sort]': "actif() ? (sens() === 'asc' ? 'ascending' : 'descending') : 'none'",
    '(click)': 'liste().trierPar(appTri())',
  },
  template: `<ng-content /><span class="tri-fleche" aria-hidden="true">{{
    actif() ? (sens() === 'asc' ? '▲' : '▼') : '↕'
  }}</span>`,
})
export class TriColonneComponent<T> {
  readonly appTri = input.required<string>();
  readonly liste = input.required<ListeFiltree<T>>();

  readonly actif = computed(() => this.liste().tri().cle === this.appTri());
  readonly sens = computed(() => this.liste().tri().sens);
}
