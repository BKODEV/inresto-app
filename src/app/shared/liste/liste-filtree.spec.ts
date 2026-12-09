import { signal } from '@angular/core';

import { ListeFiltree, comparer } from './liste-filtree';

interface Ligne {
  libelle: string;
  categorie: string | null;
  statut: 'actif' | 'inactif';
  prix: number | null;
}

const LIGNES: Ligne[] = [
  { libelle: 'Œufs', categorie: 'Crèmerie', statut: 'actif', prix: 100 },
  { libelle: 'Côte de porc', categorie: 'Viandes', statut: 'actif', prix: 5000 },
  { libelle: 'ail', categorie: 'Légumes', statut: 'inactif', prix: null },
  { libelle: 'Bœuf haché', categorie: 'Viandes', statut: 'actif', prix: 6950 },
];

function liste() {
  return new ListeFiltree<Ligne>({
    source: signal(LIGNES),
    texte: (l) => [l.libelle, l.categorie],
    colonnes: { libelle: (l) => l.libelle, prix: (l) => l.prix },
    triParDefaut: { cle: 'libelle', sens: 'asc' },
    filtres: {
      statut: (l, v) => l.statut === v,
      categorie: (l, v) => l.categorie === v,
    },
  });
}

describe('ListeFiltree', () => {
  it('trie par défaut dans l’ordre alphabétique français, sans tenir compte de la casse', () => {
    expect(liste().resultat().map((l) => l.libelle)).toEqual(['ail', 'Bœuf haché', 'Côte de porc', 'Œufs']);
  });

  it('cherche sans accents, sur plusieurs mots et plusieurs champs', () => {
    const l = liste();
    l.recherche.set('cote');
    expect(l.resultat().map((x) => x.libelle)).toEqual(['Côte de porc']);

    l.recherche.set('viandes boeuf');
    expect(l.resultat().map((x) => x.libelle)).toEqual(['Bœuf haché']);
    expect(l.restreinte()).toBe(true);
  });

  it('combine les filtres, et une valeur vide ne filtre pas', () => {
    const l = liste();
    l.filtrer('statut', 'actif');
    l.filtrer('categorie', 'Viandes');
    expect(l.resultat()).toHaveLength(2);

    l.filtrer('categorie', '');
    expect(l.resultat()).toHaveLength(3);
  });

  it('inverse le sens au second clic et garde les vides en fin de liste', () => {
    const l = liste();
    l.trierPar('prix');
    expect(l.resultat().map((x) => x.prix)).toEqual([100, 5000, 6950, null]);

    l.trierPar('prix');
    expect(l.resultat().map((x) => x.prix)).toEqual([6950, 5000, 100, null]);
  });

  it('réinitialise recherche, filtres et tri', () => {
    const l = liste();
    l.recherche.set('x');
    l.filtrer('statut', 'inactif');
    l.trierPar('prix');

    l.reinitialiser();

    expect(l.restreinte()).toBe(false);
    expect(l.tri()).toEqual({ cle: 'libelle', sens: 'asc' });
    expect(l.resultat()).toHaveLength(4);
  });

  it('compare nombres, textes avec chiffres et dates ISO', () => {
    expect(comparer('Table 2', 'Table 10')).toBeLessThan(0);
    expect(comparer('2026-12-04', '2026-11-30')).toBeGreaterThan(0);
  });
});
