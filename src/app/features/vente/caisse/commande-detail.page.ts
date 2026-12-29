import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { WritableSignal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable } from 'rxjs';

import { CommandeClientService } from '../../../core/api/commande-client/commande-client.service';
import {
  CommandeClient,
  CorrectionVente,
  LigneAEnvoyer,
  LigneCommandeClient,
  SortAnnulation,
  StatutCommandeClient,
  TypeRemise,
} from '../../../core/api/commande-client/commande-client.model';
import { CarteService } from '../../../core/api/carte/carte.service';
import { CarteProduitService } from '../../../core/api/carte/carte-produit.service';
import { CarteProduit } from '../../../core/api/carte/carte-produit.model';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { SectionMenu } from '../../../core/api/produit/produit.model';
import {
  ChoixMenu,
  ajouterChoix,
  choixComplets,
  initialiserChoix,
  nombrePris,
  propositionsDisponibles,
  resumeChoix,
  retirerChoix,
  supplementTotal,
  versChoixApi,
} from './choix-menu.util';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { ModeDePaiement } from '../../../core/api/mode-de-paiement/mode-de-paiement.model';
import {
  modeParDefaut,
  modesProposables,
} from '../../../core/api/mode-de-paiement/mode-de-paiement.util';
import {
  SaisieReglement,
  monnaieARendre,
  appartementManquant,
  payloadPaiement,
  pourboireApresAvoirGardeLaMonnaie,
  recuInsuffisant,
  recuManquant,
} from './reglement.util';
import { PdfService, ouvrirPdfDansOnglet } from '../../../core/api/pdf/pdf.service';
import { apiErrorMessage } from '../../../core/api/api-error.util';
import { AuthService } from '../../../core/auth/auth.service';
import { CorrigerVenteComponent } from './corriger-vente.component';
import { MontantPipe } from '../../../shared/format/nombre.pipes';
import { AlerteService } from '../../../core/alertes/alerte.service';

type DrawerMode = 'paiement' | 'remise' | 'annuler-ligne' | null;

@Component({
  selector: 'app-commande-vente-detail-page',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, MontantPipe, DatePipe, CorrigerVenteComponent],
  templateUrl: './commande-detail.page.html',
  styleUrls: ['./caisse.page.scss', './reglement.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandeVenteDetailPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly commandeService = inject(CommandeClientService);
  private readonly carteService = inject(CarteService);
  private readonly carteProduitService = inject(CarteProduitService);
  private readonly produitService = inject(ProduitService);
  private readonly modeService = inject(ModeDePaiementService);
  private readonly pdfService = inject(PdfService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  private readonly alertes = inject(AlerteService);

  readonly commandeId = Number(this.route.snapshot.paramMap.get('id'));

  readonly commande = signal<CommandeClient | null>(null);
  readonly produitsCarte = signal<CarteProduit[]>([]);
  readonly modes = signal<ModeDePaiement[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly pdfBusy = signal(false);
  readonly error = signal<string | null>(null);

  readonly drawerMode = signal<DrawerMode>(null);
  readonly formError = signal<string | null>(null);
  readonly ligneCible = signal<LigneCommandeClient | null>(null);

  /**
   * L'argent entre dans le système au poste de caisse, pas en salle : le
   * serveur qui encaisse à table vient verser, et c'est le caissier qui saisit.
   * Ces permissions séparent déjà les rôles (`serveur` n'a ni l'une ni
   * l'autre) ; l'écran s'y conforme au lieu de proposer des boutons qui
   * renverraient un 403.
   */
  readonly peutEncaisser = computed(() => this.auth.hasPermission('commande_client.encaisser'));
  readonly peutSaisirPaiement = computed(() => this.auth.hasPermission('paiement.create'));
  readonly peutAppliquerRemise = computed(() => this.auth.hasPermission('remise.create'));
  /** Réécrire une vente passée : permission dédiée, hors des rôles par défaut. */
  private readonly aLeDroitDeCorriger = computed(() =>
    this.auth.hasPermission('commande_client.corriger'),
  );
  readonly peutCorriger = computed(
    () =>
      this.aLeDroitDeCorriger() && (this.statut() === 'servie' || this.statut() === 'encaissee'),
  );
  readonly impayeSessionFermee = computed(() => this.commande()?.impaye_session_fermee === true);
  readonly correctionOuverte = signal(false);
  readonly corrections = signal<CorrectionVente[]>([]);
  /** Le serveur le note à la commande, le caissier le complète au règlement. */
  readonly peutNoterAppartement = computed(
    () =>
      this.auth.hasPermission('commande_client.update') ||
      this.auth.hasPermission('commande_client.encaisser'),
  );

  readonly statut = computed<StatutCommandeClient | null>(() => this.commande()?.statut ?? null);

  /** Note d'une saisie différée : « Envoyer » la valide et la sert d'un coup. */
  readonly enSaisieDifferee = computed(
    () => this.commande()?.session_caisse?.saisie_differee === true,
  );
  readonly estOuverte = computed(() => this.statut() === 'ouverte');
  readonly estEnvoyee = computed(() => this.statut() === 'envoyee_en_cuisine');
  readonly estServie = computed(() => this.statut() === 'servie');
  private readonly heure = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short' });

  /**
   * Note ou corrige l'appartement du client : repas imputé au séjour, que la
   * réception facturera. Champ vide = appartement effacé.
   */
  async modifierAppartement(): Promise<void> {
    const c = this.commande();
    if (c === null) {
      return;
    }
    const saisi = await this.alertes.saisir({
      titre: 'Appartement du client',
      texte: "Pour un repas compris dans l'hébergement. Laisser vide pour l'effacer.",
      placeholder: 'Ex. B12',
      valeur: c.appartement_nom ?? '',
      confirmer: 'Enregistrer',
    });
    if (saisi === null) {
      return;
    }
    this.commandeService
      .definirAppartement(c.id, saisi.trim() === '' ? null : saisi.trim())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (maj) => {
          this.commande.update((courante) =>
            courante === null ? courante : { ...courante, appartement_nom: maj.appartement_nom },
          );
          this.alertes.succes('Appartement enregistré.');
        },
        error: (err: HttpErrorResponse) =>
          this.alertes.erreur(apiErrorMessage(err, "Impossible d'enregistrer l'appartement.")),
      });
  }

  // ── Panier local ────────────────────────────────────────────────────────
  // Les plats s'empilent ici sans toucher au réseau, et partent en un seul
  // appel. Un aller-retour par plat serait lent et fragile sur le téléphone
  // d'un serveur en salle.
  readonly panier = signal<LignePanier[]>([]);
  readonly envoiEnCours = signal(false);

  readonly panierVide = computed(() => this.panier().length === 0);
  readonly panierNbArticles = computed(() =>
    this.panier().reduce((total, l) => total + l.quantite, 0),
  );
  readonly panierTotal = computed(() =>
    this.panier().reduce((total, l) => total + l.quantite * l.prix, 0),
  );

  readonly estTerminee = computed(
    () => this.statut() === 'encaissee' || this.statut() === 'annulee',
  );
  readonly lignesActives = computed(
    () => this.commande()?.lignes?.filter((l) => l.statut === 'actif') ?? [],
  );

  /** Plats actifs de chaque menu de la note, par id de ligne menu. */
  readonly platsDuMenu = computed(() => {
    const plats = new Map<number, LigneCommandeClient[]>();
    for (const ligne of this.lignesActives()) {
      if (ligne.ligne_menu_id !== null) {
        plats.set(ligne.ligne_menu_id, [...(plats.get(ligne.ligne_menu_id) ?? []), ligne]);
      }
    }
    return plats;
  });

  // ── Choix d'un menu ─────────────────────────────────────────────────────
  readonly menuEnChoix = signal<{ cp: CarteProduit; sections: SectionMenu[] } | null>(null);
  readonly choixMenu = signal<ChoixMenu>({});
  readonly chargementMenu = signal(false);
  readonly menuComplet = computed(() => {
    const menu = this.menuEnChoix();
    return menu !== null && choixComplets(menu.sections, this.choixMenu());
  });
  readonly prixMenuChoisi = computed(() => {
    const menu = this.menuEnChoix();
    return menu === null
      ? 0
      : Number(menu.cp.prix_vente) + supplementTotal(menu.sections, this.choixMenu());
  });
  private readonly compositions = new Map<number, SectionMenu[]>();
  readonly propositionsDisponibles = propositionsDisponibles;

  /**
   * Ticket groupé par tour, du plus ancien au plus récent.
   *
   * Une liste plate ne dit pas ce qui est déjà sur la table et ce qui cuit
   * encore : le serveur ne pouvait pas répondre à « et mon entrée ? » sans
   * aller voir en cuisine. Les lignes d'un même envoi partagent `envoyee_le`,
   * qui sert donc de clé de regroupement.
   *
   * Un tour sans horodatage n'est pas parti (ajout unitaire par l'API, hors
   * flux panier) : il reste en fin de liste, c'est le plus récent.
   */
  readonly toursTicket = computed<TourTicket[]>(() => {
    const groupes = new Map<string, LigneCommandeClient[]>();

    // Un plat de menu s'affiche sous son menu, et le menu — qui ne part jamais
    // en cuisine — prend place dans le tour de ses plats.
    for (const ligne of this.lignesActives()) {
      if (ligne.ligne_menu_id !== null) {
        continue;
      }
      const cle = ligne.est_menu
        ? (this.platsDuMenu().get(ligne.id)?.[0]?.envoyee_le ?? '')
        : (ligne.envoyee_le ?? '');
      groupes.set(cle, [...(groupes.get(cle) ?? []), ligne]);
    }

    const envoyes = [...groupes.entries()]
      .filter(([cle]) => cle !== '')
      .sort(([a], [b]) => a.localeCompare(b));
    const brouillon = groupes.get('');

    const tours: TourTicket[] = envoyes.map(([cle, lignes], index) => ({
      numero: index + 1,
      envoyeeLe: cle,
      etat: lignes
        .flatMap((l) => (l.est_menu ? (this.platsDuMenu().get(l.id) ?? []) : [l]))
        .every((l) => l.servie_le !== null)
        ? 'servi'
        : 'en cuisine',
      lignes,
    }));

    if (brouillon !== undefined) {
      tours.push({
        numero: tours.length + 1,
        envoyeeLe: null,
        etat: 'non envoyé',
        lignes: brouillon,
      });
    }

    return tours;
  });

  readonly paiementForm = this.fb.nonNullable.group({
    mode_de_paiement_id: [0, [Validators.required, Validators.min(1)]],
    montant: [0, [Validators.required, Validators.min(0.01)]],
    montant_recu: [0],
    pourboire: [0],
    appartement: [''],
  });

  // Mêmes trois montants qu'au poste de caisse : ce tiroir est celui du
  // caissier qui vient d'une remise ou d'une vérification de lignes, pas une
  // seconde façon d'encaisser.
  private readonly montantSaisi = signal(0);
  private readonly recuSaisi = signal(0);
  private readonly pourboireSaisi = signal(0);
  private readonly modeSaisi = signal(0);

  /** Le mode retenu alimente-t-il le tiroir ? Il rend le billet obligatoire. */
  readonly modeEnTiroir = computed(
    () => this.modes().find((m) => m.id === this.modeSaisi())?.compte_en_caisse ?? false,
  );

  /** Repas compris dans l'hébergement : il faut dire quel séjour facturer. */
  readonly modeExigeAppartement = computed(
    () => this.modes().find((m) => m.id === this.modeSaisi())?.exige_appartement ?? false,
  );

  private readonly saisie = computed<SaisieReglement>(() => ({
    montant: this.montantSaisi(),
    pourboire: this.pourboireSaisi(),
    recu: this.recuSaisi(),
    enTiroir: this.modeEnTiroir(),
  }));

  readonly monnaieSaisie = computed(() => monnaieARendre(this.saisie()));
  readonly recuInsuffisant = computed(() => recuInsuffisant(this.saisie()));
  readonly recuManquant = computed(() => recuManquant(this.saisie()));
  readonly remiseForm = this.fb.nonNullable.group({
    type: ['pourcentage' as TypeRemise, Validators.required],
    valeur: [0, [Validators.required, Validators.min(0.01)]],
    motif: [''],
  });
  readonly annulerLigneForm = this.fb.nonNullable.group({
    motif: ['', Validators.required],
    sort: ['remise_en_stock' as SortAnnulation],
  });

  constructor() {
    // Les trois montants suivent le formulaire : les calculs de monnaie sont
    // des `computed`, ils ont besoin de signaux et non de valeurs de contrôle.
    const suivre = (
      controle: { valueChanges: Observable<number> },
      cible: WritableSignal<number>,
    ) =>
      controle.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((valeur) => cible.set(Number(valeur) || 0));

    suivre(this.paiementForm.controls.montant, this.montantSaisi);
    suivre(this.paiementForm.controls.montant_recu, this.recuSaisi);
    suivre(this.paiementForm.controls.pourboire, this.pourboireSaisi);
    suivre(this.paiementForm.controls.mode_de_paiement_id, this.modeSaisi);
  }

  ngOnInit(): void {
    this.modeService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((modes) => this.modes.set(modesProposables(modes)));
    this.restaurerPanier();
    this.reload(true);
  }

  /**
   * Le panier survit à un rechargement, une mise en arrière-plan ou une
   * batterie à plat : c'est ce qui rend acceptable de ne rien enregistrer côté
   * serveur avant l'envoi. Sans lui, le serveur qui a pris une table de huit
   * recommencerait tout.
   */
  private cleStockage(): string {
    return `inresto.panier.${this.commandeId}`;
  }

  private persisterPanier(): void {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const lignes = this.panier();
    if (lignes.length === 0) {
      localStorage.removeItem(this.cleStockage());

      return;
    }
    localStorage.setItem(this.cleStockage(), JSON.stringify(lignes));
  }

  private restaurerPanier(): void {
    if (typeof localStorage === 'undefined') {
      return;
    }
    const brut = localStorage.getItem(this.cleStockage());
    if (brut === null) {
      return;
    }
    try {
      const lignes = JSON.parse(brut) as LignePanier[];
      if (Array.isArray(lignes)) {
        this.panier.set(lignes);
      }
    } catch {
      // Contenu illisible (format changé, écriture interrompue) : on repart
      // d'un panier vide plutôt que de casser l'écran.
      localStorage.removeItem(this.cleStockage());
    }
  }

  private reload(loadProduits = false): void {
    this.commandeService
      .get(this.commandeId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (commande) => {
          this.commande.set(commande);
          this.loading.set(false);
          this.chargerCorrections();
          if (loadProduits) {
            this.chargerProduits(commande);
          }
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Commande introuvable.');
        },
      });
  }

  private chargerCorrections(): void {
    if (!this.aLeDroitDeCorriger()) {
      return;
    }
    this.commandeService
      .corrections(this.commandeId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ corrections }) => this.corrections.set(corrections),
        // L'historique manquant n'empêche pas de lire la note.
        error: () => this.corrections.set([]),
      });
  }

  apresCorrection(): void {
    this.correctionOuverte.set(false);
    this.reload();
  }

  async annulerVente(): Promise<void> {
    const motif = await this.alertes.saisir({
      titre: 'Annuler cette vente',
      texte: 'Ses paiements sortent de la caisse et ses produits reviennent en stock.',
      label: 'Motif',
      placeholder: 'Ex : saisie deux fois',
      obligatoire: 'Indiquez pourquoi cette vente est annulée.',
      confirmer: 'Annuler la vente',
      annuler: 'Revenir',
      danger: true,
    });
    if (!motif || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.commandeService
      .annulerVente(this.commandeId, motif)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ avertissements }) => {
          this.busy.set(false);
          this.alertes.succes('Vente annulée.');
          avertissements.forEach((message) => this.alertes.avertissement(message));
          this.reload();
        },
        error: (err: HttpErrorResponse) => {
          this.busy.set(false);
          this.error.set(apiErrorMessage(err, 'Annulation impossible.'));
        },
      });
  }

  private chargerProduits(commande: CommandeClient): void {
    const pdvId = commande.table?.point_de_vente_id;
    if (!pdvId) {
      return;
    }
    this.carteService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((cartes) => {
        const active = cartes.find((c) => c.point_de_vente_id === pdvId && c.statut === 'active');
        if (!active) {
          this.produitsCarte.set([]);
          return;
        }
        this.carteProduitService
          .list(active.id)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe((lignes) =>
            this.produitsCarte.set(lignes.filter((l) => l.statut === 'actif')),
          );
      });
  }

  /** Heure d'envoi d'un tour, au format court. */
  heureTour(iso: string | null): string {
    return iso === null ? '' : this.heure.format(new Date(iso));
  }

  /** Total de la ligne. Le prix unitaire seul se lit mal sur « 3× ». */
  totalLigne(ligne: LigneCommandeClient): number {
    return ligne.quantite * Number(ligne.prix_unitaire);
  }

  /**
   * Le geste n'est pas le même selon que la ligne est partie ou non : retrait
   * silencieux d'un côté, annulation motivée et tracée de l'autre. L'intitulé
   * doit l'annoncer AVANT le clic, sinon le motif se découvre dans le tiroir.
   */
  libelleRetrait(ligne: LigneCommandeClient): string {
    return ligne.retirable_sans_motif
      ? 'Retirer la ligne'
      : 'Annuler la ligne — un motif sera demandé';
  }

  // ─────────── panier ───────────

  /**
   * Empile un plat. Aucun appel réseau : la ligne n'existera en base qu'à
   * l'envoi en cuisine. Taper deux fois le même plat incrémente sa quantité.
   */
  ajouterProduit(cp: CarteProduit): void {
    if (this.estTerminee()) {
      return;
    }
    this.error.set(null);
    if (cp.produit?.est_menu) {
      this.ouvrirChoixMenu(cp);
      return;
    }
    this.panier.update((lignes) => {
      const existante = lignes.find(
        (l) => l.produitId === cp.produit_id && l.commentaire === '' && l.choix === undefined,
      );
      if (existante) {
        return lignes.map((l) => (l === existante ? { ...l, quantite: l.quantite + 1 } : l));
      }
      return [
        ...lignes,
        {
          produitId: cp.produit_id,
          libelle: cp.produit?.libelle ?? `#${cp.produit_id}`,
          prix: Number(cp.prix_vente),
          quantite: 1,
          commentaire: '',
        },
      ];
    });
    this.persisterPanier();
  }

  /**
   * Ouvre le choix des plats d'un menu. La composition est lue une fois par
   * menu : elle ne change pas au fil du service.
   */
  ouvrirChoixMenu(cp: CarteProduit): void {
    const connue = this.compositions.get(cp.produit_id);
    if (connue) {
      this.demarrerChoix(cp, connue);
      return;
    }
    this.chargementMenu.set(true);
    this.produitService
      .get(cp.produit_id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (menu) => {
          this.chargementMenu.set(false);
          const sections = menu.composition ?? [];
          this.compositions.set(cp.produit_id, sections);
          this.demarrerChoix(cp, sections);
        },
        error: (err: HttpErrorResponse) => {
          this.chargementMenu.set(false);
          this.error.set(apiErrorMessage(err, 'Composition du menu indisponible.'));
        },
      });
  }

  private demarrerChoix(cp: CarteProduit, sections: SectionMenu[]): void {
    if (sections.length === 0 || sections.some((s) => propositionsDisponibles(s).length === 0)) {
      this.error.set(
        `« ${cp.produit?.libelle ?? 'Ce menu'} » n'a plus de plat disponible dans une de ses sections.`,
      );
      return;
    }
    this.choixMenu.set(initialiserChoix(sections));
    this.menuEnChoix.set({ cp, sections });
  }

  choisirPlat(section: SectionMenu, produitId: number): void {
    this.choixMenu.update((choix) => ajouterChoix(choix, section, produitId));
  }

  retirerPlat(sectionId: number, produitId: number): void {
    this.choixMenu.update((choix) => retirerChoix(choix, sectionId, produitId));
  }

  nombrePris(sectionId: number, produitId: number): number {
    return nombrePris(this.choixMenu(), sectionId, produitId);
  }

  nombreChoisis(sectionId: number): number {
    return (this.choixMenu()[sectionId] ?? []).length;
  }

  fermerChoixMenu(): void {
    this.menuEnChoix.set(null);
  }

  /** Le menu entre au panier avec ses choix ; chaque menu reste une ligne à part. */
  validerChoixMenu(): void {
    const menu = this.menuEnChoix();
    if (menu === null || !this.menuComplet()) {
      return;
    }
    const choix = this.choixMenu();
    this.panier.update((lignes) => [
      ...lignes,
      {
        produitId: menu.cp.produit_id,
        libelle: menu.cp.produit?.libelle ?? `#${menu.cp.produit_id}`,
        prix: this.prixMenuChoisi(),
        quantite: 1,
        commentaire: '',
        choix: versChoixApi(choix),
        detail: resumeChoix(menu.sections, choix),
      },
    ]);
    this.persisterPanier();
    this.menuEnChoix.set(null);
  }

  /** Retire du panier. Gratuit : la ligne n'a jamais existé côté serveur. */
  retirerDuPanier(index: number): void {
    this.panier.update((lignes) => lignes.filter((_, i) => i !== index));
    this.persisterPanier();
  }

  changerQuantite(index: number, delta: number): void {
    this.panier.update((lignes) =>
      lignes
        .map((l, i) => (i === index ? { ...l, quantite: l.quantite + delta } : l))
        .filter((l) => l.quantite > 0),
    );
    this.persisterPanier();
  }

  changerCommentaire(index: number, commentaire: string): void {
    this.panier.update((lignes) => lignes.map((l, i) => (i === index ? { ...l, commentaire } : l)));
    this.persisterPanier();
  }

  viderPanier(): void {
    this.panier.set([]);
    this.persisterPanier();
  }

  /**
   * Envoie le tour : les lignes du panier sont créées ET expédiées en cuisine
   * en un seul appel. Enregistrer sans envoyer n'aurait aucun sens — le serveur
   * croirait avoir commandé alors que rien ne cuit.
   */
  envoyerEnCuisine(): void {
    if (this.panierVide() || this.envoiEnCours()) {
      return;
    }

    const lignes: LigneAEnvoyer[] = this.panier().map((l) => ({
      produit_id: l.produitId,
      quantite: l.quantite,
      commentaire: l.commentaire.trim() === '' ? null : l.commentaire.trim(),
      ...(l.choix ? { choix: l.choix } : {}),
    }));

    this.envoiEnCours.set(true);
    this.error.set(null);
    this.commandeService
      .envoyerEnCuisine(this.commandeId, lignes)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.envoiEnCours.set(false);
          this.viderPanier();
          this.reload();
        },
        error: (err: HttpErrorResponse) => {
          this.envoiEnCours.set(false);
          this.error.set(apiErrorMessage(err, 'Envoi impossible.'));
        },
      });
  }

  /**
   * La ligne visée a déjà déstocké : il faut dire ce que devient le stock.
   * Pour un menu, dès qu'un de ses plats est servi.
   */
  readonly stockDecharge = computed(() => {
    const ligne = this.ligneCible();
    if (ligne === null) {
      return false;
    }
    if (this.estServie()) {
      return true;
    }
    return ligne.est_menu
      ? (this.platsDuMenu().get(ligne.id) ?? []).some((p) => p.servie_le !== null)
      : ligne.servie_le !== null;
  });

  openAnnulerLigne(ligne: LigneCommandeClient): void {
    this.ligneCible.set(ligne);
    this.annulerLigneForm.reset({ motif: '', sort: 'remise_en_stock' });
    this.formError.set(null);
    this.drawerMode.set('annuler-ligne');
  }

  annulerLigne(): void {
    const ligne = this.ligneCible();
    if (this.annulerLigneForm.invalid || this.busy() || !ligne) {
      this.annulerLigneForm.markAllAsTouched();
      return;
    }
    const value = this.annulerLigneForm.getRawValue();
    const payload = this.stockDecharge()
      ? { motif: value.motif, sort: value.sort }
      : { motif: value.motif };
    this.busy.set(true);
    this.formError.set(null);
    this.commandeService
      .annulerLigne(this.commandeId, ligne.id, payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.drawerMode.set(null);
          this.reload();
        },
        error: (err: HttpErrorResponse) => {
          this.busy.set(false);
          this.formError.set(apiErrorMessage(err, 'Annulation impossible.'));
        },
      });
  }

  // ─────────── transitions ───────────

  private action(call: ReturnType<CommandeClientService['servir']>, ok: string): void {
    this.busy.set(true);
    this.error.set(null);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (commande) => {
        this.busy.set(false);
        this.commande.set(commande);
      },
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(err, `${ok} impossible.`));
      },
    });
  }

  servir(): void {
    this.action(this.commandeService.servir(this.commandeId), 'Service');
  }

  encaisser(): void {
    this.action(this.commandeService.encaisser(this.commandeId), 'Encaissement');
  }

  /** Ouvre la facture (A4) dans un nouvel onglet. */
  imprimerFacture(): void {
    this.ouvrirPdf(
      this.pdfService.factureClient(this.commandeId),
      `facture-${this.commandeId}.pdf`,
    );
  }

  /**
   * Ouvre l'addition (ticket 80mm) : le détail et le TOTAL À PAYER, sans aucune
   * ligne de paiement. Le reçu, lui, prouve un paiement déjà encaissé.
   */
  imprimerAddition(): void {
    this.ouvrirPdf(
      this.pdfService.additionClient(this.commandeId),
      `addition-${this.commandeId}.pdf`,
    );
  }

  /** Ouvre le reçu (ticket 80mm) dans un nouvel onglet. */
  imprimerRecu(): void {
    this.ouvrirPdf(this.pdfService.recuClient(this.commandeId), `recu-${this.commandeId}.pdf`);
  }

  private ouvrirPdf(source$: Observable<Blob>, nomFichier: string): void {
    if (this.pdfBusy()) {
      return;
    }
    this.pdfBusy.set(true);
    this.error.set(null);
    source$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        ouvrirPdfDansOnglet(blob, nomFichier);
        this.pdfBusy.set(false);
      },
      error: (err: HttpErrorResponse) => {
        this.pdfBusy.set(false);
        this.error.set(apiErrorMessage(err, 'Génération du PDF impossible.'));
      },
    });
  }

  /** Vrai quand la commande n'a jamais rien porté : l'abandon est gratuit. */
  readonly peutEtreLiberee = computed(() => this.commande()?.peut_etre_liberee === true);

  /**
   * Abandon d'une commande vierge : aucun motif demandé, aucune trace
   * d'annulation. Taper une table la réserve ; défaire ce geste ne doit pas
   * coûter une justification, ni polluer la piste d'audit des annulations.
   */
  async libererTable(): Promise<void> {
    if (this.busy()) {
      return;
    }
    const confirme = await this.alertes.confirmer({
      titre: 'Libérer la table ?',
      texte: 'La commande, encore vide, sera supprimée.',
      confirmer: 'Libérer',
      danger: true,
    });
    if (!confirme) {
      return;
    }

    this.busy.set(true);
    this.commandeService
      .liberer(this.commandeId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.router.navigate(['/vente/caisse/commandes']),
        error: (err: HttpErrorResponse) => {
          this.busy.set(false);
          this.alertes.erreur(apiErrorMessage(err, 'Libération impossible.'));
        },
      });
  }

  async annulerCommande(): Promise<void> {
    const motif = await this.alertes.saisir({
      titre: 'Annuler la commande',
      label: 'Motif d’annulation',
      placeholder: 'Erreur de saisie, départ du client…',
      obligatoire: 'Indiquez le motif : il est repris dans la piste d’audit.',
      confirmer: 'Annuler la commande',
      annuler: 'Revenir',
      danger: true,
    });
    if (!motif) {
      return;
    }
    this.action(this.commandeService.annuler(this.commandeId, { motif }), 'Annulation');
  }

  // ─────────── paiement ───────────

  openPaiement(): void {
    this.paiementForm.reset({
      mode_de_paiement_id: modeParDefaut(this.modes()),
      montant: Number(this.commande()?.reste_a_payer ?? 0),
      montant_recu: 0,
      pourboire: 0,
      appartement: this.commande()?.appartement_nom ?? '',
    });
    this.formError.set(null);
    this.drawerMode.set('paiement');
  }

  /** « Gardez la monnaie » : tout ce qui restait à rendre devient pourboire. */
  garderLaMonnaie(): void {
    if (this.monnaieSaisie() <= 0) {
      return;
    }
    this.paiementForm.patchValue({
      pourboire: pourboireApresAvoirGardeLaMonnaie(this.saisie()),
    });
  }

  /** Sélection d'un mode par bouton, en lieu et place d'une liste déroulante. */
  choisirMode(id: number): void {
    this.paiementForm.patchValue({ mode_de_paiement_id: id });
  }

  ajouterPaiement(): void {
    if (this.paiementForm.invalid || this.busy()) {
      this.paiementForm.markAllAsTouched();
      return;
    }
    if (this.recuManquant()) {
      this.formError.set('Saisissez les espèces tendues par le client.');

      return;
    }
    if (this.recuInsuffisant()) {
      this.formError.set('Le montant reçu ne couvre pas le montant encaissé et le pourboire.');

      return;
    }
    const appartement = this.paiementForm.getRawValue().appartement;
    if (appartementManquant(this.modeExigeAppartement(), appartement)) {
      this.formError.set(
        "Saisissez l'appartement du client : c'est le séjour que la réception facturera.",
      );

      return;
    }
    this.busy.set(true);
    this.formError.set(null);
    const payload = payloadPaiement(
      this.paiementForm.getRawValue().mode_de_paiement_id,
      this.saisie(),
      appartement,
    );
    const envoi: Observable<unknown> = this.impayeSessionFermee()
      ? this.commandeService.reglerImpaye(this.commandeId, payload)
      : this.commandeService.ajouterPaiement(this.commandeId, payload);
    envoi.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        this.drawerMode.set(null);
        this.reload();
      },
      error: (err: HttpErrorResponse) => {
        this.busy.set(false);
        this.formError.set(apiErrorMessage(err, 'Paiement impossible.'));
      },
    });
  }

  // ─────────── remise ───────────

  openRemise(): void {
    this.remiseForm.reset({ type: 'pourcentage', valeur: 0, motif: '' });
    this.formError.set(null);
    this.drawerMode.set('remise');
  }

  ajouterRemise(): void {
    if (this.remiseForm.invalid || this.busy()) {
      this.remiseForm.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.formError.set(null);
    this.commandeService
      .ajouterRemise(this.commandeId, this.remiseForm.getRawValue())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.drawerMode.set(null);
          this.reload();
        },
        error: (err: HttpErrorResponse) => {
          this.busy.set(false);
          this.formError.set(apiErrorMessage(err, 'Remise refusée (seuil dépassé ?).'));
        },
      });
  }

  closeDrawer(): void {
    this.drawerMode.set(null);
  }
}

/** Ligne du panier local, avant tout enregistrement en base. */
interface LignePanier {
  produitId: number;
  libelle: string;
  /** Pour un menu : prix de la carte + suppléments des plats choisis. */
  prix: number;
  quantite: number;
  commentaire: string;
  /** Plats choisis, quand la ligne est un menu. */
  choix?: { section_id: number; produit_id: number }[];
  /** Résumé lisible des choix (« Salade · Côte de bœuf »). */
  detail?: string;
}

/** Un envoi en cuisine, tel qu'affiché sur le ticket. */
interface TourTicket {
  numero: number;
  envoyeeLe: string | null;
  etat: 'servi' | 'en cuisine' | 'non envoyé';
  lignes: LigneCommandeClient[];
}
