import { Caisse } from '../caisse/caisse.model';

export type StatutSessionCaisse = 'ouverte' | 'fermee';

/**
 * Un manquant est de l'argent parti (erreur de rendu, paiement non saisi) ; un
 * excédent signale plutôt une vente encaissée sans note ouverte. « Toléré » est
 * un écart sous le seuil configuré pour le site — avec de la petite monnaie on
 * ne tombe jamais pile.
 */
export type EcartSens = 'non_rapproche' | 'juste' | 'tolere' | 'excedent' | 'manquant';

/**
 * Un contenant et son verdict : ce que le système attendait, ce qu'on y a
 * constaté, l'écart.
 *
 * Un mode de paiement désigne un endroit où l'argent s'accumule — le tiroir
 * pour les espèces, le terminal pour la carte, la pochette pour les chèques.
 * `montant_constate` est nul tant que personne ne l'a déclaré : tous les
 * contenants ne sont pas vérifiables le soir même.
 */
export interface RapprochementCaisse {
  id: number;
  mode_de_paiement_id: number;
  mode?: string;
  compte_en_caisse?: boolean;
  montant_theorique: string;
  montant_constate: string | null;
  ecart: string | null;
  ecart_sens: EcartSens;
}

export interface SessionCaisse {
  id: number;
  caisse_id: number;
  user_id: string;
  ouvert_le: string;
  fonds_initial: string;
  ferme_le: string | null;
  montant_theorique: string | null;
  montant_reel: string | null;
  ecart: string | null;
  /**
   * Ce qui manque entre le compte de la session précédente et l'ouverture de
   * celle-ci, versements déduits. Zéro = transition conforme (passage de main à
   * main, ou versement qui explique la différence). Null = rien à comparer.
   */
  ecart_ouverture: string | null;
  /**
   * Rattrapage d'un intervalle passé : vit à côté de la session du jour, tout
   * ce qui s'y saisit est daté à son ouverture. Réservé à
   * `session_caisse.saisie_differee`.
   */
  saisie_differee?: boolean;
  /** Fermée en voyant le théorique : une correction, pas un comptage à l'aveugle. */
  fermeture_theorique_visible?: boolean;
  /**
   * Sens de l'écart, calculé par l'API : il dépend de la tolérance du site, que
   * le front n'a pas sous la main. Absent tant que la session est ouverte.
   */
  ecart_sens?: EcartSens;
  /**
   * Encaissé sur la session sans passer par le tiroir (virement, chèque, carte).
   * Explique qu'une caisse presque vide puisse afficher un écart nul. Fourni
   * seulement sur les sessions fermées.
   */
  montant_hors_caisse?: string;
  /** Qui a signé la fermeture — pas forcément qui a ouvert (relève d'équipe). */
  ferme_par?: string | null;
  /** Un par mode de paiement actif, figé à la fermeture. */
  rapprochements?: RapprochementCaisse[];
  statut: StatutSessionCaisse;
  /** Renseigné = fermée sans que tout soit compté, et voici pourquoi. */
  motif_forcage: string | null;
  notes: string | null;
  caisse?: Caisse;
  user?: { id: string; nom: string; prenom: string };
}

export interface OuvrirSessionPayload {
  caisse_id: number;
  fonds_initial?: number;
}

/** Ce qu'on a constaté dans un contenant. Absent = non rapproché. */
export interface ConstatParMode {
  mode_de_paiement_id: number;
  montant_constate: number | null;
}

/** Ouverture d'une saisie différée, à une date passée. */
export interface OuvrirSessionDiffereePayload {
  caisse_id: number;
  /** ISO 8601, dans le passé (au plus 31 jours par défaut). */
  ouvert_le: string;
  fonds_initial?: number;
  notes?: string | null;
}

export interface FermerSessionPayload {
  rapprochements: ConstatParMode[];
  /** Saisie différée seulement : la fin de la période rattrapée (ISO 8601). */
  date_fin?: string;
  /**
   * Fermer malgré des notes servies non réglées, reportées sur la session
   * suivante. Exige `session_caisse.reporter_impayes` et un motif.
   */
  reporter_impayes?: boolean;
  motif_report?: string | null;
  /** Passer outre le compte d'un contenant. Exige la permission dédiée. */
  forcer?: boolean;
  motif_forcage?: string | null;
  notes?: string | null;
}

/** Un contenant et ce qu'il devrait contenir, en cours de service. */
export interface ContenantPosition {
  mode_de_paiement_id: number;
  mode: string;
  compte_en_caisse: boolean;
  theorique: number;
}

export interface PourboireParServeur {
  user_id: string;
  serveur: string;
  montant: number;
}

/**
 * Ce que la caisse devrait contenir, là, maintenant — par opposition à
 * `montant_theorique`, qui n'existe qu'une fois la session fermée.
 *
 * Lecture réservée (`session_caisse.consulter_theorique`) et refusée au porteur
 * de la session tant qu'elle est ouverte : un montant affiché se recopie, et
 * celui qui comptera ce soir doit compter à l'aveugle.
 */
export interface PositionCaisse {
  session_caisse_id: number;
  caisse: string | null;
  ouverte: boolean;
  fonds_initial: number;
  versements_en_service: number;
  contenants: ContenantPosition[];
  total_en_tiroir: number;
  total_hors_tiroir: number;
  /**
   * Non nul seulement quand aucun mode actif n'alimente le tiroir : le fonds
   * n'a alors aucun contenant pour le porter et flotte hors ventilation.
   */
  fonds_non_ventile: number;
  pourboires_dus: {
    total: number;
    par_serveur: PourboireParServeur[];
  };
}

/** Saisie rapide d'une note complète dans une saisie différée. */
export interface NoteDiffereePayload {
  table_id: number;
  notes?: string | null;
  lignes: { produit_id: number; quantite: number }[];
  paiements: { mode_de_paiement_id: number; montant: number; appartement?: string | null }[];
}
