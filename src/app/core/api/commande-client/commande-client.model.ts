import { Statut } from '../api.types';
import { ModeDePaiement } from '../mode-de-paiement/mode-de-paiement.model';
import { Produit } from '../produit/produit.model';
import { SessionCaisse } from '../session-caisse/session-caisse.model';
import { TableSalle } from '../table/table.model';

export type StatutCommandeClient =
  'ouverte' | 'envoyee_en_cuisine' | 'servie' | 'encaissee' | 'annulee';

export type TypeRemise = 'pourcentage' | 'montant_fixe';
export type SortAnnulation = 'remise_en_stock' | 'perte';

export interface LigneCommandeClient {
  id: number;
  commande_client_id: number;
  produit_id: number;
  fiche_technique_id: number | null;
  quantite: number;
  prix_unitaire: string;
  commentaire: string | null;
  statut: Statut;
  /**
   * Horodatage du départ en cuisine, et identifiant du tour : les lignes d'un
   * même envoi le partagent. Null = encore au brouillon.
   */
  envoyee_le: string | null;
  /**
   * Annoncée prête au pass par la cuisine, pas encore emportée. Sépare le temps
   * du chef (`envoyee_le → prete_le`) de l'attente sous la lampe
   * (`prete_le → servie_le`). Réversible tant que la ligne n'est pas servie.
   */
  prete_le: string | null;
  /** Servie et déstockée. Un second service ne la reprend pas. */
  servie_le: string | null;
  /** Jamais partie en cuisine : se retire sans motif d'annulation. */
  retirable_sans_motif: boolean;
  /**
   * Ligne menu : porte le prix de la carte et ne part jamais en cuisine. Ses
   * plats sont des lignes à part, rattachées par `ligne_menu_id`.
   */
  est_menu: boolean;
  ligne_menu_id: number | null;
  /** Section du menu dont vient le plat (« Entrée »…), figée à la vente. */
  menu_section_libelle: string | null;
  produit?: Produit;
  composants?: LigneCommandeClient[];
}

export interface Paiement {
  id: number;
  commande_client_id: number;
  /** Renseignée si l'argent est entré dans une autre session que celle de la note. */
  session_caisse_id?: number | null;
  mode_de_paiement_id: number;
  user_id: string;
  /** Ce qui reste en tiroir, et qui compte dans le théorique de la session. */
  montant: string;
  /**
   * Ce que le client a laissé au serveur. Dans le tiroir, mais pas de la
   * recette : le bénéficiaire est le serveur de la note.
   */
  pourboire: string;
  /** Espèces tendues, quand il y a eu de la monnaie à rendre. */
  montant_recu: string | null;
  date_heure: string;
  reference_externe: string | null;
  mode_de_paiement?: ModeDePaiement;
}

export interface Remise {
  id: number;
  commande_client_id: number;
  user_id: string;
  type: TypeRemise;
  valeur: string;
  motif: string | null;
  date_heure: string;
}

/** Ligne du panier, telle qu'envoyée à l'API au moment de l'envoi en cuisine. */
export interface LigneAEnvoyer {
  produit_id: number;
  quantite: number;
  commentaire?: string | null;
  /** Plats choisis quand le produit est un menu : un élément par choix. */
  choix?: { section_id: number; produit_id: number }[];
}

/**
 * Un ticket de cuisine : les lignes d'une note parties ensemble.
 *
 * `envoyee_le` identifie le tour — les lignes d'un même envoi le partagent. Le
 * temps d'attente se compte depuis lui, et non depuis l'ouverture de la note :
 * c'est la production qui traîne, pas le fait que la table soit installée.
 */
export interface TourKds {
  commande_id: number;
  table: TableSalle | null;
  envoyee_le: string | null;
  lignes: LigneCommandeClient[];
}

/**
 * Un enlèvement au pass : ce qui est prêt pour UNE note et attend la salle.
 *
 * Groupé par note et non par tour, contrairement à {@link TourKds} : l'unité de
 * travail du runner est un voyage vers une table, pas un ticket. Deux tours
 * prêts pour la table 12 se prennent en un seul déplacement.
 */
export interface ServicePass {
  commande_id: number;
  table: TableSalle | null;
  /** L'annonce la plus ancienne de la note : depuis quand ça attend. */
  prete_le: string | null;
  lignes: LigneCommandeClient[];
}

/** Trace d'une vente corrigée ou annulée après coup. */
export interface CorrectionVente {
  id: number;
  type: 'correction' | 'annulation';
  motif: string;
  auteur?: string;
  avant: { montant_total: string };
  apres: { montant_total: string } | null;
  created_at: string;
}

/** État voulu d'une vente passée : ce qui n'y figure pas est retiré. */
export interface CorrigerVentePayload {
  motif: string;
  appartement?: string | null;
  lignes: { id: number | null; produit_id: number; quantite: number; prix_unitaire: number }[];
  paiements: { id: number | null; mode_de_paiement_id: number; montant: number }[];
}

export interface ResultatCorrection {
  commande: CommandeClient;
  /** Ce qu'il reste à vérifier à la main (stock, versements). */
  avertissements: string[];
}

export interface CommandeClient {
  id: number;
  table_id: number;
  /**
   * Numéro figé à l'ouverture de la note : un renommage de table ne réécrit pas
   * les documents déjà émis. À préférer à `table.numero` pour tout affichage
   * qui doit rester fidèle à la commande.
   */
  table_numero: string | null;
  session_caisse_id: number;
  user_id: string;
  /** Nom du serveur qui a ouvert la note. Présent quand la relation est chargée. */
  serveur?: string;
  reservation_id: number | null;
  appartement_id: string | null;
  appartement_nom: string | null;
  appartement_a_verifier: boolean;
  date_heure: string;
  statut: StatutCommandeClient;
  /**
   * Depuis quand la table attend son addition. Le seul repère qui distingue un
   * client au comptoir d'un client parti sans payer. Null tant que la note
   * n'est pas servie, et effacé si elle repart en cuisine.
   */
  servie_le: string | null;
  /** Qui a clôturé la note, et quand. Nuls tant qu'elle n'est pas encaissée. */
  encaisse_par: string | null;
  /** Nom du caissier. Présent quand la relation est chargée. */
  encaisse_par_nom?: string | null;
  encaisse_le: string | null;
  montant_total: string;
  montant_du: string;
  montant_paye: string;
  reste_a_payer: string;
  /** Vrai tant que rien n'a jamais garni la commande : abandon sans motif. */
  peut_etre_liberee: boolean;
  /** Impayé d'une session fermée : se règle dans la caisse du jour. */
  impaye_session_fermee?: boolean;
  /**
   * Place de la note dans la session demandée (`ventes_session_id`) : vendue
   * pendant elle, reportée à la suivante, reprise d'une plus ancienne, ou payée
   * d'avance ici et servie ailleurs.
   */
  situation_session?: 'vendue' | 'reportee' | 'reprise' | 'ailleurs';
  notes: string | null;
  table?: TableSalle;
  session_caisse?: SessionCaisse;
  lignes?: LigneCommandeClient[];
  paiements?: Paiement[];
  remises?: Remise[];
}

export interface CreateCommandePayload {
  table_id: number;
  session_caisse_id: number;
  reservation_id?: number | null;
  appartement_id?: string | null;
  appartement_nom?: string | null;
  appartement_a_verifier?: boolean;
  notes?: string | null;
}

export interface AjouterLignePayload {
  produit_id: number;
  quantite: number;
  commentaire?: string | null;
}

export interface StorePaiementPayload {
  mode_de_paiement_id: number;
  montant: number;
  /**
   * Espèces tendues. Distinct de `montant`, qui est ce qui demeure en caisse :
   * y inscrire le billet reçu gonflerait le fond théorique de la monnaie
   * rendue, et ferait apparaître un manquant à la fermeture.
   */
  /** Laissé au serveur : dans le tiroir, jamais dans le chiffre d'affaires. */
  pourboire?: number | null;
  montant_recu?: number | null;
  reference_externe?: string | null;
  /**
   * Séjour à facturer, exigé par un mode `exige_appartement` si la note ne le
   * porte pas encore. L'API le recopie sur la note.
   */
  appartement?: string | null;
}

export interface StoreRemisePayload {
  type: TypeRemise;
  valeur: number;
  motif?: string | null;
}

export interface AnnulerLignePayload {
  motif: string;
  sort?: SortAnnulation;
}

export interface AnnulerCommandePayload {
  motif: string;
}
