import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';

import { apiErrorMessage } from '../../../core/api/api-error.util';
import { CommandeClient } from '../../../core/api/commande-client/commande-client.model';
import { CommandeClientService } from '../../../core/api/commande-client/commande-client.service';
import { CarteProduit } from '../../../core/api/carte/carte-produit.model';
import { ModeDePaiement } from '../../../core/api/mode-de-paiement/mode-de-paiement.model';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { modeParDefaut } from '../../../core/api/mode-de-paiement/mode-de-paiement.util';
import { Produit } from '../../../core/api/produit/produit.model';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { MontantPipe } from '../../../shared/format/nombre.pipes';
import {
  OptionRecherche,
  RechercheSelectComponent,
} from '../../../shared/recherche-select/recherche-select.component';

interface LigneCorrigee {
  id: number | null;
  produitId: number;
  libelle: string;
  quantite: number;
  prix: number;
}

interface PaiementCorrige {
  id: number | null;
  modeId: number;
  montant: number;
}

/**
 * Réécrit une vente passée : on part de la note telle qu'elle est, on la
 * modifie, et l'API garde l'avant et l'après avec le motif. Retirer tous les
 * paiements en fait un impayé.
 */
@Component({
  selector: 'app-corriger-vente',
  standalone: true,
  imports: [MontantPipe, RechercheSelectComponent],
  templateUrl: './corriger-vente.component.html',
  styleUrl: './caisse.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CorrigerVenteComponent implements OnInit {
  private readonly commandeService = inject(CommandeClientService);
  private readonly modeService = inject(ModeDePaiementService);
  private readonly produitService = inject(ProduitService);
  private readonly alertes = inject(AlerteService);
  private readonly destroyRef = inject(DestroyRef);

  readonly commandeId = input.required<number>();
  /** Prix de la carte active, proposés pour un article ajouté. */
  readonly produitsCarte = input<CarteProduit[]>([]);

  readonly ferme = output<void>();
  readonly corrigee = output<void>();

  readonly lignes = signal<LigneCorrigee[]>([]);
  readonly paiements = signal<PaiementCorrige[]>([]);
  readonly appartement = signal('');
  readonly motif = signal('');
  readonly remises = signal(0);
  readonly modes = signal<ModeDePaiement[]>([]);
  readonly produits = signal<Produit[]>([]);
  readonly chargement = signal(true);
  readonly envoi = signal(false);
  readonly erreur = signal<string | null>(null);

  readonly total = computed(() => this.lignes().reduce((s, l) => s + l.quantite * l.prix, 0));
  readonly regle = computed(() => this.paiements().reduce((s, p) => s + p.montant, 0));
  readonly reste = computed(() => Math.round((this.total() - this.regle()) * 100) / 100);

  readonly optionsProduits = computed<OptionRecherche<number>[]>(() =>
    this.produits()
      .filter((p) => p.est_menu !== true)
      .map((p) => ({ valeur: p.id, libelle: p.libelle, groupe: p.categorie?.libelle })),
  );

  /** Ce qui empêche d'enregistrer, en clair ; null si tout est bon. */
  readonly probleme = computed<string | null>(() => {
    if (this.lignes().length === 0) {
      return 'Gardez au moins un article, ou annulez la vente.';
    }
    // Une remise baisse le dû : l'API reste juge du dépassement dans ce cas.
    if (this.reste() < 0) {
      return `Les paiements dépassent le total de ${(-this.reste()).toLocaleString('fr-FR')}.`;
    }
    if (this.paiements().some((p) => p.montant <= 0)) {
      return 'Un paiement est à zéro : indiquez son montant ou retirez-le.';
    }
    if (this.motif().trim() === '') {
      return 'Indiquez le motif de la correction.';
    }

    return null;
  });

  ngOnInit(): void {
    this.modeService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((modes) => this.modes.set(modes));
    this.produitService
      .list({ statut: 'actif' })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((produits) => this.produits.set(produits));
    // Relue avec ses paiements : l'écran de la note ne les charge pas.
    this.commandeService
      .corrections(this.commandeId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ commande }) => this.remplir(commande),
        error: (err: HttpErrorResponse) => {
          this.chargement.set(false);
          this.erreur.set(apiErrorMessage(err, 'Chargement de la vente impossible.'));
        },
      });
  }

  private remplir(commande: CommandeClient): void {
    this.lignes.set(
      (commande.lignes ?? [])
        // Les plats d'un menu suivent leur menu.
        .filter((l) => l.statut === 'actif' && l.ligne_menu_id === null)
        .map((l) => ({
          id: l.id,
          produitId: l.produit_id,
          libelle: l.produit?.libelle ?? `Produit #${l.produit_id}`,
          quantite: l.quantite,
          prix: Number(l.prix_unitaire),
        })),
    );
    this.paiements.set(
      (commande.paiements ?? []).map((p) => ({
        id: p.id,
        modeId: p.mode_de_paiement_id,
        montant: Number(p.montant),
      })),
    );
    // Suppléments de menu et remises : hors des lignes affichées, dans le dû.
    const affiche = this.total();
    this.remises.set(Math.round((affiche - Number(commande.montant_du)) * 100) / 100);
    this.appartement.set(commande.appartement_nom ?? '');
    this.chargement.set(false);
  }

  ajouterProduit(produitId: number): void {
    const produit = this.produits().find((p) => p.id === produitId);
    if (!produit) {
      return;
    }
    const prixCarte = this.produitsCarte().find((cp) => cp.produit_id === produitId)?.prix_vente;
    this.lignes.update((l) => [
      ...l,
      {
        id: null,
        produitId,
        libelle: produit.libelle,
        quantite: 1,
        prix: Number(prixCarte ?? 0),
      },
    ]);
  }

  modifierLigne(index: number, champ: 'quantite' | 'prix', valeur: string): void {
    const nombre =
      champ === 'quantite'
        ? Math.max(1, Math.floor(Number(valeur) || 1))
        : Math.max(0, Number(valeur) || 0);
    this.lignes.update((l) => l.map((x, i) => (i === index ? { ...x, [champ]: nombre } : x)));
  }

  retirerLigne(index: number): void {
    this.lignes.update((l) => l.filter((_, i) => i !== index));
  }

  ajouterPaiement(): void {
    this.paiements.update((p) => [
      ...p,
      { id: null, modeId: modeParDefaut(this.modes()), montant: Math.max(0, this.reste()) },
    ]);
  }

  modifierPaiement(index: number, champ: 'modeId' | 'montant', valeur: string): void {
    this.paiements.update((p) =>
      p.map((x, i) => (i === index ? { ...x, [champ]: Number(valeur) || 0 } : x)),
    );
  }

  retirerPaiement(index: number): void {
    this.paiements.update((p) => p.filter((_, i) => i !== index));
  }

  enregistrer(): void {
    const probleme = this.probleme();
    if (this.envoi() || this.chargement() || probleme !== null) {
      this.erreur.set(probleme);
      return;
    }
    this.envoi.set(true);
    this.erreur.set(null);
    this.commandeService
      .corriger(this.commandeId(), {
        motif: this.motif().trim(),
        appartement: this.appartement().trim() || null,
        lignes: this.lignes().map((l) => ({
          id: l.id,
          produit_id: l.produitId,
          quantite: l.quantite,
          prix_unitaire: l.prix,
        })),
        paiements: this.paiements().map((p) => ({
          id: p.id,
          mode_de_paiement_id: p.modeId,
          montant: p.montant,
        })),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resultat) => {
          this.envoi.set(false);
          this.alertes.succes('Vente corrigée.');
          for (const message of resultat.avertissements) {
            this.alertes.avertissement(message);
          }
          this.corrigee.emit();
        },
        error: (err: HttpErrorResponse) => {
          this.envoi.set(false);
          this.erreur.set(apiErrorMessage(err, 'Correction impossible.'));
        },
      });
  }
}
