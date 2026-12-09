import { Signal, computed, signal } from '@angular/core';

import { normaliserRecherche } from '../recherche-select/recherche-select.component';

export type SensTri = 'asc' | 'desc';

export interface Tri {
  cle: string;
  sens: SensTri;
}

/** Valeur comparable d'une colonne : texte, nombre, date ISO, booléen. */
export type ValeurTri = string | number | boolean | null | undefined;

export interface OptionsListe<T> {
  /** Les éléments, tels que chargés. */
  source: Signal<T[]>;
  /** Textes dans lesquels chercher (libellé, code, catégorie…). */
  texte: (item: T) => (string | null | undefined)[];
  /** Colonnes triables : clé → valeur comparée. */
  colonnes: Record<string, (item: T) => ValeurTri>;
  /** Ordre par défaut, rétabli par « Réinitialiser ». */
  triParDefaut: Tri;
  /** Filtres : clé → prédicat, appliqué quand une valeur est choisie (chaîne non vide). */
  filtres?: Record<string, (item: T, valeur: string) => boolean>;
}

const COLLATEUR = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

/** Compare deux valeurs ; les vides vont toujours en fin de liste. */
export function comparer(a: ValeurTri, b: ValeurTri): number {
  const videA = a === null || a === undefined || a === '';
  const videB = b === null || b === undefined || b === '';
  if (videA || videB) {
    return videA === videB ? 0 : videA ? 1 : -1;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  return COLLATEUR.compare(String(a), String(b));
}

/**
 * Liste filtrée et triée côté client, pilotée par signaux : recherche sans
 * accents, filtres nommés, tri par colonne (clic : croissant, puis décroissant).
 *
 * Les écrans de liste chargent toutes les lignes (voir `toutesLesPages`) : filtrer
 * et trier ici est instantané et ne demande rien à l'API.
 */
export class ListeFiltree<T> {
  readonly recherche = signal('');
  readonly valeursFiltres = signal<Record<string, string>>({});
  readonly tri;

  /** Vrai dès qu'une recherche ou un filtre restreint la liste. */
  readonly restreinte = computed(
    () =>
      normaliserRecherche(this.recherche()) !== '' ||
      Object.values(this.valeursFiltres()).some((v) => v !== ''),
  );

  readonly resultat = computed(() => {
    const termes = normaliserRecherche(this.recherche()).split(/\s+/).filter(Boolean);
    const filtres = Object.entries(this.valeursFiltres()).filter(([, v]) => v !== '');
    const { cle, sens } = this.tri();
    const colonne = this.options.colonnes[cle];

    const retenus = this.options.source().filter((item) => {
      if (termes.length > 0) {
        const texte = normaliserRecherche(this.options.texte(item).filter(Boolean).join(' '));
        if (!termes.every((terme) => texte.includes(terme))) {
          return false;
        }
      }
      return filtres.every(([nom, valeur]) => this.options.filtres?.[nom]?.(item, valeur) ?? true);
    });

    if (!colonne) {
      return retenus;
    }
    const signe = sens === 'asc' ? 1 : -1;
    return [...retenus].sort((a, b) => {
      const va = colonne(a);
      const vb = colonne(b);
      const vide = (v: ValeurTri) => v === null || v === undefined || v === '';
      // Les vides restent en fin de liste, quel que soit le sens.
      if (vide(va) || vide(vb)) {
        return comparer(va, vb);
      }
      return signe * comparer(va, vb);
    });
  });

  constructor(private readonly options: OptionsListe<T>) {
    this.tri = signal<Tri>(options.triParDefaut);
  }

  filtre(nom: string): string {
    return this.valeursFiltres()[nom] ?? '';
  }

  filtrer(nom: string, valeur: string | number | null | undefined): void {
    this.valeursFiltres.update((v) => ({ ...v, [nom]: valeur === null || valeur === undefined ? '' : String(valeur) }));
  }

  /** Clic sur un en-tête : trie par cette colonne, ou inverse le sens si elle l'est déjà. */
  trierPar(cle: string): void {
    this.tri.update((t) =>
      t.cle === cle ? { cle, sens: t.sens === 'asc' ? 'desc' : 'asc' } : { cle, sens: 'asc' },
    );
  }

  reinitialiser(): void {
    this.recherche.set('');
    this.valeursFiltres.set({});
    this.tri.set(this.options.triParDefaut);
  }
}
