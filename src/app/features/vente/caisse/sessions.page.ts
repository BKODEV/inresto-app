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
import { MontantPipe, MontantSignePipe } from '../../../shared/format/nombre.pipes';
import { ListeFiltree } from '../../../shared/liste/liste-filtree';
import { BarreFiltresComponent } from '../../../shared/liste/barre-filtres.component';
import { TriColonneComponent } from '../../../shared/liste/tri-colonne.component';

type DrawerMode = 'ouvrir' | 'fermer' | 'verser' | 'position';

@Component({
  selector: 'app-sessions-page',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    DatePipe,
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

  readonly sessionOuverte = computed(
    () => this.sessions().find((s) => s.statut === 'ouverte') ?? null,
  );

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
    this.fermerForm.reset({ notes: '', forcer: false, motif_forcage: '' });
    // Toutes les cases vides : le formulaire ne souffle AUCUN montant attendu,
    // ni pour le tiroir ni pour le terminal. Le montrer inviterait à le
    // recopier au lieu de compter, et le rapprochement ne vaudrait plus rien.
    this.constats.set({});
    this.formError.set(null);
    this.drawerMode.set('fermer');
  }

  onConstat(modeId: number, valeur: string): void {
    const nombre = valeur.trim() === '' ? null : Number(valeur);
    this.constats.update((actuels) => ({
      ...actuels,
      [modeId]: nombre === null || Number.isNaN(nombre) ? null : nombre,
    }));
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
    const forcer = this.fermerForm.getRawValue().forcer && this.peutForcer();

    const manquants = this.contenantsNonComptes();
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
        notes: this.fermerForm.getRawValue().notes,
        ...(forcer
          ? { forcer: true, motif_forcage: this.fermerForm.getRawValue().motif_forcage }
          : {}),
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
