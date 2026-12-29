import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';

import { SessionCaisseService } from '../../../core/api/session-caisse/session-caisse.service';
import { SessionCaisse } from '../../../core/api/session-caisse/session-caisse.model';
import { TableService } from '../../../core/api/table/table.service';
import { TableSalle } from '../../../core/api/table/table.model';
import { CarteService } from '../../../core/api/carte/carte.service';
import { CarteProduitService } from '../../../core/api/carte/carte-produit.service';
import { CarteProduit } from '../../../core/api/carte/carte-produit.model';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { ModeDePaiement } from '../../../core/api/mode-de-paiement/mode-de-paiement.model';
import { modesProposables } from '../../../core/api/mode-de-paiement/mode-de-paiement.util';
import { apiErrorMessage } from '../../../core/api/api-error.util';
import { CommandeClientService } from '../../../core/api/commande-client/commande-client.service';
import { CommandeClient } from '../../../core/api/commande-client/commande-client.model';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { MontantPipe } from '../../../shared/format/nombre.pipes';
import {
  OptionRecherche,
  RechercheSelectComponent,
} from '../../../shared/recherche-select/recherche-select.component';

export interface LigneSaisie {
  cp: CarteProduit;
  quantite: number;
}

export interface PaiementSaisi {
  modeId: number;
  montant: number;
}

/**
 * Saisie rapide d'une journée à rattraper : une note = une table, ses plats,
 * son règlement, puis « Enregistrer ». Le serveur l'ouvre, la sert, la règle
 * et l'encaisse d'un coup, datée de l'ouverture de la session.
 *
 * Sur une session de service ordinaire, le même écran fait la VENTE RAPIDE :
 * la note part en cuisine (bons émis), réglée d'avance, et s'encaisse d'elle-
 * même une fois servie.
 *
 * Les menus (choix de plats par section) passent par la note classique, depuis
 * le plan de salle : leur composition ne tient pas dans une ligne de cahier.
 */
@Component({
  selector: 'app-saisie-differee-page',
  standalone: true,
  imports: [DatePipe, RouterLink, MontantPipe, RechercheSelectComponent],
  templateUrl: './saisie-differee.page.html',
  styleUrl: './caisse.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaisieDiffereePage {
  private readonly sessionService = inject(SessionCaisseService);
  private readonly tableService = inject(TableService);
  private readonly carteService = inject(CarteService);
  private readonly carteProduitService = inject(CarteProduitService);
  private readonly modeService = inject(ModeDePaiementService);
  private readonly alertes = inject(AlerteService);
  private readonly commandeService = inject(CommandeClientService);
  private readonly destroyRef = inject(DestroyRef);

  /** Identifiant de la session, lié depuis la route. */
  readonly id = input.required<string>();

  readonly session = signal<SessionCaisse | null>(null);
  readonly tables = signal<TableSalle[]>([]);
  readonly produits = signal<CarteProduit[]>([]);
  readonly modes = signal<ModeDePaiement[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);

  readonly tableId = signal<number | null>(null);
  readonly lignes = signal<LigneSaisie[]>([]);
  readonly paiements = signal<PaiementSaisi[]>([]);
  /** Noté quel que soit le mode ; exigé si le séjour porte une part du repas. */
  readonly appartement = signal('');
  readonly modeExigeAppartement = computed(() =>
    this.paiements().some((p) => this.modeDe(p.modeId)?.exige_appartement === true),
  );
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  /**
   * Notes déjà saisies dans cette session, relues depuis le serveur : on
   * reprend un cahier là où on l'a laissé, même après avoir quitté l'écran.
   * Y figurent aussi les notes ouvertes depuis le plan de salle.
   */
  readonly notes = signal<CommandeClient[]>([]);

  readonly notesEncaissees = computed(() => this.notes().filter((n) => n.statut === 'encaissee'));

  /** Notes non soldées : elles empêchent de fermer la saisie différée. */
  readonly notesATerminer = computed(() =>
    this.notes().filter((n) => n.statut !== 'encaissee' && n.statut !== 'annulee'),
  );

  readonly totalEncaisse = computed(() =>
    this.notesEncaissees().reduce((somme, n) => somme + Number(n.montant_total), 0),
  );

  /** Vente en plein service (et non rattrapage d'une journée passée). */
  readonly enService = computed(() => this.session()?.saisie_differee !== true);

  readonly sessionUtilisable = computed(() => this.session()?.statut === 'ouverte');

  readonly optionsTables = computed<OptionRecherche<number>[]>(() =>
    [...this.tables()]
      .sort((a, b) => a.numero.localeCompare(b.numero, 'fr', { numeric: true }))
      .map((t) => ({ valeur: t.id, libelle: `Table ${t.numero}` })),
  );

  readonly optionsProduits = computed<OptionRecherche<number>[]>(() =>
    this.produits()
      .filter((cp) => cp.produit?.est_menu !== true)
      .map((cp) => ({
        valeur: cp.id,
        libelle: cp.produit?.libelle ?? `Produit #${cp.produit_id}`,
        groupe: cp.produit?.categorie?.libelle,
        detail: `${Number(cp.prix_vente).toLocaleString('fr-FR')}`,
      })),
  );

  readonly total = computed(() =>
    this.lignes().reduce((somme, l) => somme + Number(l.cp.prix_vente) * l.quantite, 0),
  );

  readonly regle = computed(() =>
    this.paiements().reduce((somme, p) => somme + (Number(p.montant) || 0), 0),
  );

  readonly reste = computed(() => Math.round((this.total() - this.regle()) * 100) / 100);

  constructor() {
    effect(() => {
      const id = Number(this.id());
      untracked(() => this.charger(id));
    });

    // Un seul règlement : il suit le total, c'est le cas de presque toutes les
    // notes. À plusieurs, chaque montant se saisit.
    effect(() => {
      const total = this.total();
      untracked(() => {
        const paiements = this.paiements();
        if (paiements.length === 1) {
          this.paiements.set([{ ...paiements[0], montant: total }]);
        }
      });
    });
  }

  private charger(id: number): void {
    this.loading.set(true);
    this.loadError.set(null);
    forkJoin({
      session: this.sessionService.get(id),
      cartes: this.carteService.list(),
      modes: this.modeService.list(),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ session, cartes, modes }) => {
          this.session.set(session);
          this.modes.set(modesProposables(modes));
          this.chargerNotes(session.id);
          this.reinitialiser();
          const pdvId = session.caisse?.point_de_vente_id;
          if (!pdvId) {
            this.loading.set(false);
            return;
          }
          const active = cartes.find((c) => c.point_de_vente_id === pdvId && c.statut === 'active');
          forkJoin({
            tables: this.tableService.list(pdvId),
            produits: active ? this.carteProduitService.list(active.id) : [[] as CarteProduit[]],
          })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: ({ tables, produits }) => {
                this.tables.set(tables);
                this.produits.set(produits.filter((p) => p.statut === 'actif'));
                this.loading.set(false);
              },
              error: (err: HttpErrorResponse) => {
                this.loadError.set(apiErrorMessage(err, 'Chargement impossible.'));
                this.loading.set(false);
              },
            });
        },
        error: (err: HttpErrorResponse) => {
          this.loadError.set(apiErrorMessage(err, 'Session introuvable.'));
          this.loading.set(false);
        },
      });
  }

  private chargerNotes(sessionId: number): void {
    this.commandeService
      .list({ session_caisse_id: sessionId })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (notes) => this.notes.set([...notes].sort((a, b) => b.id - a.id)),
        // Sans la lecture des notes, la saisie reste possible : on n'affiche
        // simplement pas l'historique.
        error: () => this.notes.set([]),
      });
  }

  libelleTable(note: CommandeClient): string {
    const numero = note.table_numero ?? note.table?.numero;

    return numero ? `Table ${numero}` : `#${note.table_id}`;
  }

  modeDe(id: number): ModeDePaiement | undefined {
    return this.modes().find((m) => m.id === Number(id));
  }

  choisirTable(id: number): void {
    this.tableId.set(id);
  }

  ajouterProduit(carteProduitId: number): void {
    const cp = this.produits().find((p) => p.id === carteProduitId);
    if (!cp) {
      return;
    }
    this.lignes.update((lignes) => {
      const existante = lignes.find((l) => l.cp.id === cp.id);
      if (existante) {
        return lignes.map((l) => (l.cp.id === cp.id ? { ...l, quantite: l.quantite + 1 } : l));
      }

      return [...lignes, { cp, quantite: 1 }];
    });
  }

  changerQuantite(index: number, valeur: string): void {
    const quantite = Math.max(1, Math.floor(Number(valeur) || 1));
    this.lignes.update((lignes) => lignes.map((l, i) => (i === index ? { ...l, quantite } : l)));
  }

  retirerLigne(index: number): void {
    this.lignes.update((lignes) => lignes.filter((_, i) => i !== index));
  }

  ajouterPaiement(): void {
    const modeId = this.modes()[0]?.id ?? 0;
    this.paiements.update((p) => [...p, { modeId, montant: Math.max(0, this.reste()) }]);
  }

  modifierPaiement(index: number, champ: keyof PaiementSaisi, valeur: string): void {
    this.paiements.update((paiements) =>
      paiements.map((p, i) => {
        return i === index ? { ...p, [champ]: Number(valeur) || 0 } : p;
      }),
    );
  }

  retirerPaiement(index: number): void {
    this.paiements.update((p) => (p.length <= 1 ? p : p.filter((_, i) => i !== index)));
  }

  /** Ce qui empêche d'enregistrer, en clair ; null si la note est complète. */
  readonly probleme = computed<string | null>(() => {
    if (this.tableId() === null) {
      return 'Choisissez la table.';
    }
    if (this.lignes().length === 0) {
      return 'Ajoutez au moins un plat.';
    }
    if (this.reste() !== 0) {
      return this.reste() > 0
        ? `Il reste ${this.reste().toLocaleString('fr-FR')} à régler.`
        : `Les paiements dépassent le total de ${(-this.reste()).toLocaleString('fr-FR')}.`;
    }
    const sansAppartement = this.paiements().find(
      (p) => this.modeDe(p.modeId)?.exige_appartement && this.appartement().trim() === '',
    );
    if (sansAppartement) {
      return `Indiquez l'appartement pour le règlement « ${this.modeDe(sansAppartement.modeId)?.libelle} ».`;
    }

    return null;
  });

  enregistrer(): void {
    const session = this.session();
    const tableId = this.tableId();
    const probleme = this.probleme();
    if (this.saving() || session === null || tableId === null) {
      this.formError.set(probleme);
      return;
    }
    if (probleme !== null) {
      this.formError.set(probleme);
      return;
    }
    this.saving.set(true);
    this.formError.set(null);

    const envoi = this.enService()
      ? this.sessionService.venteRapide.bind(this.sessionService)
      : this.sessionService.saisirNoteDifferee.bind(this.sessionService);

    envoi(session.id, {
      table_id: tableId,
      lignes: this.lignes().map((l) => ({ produit_id: l.cp.produit_id, quantite: l.quantite })),
      paiements: this.paiements()
        .filter((p) => p.montant > 0)
        .map((p) => ({
          mode_de_paiement_id: Number(p.modeId),
          montant: p.montant,
          appartement: this.appartement().trim() || null,
        })),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (commande) => {
          this.saving.set(false);
          this.notes.update((liste) => [commande, ...liste.filter((n) => n.id !== commande.id)]);
          this.alertes.succes(
            this.enService()
              ? `Note #${commande.id} réglée : elle part en cuisine.`
              : `Note #${commande.id} enregistrée et encaissée.`,
          );
          this.reinitialiser();
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.formError.set(apiErrorMessage(err, 'Enregistrement impossible.'));
        },
      });
  }

  /** Prête pour la note suivante du cahier. */
  private reinitialiser(): void {
    this.tableId.set(null);
    this.lignes.set([]);
    this.paiements.set([{ modeId: this.modes()[0]?.id ?? 0, montant: 0 }]);
    this.appartement.set('');
    this.formError.set(null);
  }
}
