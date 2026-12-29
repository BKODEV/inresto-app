import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import { CaisseService } from '../../../core/api/caisse/caisse.service';
import { Caisse } from '../../../core/api/caisse/caisse.model';
import { SessionCaisseService } from '../../../core/api/session-caisse/session-caisse.service';
import {
  EcartSens,
  PositionCaisse,
  SessionCaisse,
} from '../../../core/api/session-caisse/session-caisse.model';
import { SelectedSiteService } from '../../../core/site/selected-site.service';
import { SiteRequisComponent } from '../../../shared/site-requis/site-requis.component';
import { apiErrorMessage } from '../../../core/api/api-error.util';
import { PdfService, ouvrirPdfDansOnglet } from '../../../core/api/pdf/pdf.service';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { ModeDePaiement } from '../../../core/api/mode-de-paiement/mode-de-paiement.model';
import { modesProposables } from '../../../core/api/mode-de-paiement/mode-de-paiement.util';
import { VersementService } from '../../../core/api/versement/versement.service';
import { DestinationVersement, Versement } from '../../../core/api/versement/versement.model';
import { AuthService } from '../../../core/auth/auth.service';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { MontantPipe, MontantSignePipe } from '../../../shared/format/nombre.pipes';
import { ListeFiltree } from '../../../shared/liste/liste-filtree';
import { BarreFiltresComponent } from '../../../shared/liste/barre-filtres.component';
import { TriColonneComponent } from '../../../shared/liste/tri-colonne.component';

type DrawerMode = 'ouvrir' | 'differee' | 'fermer' | 'verser' | 'position';

/** Valeur d'un `<input type="datetime-local">` (heure locale) → ISO 8601. */
export function localVersIso(valeur: string): string | null {
  if (valeur.trim() === '') {
    return null;
  }
  const date = new Date(valeur);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Date → valeur d'un `<input type="datetime-local">`, en heure locale. */
export function isoVersLocal(date: Date): string {
  const deux = (n: number): string => String(n).padStart(2, '0');

  return `${date.getFullYear()}-${deux(date.getMonth() + 1)}-${deux(date.getDate())}T${deux(date.getHours())}:${deux(date.getMinutes())}`;
}

@Component({
  selector: 'app-sessions-page',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    DatePipe,
    RouterLink,
    SiteRequisComponent,
    MontantPipe,
    MontantSignePipe,
    BarreFiltresComponent,
    TriColonneComponent,
  ],
  templateUrl: './sessions.page.html',
  styleUrl: './caisse.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionsPage implements OnInit {
  private readonly caisseService = inject(CaisseService);
  private readonly sessionService = inject(SessionCaisseService);
  private readonly selectedSite = inject(SelectedSiteService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly pdfService = inject(PdfService);
  private readonly modeService = inject(ModeDePaiementService);
  private readonly versementService = inject(VersementService);
  private readonly auth = inject(AuthService);
  private readonly alertes = inject(AlerteService);

  // Toutes les caisses chargées, puis restreintes au site global (via leur PDV).
  private readonly allCaisses = signal<Caisse[]>([]);
  readonly currentSite = this.selectedSite.selectedSite;
  readonly estConsolide = this.selectedSite.estConsolide;
  readonly caisses = computed(() => {
    const siteId = this.selectedSite.selectedId();
    return siteId === null
      ? []
      : this.allCaisses().filter((c) => c.point_de_vente?.site_id === siteId);
  });
  readonly selectedCaisseId = signal<number | null>(null);
  readonly sessions = signal<SessionCaisse[]>([]);
  readonly loading = signal(true);
  readonly loadingSessions = signal(false);

  readonly liste = new ListeFiltree<SessionCaisse>({
    source: this.sessions,
    texte: (s) => [String(s.id)],
    colonnes: {
      id: (s) => s.id,
      ouvert: (s) => s.ouvert_le,
      ferme: (s) => s.ferme_le,
      fonds: (s) => Number(s.fonds_initial),
      theorique: (s) => (s.montant_theorique === null ? null : Number(s.montant_theorique)),
      reel: (s) => (s.montant_reel === null ? null : Number(s.montant_reel)),
      hors: (s) => Number(s.montant_hors_caisse ?? 0),
      transition: (s) => (s.ecart_ouverture === null ? null : Math.abs(Number(s.ecart_ouverture))),
      ecart: (s) => (s.ecart === null ? null : Math.abs(Number(s.ecart))),
      statut: (s) => s.statut,
    },
    // La plus récente d'abord.
    triParDefaut: { cle: 'ouvert', sens: 'desc' },
    filtres: { statut: (s, v) => s.statut === v },
  });

  readonly drawerMode = signal<DrawerMode | null>(null);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly closingSession = signal<SessionCaisse | null>(null);
  readonly pdfBusy = signal(false);

  /**
   * Lire ce que le tiroir devrait contenir est un niveau de confiance à part :
   * `session_caisse.view` ouvre la liste des sessions, pas leur théorique.
   *
   * La permission ne suffit d'ailleurs pas — l'API refuse en plus la lecture au
   * PORTEUR de la session ouverte, quel que soit son rôle. On propose donc le
   * geste et on affiche son refus tel quel, plutôt que de masquer le bouton
   * d'après un calcul que le serveur seul fait autorité pour trancher.
   */
  readonly peutLirePosition = computed(() =>
    this.auth.hasPermission('session_caisse.consulter_theorique'),
  );
  readonly position = signal<PositionCaisse | null>(null);
  readonly positionLoading = signal(false);
  readonly positionError = signal<string | null>(null);
  readonly positionSession = signal<SessionCaisse | null>(null);

  /**
   * Sortir de l'argent du tiroir est un geste distinct de l'encaissement : il
   * a sa propre permission, sans quoi tout caissier pourrait vider la caisse du
   * seul fait qu'il sait y encaisser.
   */
  readonly peutVerser = computed(() => this.auth.hasPermission('versement.create'));
  readonly versements = signal<Versement[]>([]);

  readonly verserForm = this.fb.nonNullable.group({
    montant: [0, [Validators.required, Validators.min(0.01)]],
    destination: ['coffre' as DestinationVersement, Validators.required],
    remis_a: [''],
    reference: [''],
    notes: [''],
  });

  /**
   * « Personnel » n'y figure pas volontairement : un reversement de pourboires
   * doit désigner de quel solde il se retire, et cela se fait depuis l'écran
   * Pourboires où le bénéficiaire est la ligne cliquée. L'offrir ici obligerait
   * à parcourir un sélecteur d'utilisateurs pour la même chose.
   */
  readonly destinations: { valeur: DestinationVersement; libelle: string }[] = [
    { valeur: 'coffre', libelle: 'Coffre' },
    { valeur: 'banque', libelle: 'Banque' },
    { valeur: 'direction', libelle: 'Direction' },
    { valeur: 'autre', libelle: 'Autre' },
  ];

  /** La session du jour. Une saisie différée vit à côté, sans l'occuper. */
  readonly sessionOuverte = computed(
    () => this.sessions().find((s) => s.statut === 'ouverte' && !s.saisie_differee) ?? null,
  );

  /** Rattrapage en cours sur cette caisse (une seule à la fois). */
  readonly differeeOuverte = computed(
    () => this.sessions().find((s) => s.statut === 'ouverte' && s.saisie_differee) ?? null,
  );

  /** Réparer une ouverture par erreur. Permission dédiée, hors des rôles par défaut. */
  readonly peutSupprimer = computed(() => this.auth.hasPermission('session_caisse.supprimer'));

  /**
   * Supprime une session ouverte par erreur. L'API refuse dès qu'il s'y est
   * passé quelque chose (plat, paiement, versement) : son message s'affiche
   * tel quel, la session se ferme alors normalement.
   */
  async supprimer(session: SessionCaisse): Promise<void> {
    const ok = await this.alertes.confirmer({
      titre: `Supprimer la session #${session.id} ?`,
      texte:
        'À réserver à une session ouverte par erreur. Les notes vides qu’elle porte disparaissent avec elle. Cette action est irréversible.',
      confirmer: 'Supprimer',
      danger: true,
    });
    if (!ok) {
      return;
    }
    this.sessionService
      .supprimer(session.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.sessions.update((list) => list.filter((s) => s.id !== session.id));
          this.alertes.succes(`Session #${session.id} supprimée.`);
        },
        error: (err: HttpErrorResponse) =>
          this.alertes.erreur(
            apiErrorMessage(err, 'Suppression impossible.'),
            'Session non supprimée',
          ),
      });
  }

  readonly peutSaisieDifferee = computed(() =>
    this.auth.hasPermission('session_caisse.saisie_differee'),
  );

  /**
   * Fermer malgré des notes servies non réglées (un résident qui paiera
   * demain) : elles passent sur la session suivante. Permission dédiée.
   */
  readonly peutReporterImpayes = computed(() =>
    this.auth.hasPermission('session_caisse.reporter_impayes'),
  );

  readonly differeeForm = this.fb.nonNullable.group({
    ouvert_le: ['', Validators.required],
    fonds_initial: [0, [Validators.min(0)]],
    notes: [''],
  });

  /** La session en cours de fermeture est-elle un rattrapage ? */
  readonly fermetureDifferee = computed(() => this.closingSession()?.saisie_differee === true);

  readonly ouvrirForm = this.fb.nonNullable.group({
    fonds_initial: [0, [Validators.min(0)]],
  });
  readonly fermerForm = this.fb.nonNullable.group({
    notes: [''],
    // Passer outre le compte d'un contenant qu'on ne peut pas vérifier ce soir
    // — un terminal en panne. Sans issue, la caisse resterait ouverte et le
    // service suivant ne pourrait pas démarrer.
    forcer: [false],
    motif_forcage: [''],
    // Saisie différée : fin de la période rattrapée (datetime-local).
    date_fin: [''],
    reporter_impayes: [false],
    motif_report: [''],
  });

  readonly peutForcer = computed(() => this.auth.hasPermission('session_caisse.forcer_fermeture'));

  /** Modes de paiement actifs : un contenant à rapprocher par mode. */
  readonly modes = signal<ModeDePaiement[]>([]);

  /**
   * Ce que le caissier déclare, contenant par contenant. Une simple table
   * plutôt qu'un formulaire réactif : les contrôles sont indexés par des
   * identifiants de base qui changent d'un établissement à l'autre, et un
   * `FormRecord` n'apporterait ici qu'une couche de plus.
   *
   * Absent de la table = non rapproché, ce qui est licite : un virement arrive
   * à la banque quand il arrive.
   */
  readonly constats = signal<Record<number, number | null>>({});

  /**
   * Fermer pour CORRIGER, pas pour compter : le théorique s'affiche à côté de
   * chaque champ. Réservé à une permission dédiée (super-admin d'office), et
   * toujours vrai pour une saisie différée, qui n'a pas de tiroir physique à
   * protéger. L'API trace la fermeture comme « théorique visible ».
   */
  readonly peutVoirTheoriqueFermeture = computed(() =>
    this.auth.hasPermission('session_caisse.voir_theorique_fermeture'),
  );
  readonly theoriqueVisible = computed(
    () => this.fermetureDifferee() || this.peutVoirTheoriqueFermeture(),
  );
  /** Théorique par mode de paiement, chargé à l'ouverture du tiroir de fermeture. */
  readonly theoriqueFermeture = signal<Record<number, number> | null>(null);

  /** Recopie le théorique dans chaque champ : le point de départ d'une correction. */
  reprendreTheorique(): void {
    const theorique = this.theoriqueFermeture();
    if (theorique === null) {
      return;
    }
    const constats: Record<number, number | null> = {};
    for (const mode of this.modes()) {
      constats[mode.id] = theorique[mode.id] ?? 0;
    }
    this.constats.set(constats);
  }

  /** Écart saisi − théorique pour un mode, ou null tant que rien n'est saisi. */
  ecartFermeture(modeId: number): number | null {
    const constat = this.constats()[modeId];
    const theorique = this.theoriqueFermeture();
    if (constat === null || constat === undefined || theorique === null) {
      return null;
    }
    return constat - (theorique[modeId] ?? 0);
  }

  /**
   * Tout moyen de paiement accepté est vérifiable le soir même : on compte le
   * tiroir, on lit le ticket du terminal. Fermer sans compter reviendrait à
   * clôturer sans avoir contrôlé — un mode qu'on ne saurait pas vérifier se
   * désactive dans les paramètres.
   *
   * Zéro est un compte valide ; c'est l'absence de saisie qui manque.
   */
  readonly contenantsNonComptes = computed(() => {
    const constats = this.constats();

    return this.modes().filter(
      (mode) => constats[mode.id] === null || constats[mode.id] === undefined,
    );
  });

  constructor() {
    // Aligne la caisse sélectionnée sur le site global et recharge ses sessions.
    effect(() => {
      const list = this.caisses();
      const current = untracked(() => this.selectedCaisseId());
      if (current !== null && list.some((c) => c.id === current)) {
        return;
      }
      const next = list[0]?.id ?? null;
      this.selectedCaisseId.set(next);
      if (next !== null) {
        this.loadSessions(next);
      } else {
        this.sessions.set([]);
      }
    });
  }

  /**
   * Ce que l'écart raconte, en toutes lettres. Le badge affichait un rouge
   * unique dès que l'écart n'était pas nul : un excédent et un manquant s'y
   * confondaient, alors qu'ils appellent des vérifications opposées.
   */
  readonly libelleEcart: Record<EcartSens, string> = {
    // Personne n'a compté : on ne qualifie rien. Afficher « juste » laisserait
    // croire à une vérification qui n'a pas eu lieu.
    non_rapproche: 'Non rapproché',
    juste: 'Caisse juste',
    tolere: 'Écart toléré',
    excedent: 'Excédent',
    manquant: 'Manquant',
  };

  ngOnInit(): void {
    this.modeService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((modes) => this.modes.set(modesProposables(modes)));

    this.caisseService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (caisses) => {
          this.allCaisses.set(caisses);
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }

  selectCaisse(id: number): void {
    this.selectedCaisseId.set(id);
    this.loadSessions(id);
  }

  private loadSessions(id: number): void {
    this.loadingSessions.set(true);
    this.sessionService
      .list(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sessions) => {
          this.sessions.set(sessions);
          this.loadingSessions.set(false);
        },
        error: () => this.loadingSessions.set(false),
      });

    if (this.peutVerser()) {
      this.versementService
        .list(id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (versements) => this.versements.set(versements),
          error: () => this.versements.set([]),
        });
    }
  }

  onCaisseChange(value: string): void {
    this.selectCaisse(Number(value));
  }

  openOuvrir(): void {
    this.ouvrirForm.reset({ fonds_initial: 0 });
    this.formError.set(null);
    this.drawerMode.set('ouvrir');
  }

  openVerser(): void {
    this.verserForm.reset({
      montant: 0,
      destination: 'coffre',
      remis_a: '',
      reference: '',
      notes: '',
    });
    this.formError.set(null);
    this.drawerMode.set('verser');
  }

  verser(): void {
    const caisseId = this.selectedCaisseId();
    if (this.verserForm.invalid || this.saving() || caisseId === null) {
      this.verserForm.markAllAsTouched();

      return;
    }
    this.saving.set(true);
    this.formError.set(null);

    const raw = this.verserForm.getRawValue();
    this.versementService
      .create(caisseId, {
        montant: raw.montant,
        destination: raw.destination,
        remis_a: raw.remis_a || null,
        reference: raw.reference || null,
        notes: raw.notes || null,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (versement) => {
          this.versements.update((list) => [versement, ...list]);
          this.saving.set(false);
          this.drawerMode.set(null);
          // Le théorique de la session ouverte vient de baisser d'autant.
          this.loadSessions(caisseId);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.formError.set(apiErrorMessage(err, 'Versement impossible.'));
        },
      });
  }

  /**
   * Ce que la caisse devrait contenir maintenant, sans attendre la fermeture.
   *
   * Un 403 n'est pas une panne ici : c'est la règle du comptage à l'aveugle qui
   * s'applique au porteur du tiroir. Le message du serveur l'explique, on
   * l'affiche donc mot pour mot.
   */
  openPosition(session: SessionCaisse): void {
    this.positionSession.set(session);
    this.position.set(null);
    this.positionError.set(null);
    this.positionLoading.set(true);
    this.drawerMode.set('position');

    this.sessionService
      .position(session.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (position) => {
          this.position.set(position);
          this.positionLoading.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.positionLoading.set(false);
          this.positionError.set(apiErrorMessage(err, 'Position indisponible.'));
        },
      });
  }

  /**
   * Ce dont l'établissement dispose réellement : le tiroir moins ce qui y est
   * physiquement mais appartient aux serveurs. Le taire annoncerait plus
   * d'argent qu'il n'y en a.
   */
  readonly positionDisponible = computed(() => {
    const position = this.position();

    return position === null ? 0 : position.total_en_tiroir - position.pourboires_dus.total;
  });

  openFermer(session: SessionCaisse): void {
    this.closingSession.set(session);
    this.fermerForm.reset({
      notes: '',
      forcer: false,
      motif_forcage: '',
      date_fin: '',
      reporter_impayes: false,
      motif_report: '',
    });
    // Toutes les cases vides : le formulaire ne souffle AUCUN montant attendu,
    // ni pour le tiroir ni pour le terminal. Le montrer inviterait à le
    // recopier au lieu de compter, et le rapprochement ne vaudrait plus rien.
    this.constats.set({});
    this.formError.set(null);
    this.theoriqueFermeture.set(null);
    this.drawerMode.set('fermer');

    // Sauf pour qui corrige : lui voit le théorique, l'API garde la trace.
    if (this.theoriqueVisible()) {
      this.sessionService
        .position(session.id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (position) => {
            const theorique: Record<number, number> = {};
            for (const c of position.contenants) {
              theorique[c.mode_de_paiement_id] = c.theorique;
            }
            this.theoriqueFermeture.set(theorique);
          },
          error: () => this.theoriqueFermeture.set(null),
        });
    }
  }

  onConstat(modeId: number, valeur: string): void {
    const nombre = valeur.trim() === '' ? null : Number(valeur);
    this.constats.update((actuels) => ({
      ...actuels,
      [modeId]: nombre === null || Number.isNaN(nombre) ? null : nombre,
    }));
  }

  openDifferee(): void {
    // Hier midi par défaut : le cas courant est de rattraper la veille.
    const hier = new Date();
    hier.setDate(hier.getDate() - 1);
    hier.setHours(12, 0, 0, 0);
    this.differeeForm.reset({ ouvert_le: isoVersLocal(hier), fonds_initial: 0, notes: '' });
    this.formError.set(null);
    this.drawerMode.set('differee');
  }

  ouvrirDifferee(): void {
    const caisseId = this.selectedCaisseId();
    const raw = this.differeeForm.getRawValue();
    const ouvertLe = localVersIso(raw.ouvert_le);
    if (this.differeeForm.invalid || this.saving() || caisseId === null || ouvertLe === null) {
      this.formError.set(ouvertLe === null ? 'Indiquez le début de la période à rattraper.' : null);
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    this.sessionService
      .ouvrirDifferee({
        caisse_id: caisseId,
        ouvert_le: ouvertLe,
        fonds_initial: raw.fonds_initial,
        notes: raw.notes.trim() || null,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (session) => {
          this.sessions.update((list) => [session, ...list]);
          this.saving.set(false);
          this.drawerMode.set(null);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.formError.set(apiErrorMessage(err, 'Ouverture de la saisie différée impossible.'));
        },
      });
  }

  closeDrawer(): void {
    this.drawerMode.set(null);
  }

  ouvrir(): void {
    const caisseId = this.selectedCaisseId();
    if (this.ouvrirForm.invalid || this.saving() || caisseId === null) {
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    this.sessionService
      .ouvrir({ caisse_id: caisseId, fonds_initial: this.ouvrirForm.getRawValue().fonds_initial })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (session) => {
          this.sessions.update((list) => [session, ...list]);
          this.saving.set(false);
          this.drawerMode.set(null);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.formError.set(apiErrorMessage(err, 'Ouverture impossible.'));
        },
      });
  }

  /**
   * Rapport de fermeture (ticket Z). Imprimable à nouveau depuis la liste : un
   * ticket se perd, et le rapprochement doit rester consultable.
   */
  imprimerRapport(session: SessionCaisse): void {
    if (this.pdfBusy()) {
      return;
    }
    this.pdfBusy.set(true);
    this.pdfService
      .rapportFermeture(session.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          this.pdfBusy.set(false);
          ouvrirPdfDansOnglet(blob, `rapport-fermeture-${session.id}.pdf`);
        },
        error: (err: HttpErrorResponse) => {
          this.pdfBusy.set(false);
          this.formError.set(apiErrorMessage(err, 'Impression impossible.'));
        },
      });
  }

  fermer(): void {
    const session = this.closingSession();
    if (this.fermerForm.invalid || this.saving() || !session) {
      this.fermerForm.markAllAsTouched();
      return;
    }
    const raw = this.fermerForm.getRawValue();
    const forcer = raw.forcer && this.peutForcer();
    const differee = session.saisie_differee === true;
    const reporter = !differee && raw.reporter_impayes && this.peutReporterImpayes();
    const dateFin = differee ? localVersIso(raw.date_fin) : null;

    if (differee && dateFin === null) {
      this.formError.set('Indiquez la fin de la période rattrapée.');

      return;
    }
    if (reporter && raw.motif_report.trim() === '') {
      this.formError.set('Expliquez pourquoi les notes non réglées sont reportées.');

      return;
    }

    // Personne ne recompte le tiroir d'hier : en saisie différée, le comptage
    // est facultatif.
    const manquants = differee ? [] : this.contenantsNonComptes();
    if (manquants.length > 0 && !forcer) {
      this.formError.set(
        `Comptez chaque moyen de paiement avant de fermer : ${manquants
          .map((mode) => mode.libelle)
          .join(', ')}.`,
      );

      return;
    }
    if (forcer && this.fermerForm.getRawValue().motif_forcage.trim() === '') {
      // Un forçage sans explication ne vaut pas mieux qu'un trou.
      this.formError.set('Expliquez pourquoi la fermeture est forcée.');

      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    const constats = this.constats();

    this.sessionService
      .fermer(session.id, {
        notes: raw.notes,
        ...(forcer && !differee ? { forcer: true, motif_forcage: raw.motif_forcage } : {}),
        ...(dateFin !== null ? { date_fin: dateFin } : {}),
        ...(reporter ? { reporter_impayes: true, motif_report: raw.motif_report.trim() } : {}),
        rapprochements: this.modes().map((mode) => ({
          mode_de_paiement_id: mode.id,
          montant_constate: constats[mode.id] ?? null,
        })),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.sessions.update((list) => list.map((s) => (s.id === updated.id ? updated : s)));
          this.saving.set(false);
          this.drawerMode.set(null);
          // Le rapport sort dans la foulée, comme le reçu après un règlement :
          // c'est le document qu'on classe dans le tiroir en le refermant.
          this.imprimerRapport(updated);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.formError.set(apiErrorMessage(err, 'Fermeture impossible.'));
        },
      });
  }
}
