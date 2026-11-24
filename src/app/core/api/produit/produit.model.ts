import { Statut } from '../api.types';
import { CategorieProduit } from '../categorie-produit/categorie-produit.model';
import { FicheTechnique } from '../fiche-technique/fiche-technique.model';

export interface Produit {
  id: number;
  categorie_id: number;
  libelle: string;
  description: string | null;
  est_menu: boolean;
  /** Chemin brut stocké. Préférer `photo_url` pour l'affichage. */
  photo: string | null;
  /** URL directement affichable, ou null si le produit n'a pas de visuel. */
  photo_url: string | null;
  allergenes: string | null;
  statut: Statut;
  categorie?: CategorieProduit;
  /**
   * Fiche technique active embarquée par `GET /produits/{id}` (null si le produit
   * n'en a pas encore). Absente sur les réponses de liste.
   */
  fiche_technique?: FicheTechnique | null;
  /** Composition d'un menu, embarquée par `GET /produits/{id}` quand `est_menu`. */
  composition?: SectionMenu[];
  /** Coût matière selon les choix : le moins cher et le plus cher possibles. */
  cout_menu?: CoutMenu;
  /** Nombre de sections, sur la liste filtrée `est_menu`. */
  nombre_sections?: number;
}

export interface PropositionMenu {
  produit_id: number;
  libelle: string | null;
  categorie: string | null;
  statut: Statut | null;
  /** Ajouté au prix du menu quand ce plat est choisi (décimal en chaîne). */
  supplement: string;
  cout_matiere: string | null;
  /** Sans fiche active, le plat ne déstocke rien une fois servi. */
  a_fiche_active: boolean;
}

export interface SectionMenu {
  id: number;
  libelle: string;
  ordre: number;
  nombre_choix: number;
  /** Un seul plat proposé : il est pris d'office. */
  imposee: boolean;
  produits: PropositionMenu[];
}

export interface CoutMenu {
  min: number;
  max: number;
  /** Faux si un plat proposé n'a pas de fiche : son coût est compté pour 0. */
  complet: boolean;
}

export interface ComposerMenuPayload {
  sections: {
    id?: number | null;
    libelle: string;
    nombre_choix: number;
    produits: { produit_id: number; supplement?: number | null }[];
  }[];
}

export interface CreateProduitPayload {
  categorie_id: number;
  libelle: string;
  description?: string | null;
  est_menu?: boolean;
  // `photo` est absent : elle s'écrit par téléversement (uploadPhoto), l'API
  // ignore le champ sur create/update.
  allergenes?: string | null;
  statut?: Statut;
}

export interface UpdateProduitPayload extends Partial<CreateProduitPayload> {}
