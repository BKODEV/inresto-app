import { Statut } from '../api.types';
import { CategorieMatierePremiere } from '../categorie-matiere-premiere/categorie-matiere-premiere.model';
import { UniteDeMesure } from '../unite-de-mesure/unite-de-mesure.model';

export interface MatierePremiere {
  id: number;
  categorie_id: number;
  unite_de_mesure_id: number;
  libelle: string;
  /** Décimaux renvoyés sous forme de chaîne par l'API (cast Laravel). */
  seuil_alerte_stock: string;
  gestion_peremption: boolean;
  /** Lecture seule — alimenté par le StockService, jamais modifiable via le CRUD. */
  stock_courant: string;
  /** Lecture seule — prix moyen pondéré. */
  pmp: string;
  statut: Statut;
  /**
   * Déjà utilisée (stock, fiches, catalogue…) : l'unité ne change plus par le
   * formulaire, seulement par « Changer l'unité » avec un facteur de conversion.
   * Absent quand l'API ne l'a pas calculé (réponse de création).
   */
  unite_verrouillee?: boolean;
  categorie?: CategorieMatierePremiere;
  unite?: UniteDeMesure;
  created_at: string;
  updated_at: string;
}

export interface CreateMatierePremierePayload {
  categorie_id: number;
  unite_de_mesure_id: number;
  libelle: string;
  seuil_alerte_stock?: number | null;
  gestion_peremption?: boolean;
  statut?: Statut;
}

export interface UpdateMatierePremierePayload extends Partial<CreateMatierePremierePayload> {}

/** 1 unité actuelle = `facteur` unités nouvelles. */
export interface ChangementUnitePayload {
  unite_de_mesure_id: number;
  facteur: number;
}

/** Effet d'un changement d'unité, calculé par l'API sans rien écrire. */
export interface ApercuChangementUnite {
  ancienne_unite: { id: number; symbole: string };
  nouvelle_unite: { id: number; symbole: string };
  facteur: number;
  seuil_alerte: { avant: number; apres: number };
  stocks: {
    site: string;
    stock_avant: number;
    stock_apres: number;
    pmp_avant: number;
    pmp_apres: number;
  }[];
  fiches_techniques: number;
  sous_recettes: number;
  catalogue_fournisseur: number;
  inventaires_en_cours: number;
  /** Quantités non nulles que ce facteur ramènerait à zéro : le changement sera refusé. */
  quantites_perdues: string[];
}
