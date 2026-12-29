import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { SessionsPage, isoVersLocal, localVersIso } from './sessions.page';
import { EcartSens } from '../../../core/api/session-caisse/session-caisse.model';
import { SessionCaisseService } from '../../../core/api/session-caisse/session-caisse.service';
import { CaisseService } from '../../../core/api/caisse/caisse.service';
import { PdfService } from '../../../core/api/pdf/pdf.service';
import { VersementService } from '../../../core/api/versement/versement.service';
import { AuthService } from '../../../core/auth/auth.service';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { SelectedSiteService } from '../../../core/site/selected-site.service';

/**
 * L'écran de fermeture est un écran de contrôle : ce qu'il affiche décide si un
 * responsable va chercher une erreur ou passe son chemin. Ces tests portent sur
 * ce que les chiffres prétendent dire.
 */
describe('SessionsPage — lecture de l’écart de caisse', () => {
  function creer(
    options: {
      fermer?: unknown;
      peutVerser?: boolean;
      peutForcer?: boolean;
      peutLirePosition?: boolean;
      position?: unknown;
      ouvrirDifferee?: unknown;
      supprimer?: unknown;
      confirme?: boolean;
      permissions?: string[];
    } = {},
  ) {
    const rapportFermeture = vi.fn().mockReturnValue(of(new Blob()));
    const creerVersement = vi.fn().mockReturnValue(of({ id: 1, montant: '100000.00' }));
    const position = options.position ?? vi.fn().mockReturnValue(of(positionFactice()));

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionCaisseService,
          useValue: {
            list: () => of([]),
            fermer: options.fermer ?? vi.fn(),
            ouvrirDifferee: options.ouvrirDifferee ?? vi.fn(),
            supprimer: options.supprimer ?? vi.fn(),
            position,
          },
        },
        { provide: PdfService, useValue: { rapportFermeture } },
        {
          provide: AlerteService,
          useValue: {
            confirmer: vi.fn().mockResolvedValue(options.confirme !== false),
            succes: vi.fn(),
            erreur: vi.fn(),
          },
        },
        {
          provide: ModeDePaiementService,
          useValue: {
            list: () =>
              of([
                { id: 5, libelle: 'Espèces', compte_en_caisse: true, ordre: 1, statut: 'actif' },
                { id: 9, libelle: 'Carte', compte_en_caisse: false, ordre: 2, statut: 'actif' },
              ]),
          },
        },
        { provide: CaisseService, useValue: { list: () => of([]) } },
        {
          provide: VersementService,
          useValue: { list: () => of([]), create: creerVersement },
        },
        {
          provide: AuthService,
          useValue: {
            hasPermission: (p: string) => {
              if (options.permissions?.includes(p)) {
                return true;
              }
              if (
                p === 'session_caisse.saisie_differee' ||
                p === 'session_caisse.reporter_impayes' ||
                p === 'session_caisse.supprimer' ||
                p === 'session_caisse.voir_theorique_fermeture'
              ) {
                return false;
              }
              if (p === 'session_caisse.forcer_fermeture') {
                return options.peutForcer === true;
              }
              if (p === 'session_caisse.consulter_theorique') {
                return options.peutLirePosition !== false;
              }

              return options.peutVerser !== false;
            },
          },
        },
        {
          provide: SelectedSiteService,
          useValue: { selectedSite: () => null, estConsolide: () => false, selectedId: () => 1 },
        },
      ],
    });

    const page = TestBed.runInInjectionContext(() => new SessionsPage());

    return { page, rapportFermeture, creerVersement, position };
  }

  function positionFactice() {
    return {
      session_caisse_id: 4,
      caisse: 'Caisse 1',
      ouverte: true,
      fonds_initial: 50000,
      versements_en_service: 80000,
      contenants: [
        { mode_de_paiement_id: 5, mode: 'Espèces', compte_en_caisse: true, theorique: 170000 },
        { mode_de_paiement_id: 9, mode: 'Carte', compte_en_caisse: false, theorique: 300000 },
      ],
      total_en_tiroir: 170000,
      total_hors_tiroir: 300000,
      fonds_non_ventile: 0,
      pourboires_dus: {
        total: 7000,
        par_serveur: [{ user_id: 'u-1', serveur: 'Aminata D.', montant: 7000 }],
      },
    };
  }

  it('nomme les quatre sens de l’écart', () => {
    const { page } = creer();

    expect(page.libelleEcart).toEqual({
      non_rapproche: 'Non rapproché',
      juste: 'Caisse juste',
      tolere: 'Écart toléré',
      excedent: 'Excédent',
      manquant: 'Manquant',
    });
  });

  it('couvre chaque sens renvoyé par l’API', () => {
    // Un sens sans libellé afficherait une cellule vide sur un écran d'argent.
    const { page } = creer();
    const sens: EcartSens[] = ['non_rapproche', 'juste', 'tolere', 'excedent', 'manquant'];

    for (const s of sens) {
      expect(page.libelleEcart[s]).toBeTruthy();
    }
  });

  /**
   * Le rapport se classe dans le tiroir en le refermant : le sortir à la main
   * après coup serait un geste qu'on oublie le soir où il compte.
   */
  it('imprime le rapport dans la foulée de la fermeture', () => {
    const fermee = { id: 4, statut: 'fermee', ecart: '0.00' };
    const { page, rapportFermeture } = creer({ fermer: vi.fn().mockReturnValue(of(fermee)) });

    page.closingSession.set({ id: 4 } as never);
    page.fermer();

    expect(rapportFermeture).toHaveBeenCalledWith(4);
  });

  it('réimprime le rapport d’une session déjà fermée', () => {
    // Un ticket se perd ; le rapprochement doit rester consultable.
    const { page, rapportFermeture } = creer();

    page.imprimerRapport({ id: 9 } as never);

    expect(rapportFermeture).toHaveBeenCalledWith(9);
  });

  /**
   * Le montant attendu ne doit JAMAIS être proposé avant la saisie : le
   * caissier le recopierait au lieu de compter, et le rapprochement ne
   * vaudrait plus rien.
   */
  it('ouvre la fermeture sur des cases vides, sans souffler aucun théorique', () => {
    const { page } = creer();

    page.openFermer({
      id: 4,
      statut: 'ouverte',
      fonds_initial: '100.00',
      ouvert_le: '2026-08-21T08:00:00Z',
    } as never);

    // Vaut pour le tiroir comme pour le terminal : afficher le montant attendu
    // inviterait à le recopier au lieu de compter.
    expect(page.constats()).toEqual({});
  });

  /**
   * Tout moyen de paiement accepté est vérifiable le soir même. Fermer sans
   * compter reviendrait à clôturer sans avoir contrôlé, et l'écart de ce
   * contenant ne se verrait jamais.
   */
  it('refuse de fermer tant qu’un contenant n’est pas compté', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '183500'); // les espèces seulement, la carte manque

    expect(page.contenantsNonComptes().map((m) => m.libelle)).toEqual(['Carte']);

    page.fermer();

    expect(fermer).not.toHaveBeenCalled();
    expect(page.formError()).toContain('Carte');
  });

  it('transmet tous les contenants une fois tous comptés', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '183500');
    page.onConstat(9, '80000');
    page.fermer();

    expect(fermer).toHaveBeenCalledWith(4, {
      notes: '',
      rapprochements: [
        { mode_de_paiement_id: 5, montant_constate: 183500 },
        { mode_de_paiement_id: 9, montant_constate: 80000 },
      ],
    });
  });

  it('tient zéro pour un compte, et une case effacée pour une absence', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '0');
    page.onConstat(9, '0');

    expect(page.contenantsNonComptes()).toEqual([]);

    page.onConstat(9, '');

    expect(page.contenantsNonComptes().map((m) => m.libelle)).toEqual(['Carte']);
  });

  // ───────────────────────── saisie différée ─────────────────────────

  it('convertit l’heure locale du formulaire en ISO, et retour', () => {
    const date = new Date(2026, 11, 16, 12, 0);

    expect(isoVersLocal(date)).toBe('2026-12-16T12:00');
    expect(localVersIso('2026-12-16T12:00')).toBe(date.toISOString());
    expect(localVersIso('')).toBeNull();
  });

  it('ouvre une saisie différée à la date choisie', () => {
    const ouvrirDifferee = vi
      .fn()
      .mockReturnValue(of({ id: 7, statut: 'ouverte', saisie_differee: true }));
    const { page } = creer({ ouvrirDifferee, permissions: ['session_caisse.saisie_differee'] });
    page.selectedCaisseId.set(3);

    page.openDifferee();
    page.differeeForm.patchValue({ ouvert_le: '2026-12-15T08:00', fonds_initial: 0 });
    page.ouvrirDifferee();

    expect(ouvrirDifferee).toHaveBeenCalledWith({
      caisse_id: 3,
      ouvert_le: new Date(2026, 11, 15, 8, 0).toISOString(),
      fonds_initial: 0,
      notes: null,
    });
    expect(page.differeeOuverte()?.id).toBe(7);
    expect(page.sessionOuverte()).toBeNull();
  });

  it('ferme une saisie différée à la date de fin, sans exiger le comptage', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 7, statut: 'fermee' }));
    const { page } = creer({ fermer, permissions: ['session_caisse.saisie_differee'] });
    page.ngOnInit();

    page.openFermer({ id: 7, saisie_differee: true } as never);
    page.fermer();
    expect(fermer).not.toHaveBeenCalled();
    expect(page.formError()).toContain('fin de la période');

    page.fermerForm.patchValue({ date_fin: '2026-12-15T23:00' });
    page.fermer();

    expect(fermer).toHaveBeenCalledWith(7, {
      notes: '',
      date_fin: new Date(2026, 11, 15, 23, 0).toISOString(),
      rapprochements: [
        { mode_de_paiement_id: 5, montant_constate: null },
        { mode_de_paiement_id: 9, montant_constate: null },
      ],
    });
  });

  // ───────────────────────── théorique visible (corrections) ─────────────────────────

  it("ferme à l'aveugle sans la permission de correction : aucun théorique chargé", () => {
    const { page, position } = creer();
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);

    expect(position).not.toHaveBeenCalled();
    expect(page.theoriqueFermeture()).toBeNull();
  });

  it('montre le théorique à qui corrige et sait le reprendre dans les champs', () => {
    const { page, position } = creer({ permissions: ['session_caisse.voir_theorique_fermeture'] });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);

    expect(position).toHaveBeenCalledWith(4);
    expect(page.theoriqueFermeture()).toEqual({ 5: 170000, 9: 300000 });

    page.reprendreTheorique();
    expect(page.constats()).toEqual({ 5: 170000, 9: 300000 });

    page.onConstat(5, '165000');
    expect(page.ecartFermeture(5)).toBe(-5000);
  });

  it('montre toujours le théorique en fermant une saisie différée', () => {
    const { page, position } = creer();
    page.ngOnInit();

    page.openFermer({ id: 33, saisie_differee: true } as never);

    expect(position).toHaveBeenCalledWith(33);
  });

  // ───────────────────────── suppression ─────────────────────────

  it('supprime une session ouverte par erreur après confirmation', async () => {
    const supprimer = vi.fn().mockReturnValue(of(undefined));
    const { page } = creer({ supprimer, permissions: ['session_caisse.supprimer'] });
    page.sessions.set([{ id: 32, statut: 'ouverte' }] as never);

    expect(page.peutSupprimer()).toBe(true);
    await page.supprimer({ id: 32 } as never);

    expect(supprimer).toHaveBeenCalledWith(32);
    expect(page.sessions()).toEqual([]);
  });

  it('ne supprime rien si la confirmation est refusée', async () => {
    const supprimer = vi.fn().mockReturnValue(of(undefined));
    const { page } = creer({ supprimer, confirme: false });

    expect(page.peutSupprimer()).toBe(false);
    await page.supprimer({ id: 32 } as never);

    expect(supprimer).not.toHaveBeenCalled();
  });

  // ───────────────────────── report des impayés ─────────────────────────

  it('reporte les notes non réglées avec leur motif, sous la permission dédiée', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer, permissions: ['session_caisse.reporter_impayes'] });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '0');
    page.onConstat(9, '0');
    page.fermerForm.patchValue({ reporter_impayes: true, motif_report: '' });
    page.fermer();
    expect(fermer).not.toHaveBeenCalled();

    page.fermerForm.patchValue({ motif_report: ' Résident B12 ' });
    page.fermer();

    expect(fermer).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ reporter_impayes: true, motif_report: 'Résident B12' }),
    );
  });

  it('n’envoie aucun report sans la permission', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '0');
    page.onConstat(9, '0');
    page.fermerForm.patchValue({ reporter_impayes: true, motif_report: 'x' });
    page.fermer();

    expect(fermer.mock.calls[0][1]).not.toHaveProperty('reporter_impayes');
  });

  // ───────────────────────── position du tiroir ─────────────────────────

  /**
   * « Combien avons-nous, là, maintenant » ne se demandait à personne : le
   * théorique n'existait qu'à la fermeture.
   */
  it('charge la position de la session demandée', () => {
    const { page, position } = creer();

    page.openPosition({ id: 4, statut: 'ouverte' } as never);

    expect(position).toHaveBeenCalledWith(4);
    expect(page.position()?.total_en_tiroir).toBe(170000);
    expect(page.positionError()).toBeNull();
  });

  /**
   * Le pourboire est physiquement dans le tiroir mais n'appartient pas à
   * l'établissement : l'inclure dans le disponible annoncerait plus d'argent
   * qu'il n'y en a.
   */
  it('retranche du disponible ce qui est dû aux serveurs', () => {
    const { page } = creer();

    page.openPosition({ id: 4, statut: 'ouverte' } as never);

    // 170 000 dans le tiroir, dont 7 000 qui ne nous appartiennent pas.
    expect(page.positionDisponible()).toBe(163000);
  });

  /**
   * Le refus au porteur du tiroir n'est pas une panne : c'est la règle du
   * comptage à l'aveugle. Le message du serveur l'explique, l'écran doit donc
   * l'afficher tel quel plutôt qu'un « erreur » générique.
   */
  it('affiche le refus opposé au porteur de la session', () => {
    const refus =
      'Vous tenez la session de caisse (id: 4) : son montant théorique ne peut vous être communiqué avant que le tiroir soit compté.';
    const position = vi.fn().mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { status: 'error', message: refus },
          }),
      ),
    );
    const { page } = creer({ position });

    page.openPosition({ id: 4, statut: 'ouverte' } as never);

    expect(page.positionError()).toBe(refus);
    expect(page.position()).toBeNull();
    expect(page.positionLoading()).toBe(false);
  });

  /**
   * Lire ce que le tiroir devrait contenir est un niveau de confiance à part :
   * `session_caisse.view` ouvre la liste des sessions, pas leur théorique.
   */
  it('cache la position à qui n’a pas la permission dédiée', () => {
    const { page } = creer({ peutLirePosition: false });

    expect(page.peutLirePosition()).toBe(false);
  });

  // ───────────────────────── versements ─────────────────────────

  /**
   * Sortir de l'argent du tiroir est un geste distinct de l'encaissement : sans
   * permission dédiée, tout caissier pourrait vider la caisse du seul fait
   * qu'il sait y encaisser.
   */
  it('cache le versement à qui n’en a pas le droit', () => {
    const { page } = creer({ peutVerser: false });

    expect(page.peutVerser()).toBe(false);
  });

  it('n’envoie que les champs renseignés', () => {
    const { page, creerVersement } = creer();
    page.selectedCaisseId.set(3);

    page.openVerser();
    page.verserForm.patchValue({ montant: 100000, destination: 'coffre', remis_a: 'Aminata D.' });
    page.verser();

    expect(creerVersement).toHaveBeenCalledWith(3, {
      montant: 100000,
      destination: 'coffre',
      remis_a: 'Aminata D.',
      // Les champs laissés vides partent à null plutôt qu'en chaîne vide, qui
      // se lirait comme une référence de bordereau existante mais illisible.
      reference: null,
      notes: null,
    });
  });

  it('refuse un versement sans montant', () => {
    const { page, creerVersement } = creer();
    page.selectedCaisseId.set(3);

    page.openVerser();
    page.verser();

    expect(creerVersement).not.toHaveBeenCalled();
  });

  it('ouvre le versement sur le coffre, destination la plus courante', () => {
    const { page } = creer();

    page.openVerser();

    expect(page.verserForm.getRawValue().destination).toBe('coffre');
    expect(page.verserForm.getRawValue().montant).toBe(0);
  });

  // ───────────────────────── fermeture forcée ─────────────────────────

  /**
   * Exiger un compte par contenant est la bonne règle, mais une règle sans
   * issue immobilise : un terminal en panne et la caisse ne se ferme plus, donc
   * le service suivant ne démarre pas.
   */
  it('laisse passer outre le compte à qui en a la permission', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer, peutForcer: true });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '183500'); // la carte reste non comptée
    page.fermerForm.patchValue({ forcer: true, motif_forcage: 'Terminal en panne.' });
    page.fermer();

    expect(fermer).toHaveBeenCalledWith(
      4,
      expect.objectContaining({ forcer: true, motif_forcage: 'Terminal en panne.' }),
    );
  });

  it('exige un motif pour forcer', () => {
    // Un forçage sans explication ne vaut pas mieux qu'un trou.
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer, peutForcer: true });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.fermerForm.patchValue({ forcer: true, motif_forcage: '   ' });
    page.fermer();

    expect(fermer).not.toHaveBeenCalled();
    expect(page.formError()).toContain('Expliquez');
  });

  it('ignore la case de forçage sans la permission', () => {
    // Savoir fermer une caisse ne doit pas suffire à contourner le contrôle.
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer, peutForcer: false });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.fermerForm.patchValue({ forcer: true, motif_forcage: 'Peu importe.' });
    page.fermer();

    expect(fermer).not.toHaveBeenCalled();
    expect(page.formError()).toContain('Comptez chaque');
  });

  it('ne marque pas forcée une fermeture où tout est compté', () => {
    const fermer = vi.fn().mockReturnValue(of({ id: 4, statut: 'fermee' }));
    const { page } = creer({ fermer, peutForcer: true });
    page.ngOnInit();

    page.openFermer({ id: 4 } as never);
    page.onConstat(5, '100');
    page.onConstat(9, '0');
    page.fermer();

    expect(fermer.mock.calls[0][1]).not.toHaveProperty('forcer');
  });
});

/**
 * Le tiroir de versement existait, ouvrable par `openVerser()` — mais AUCUN
 * élément du gabarit ne l'appelait, et la liste chargée par `loadSessions()`
 * n'était affichée nulle part. Le code passait les tests unitaires ci-dessus
 * tout en étant inatteignable à la souris.
 *
 * Ces tests rendent l'écran plutôt que la classe : c'est le seul niveau où
 * « il manque le bouton » se voit.
 */
describe('SessionsPage — le versement doit être atteignable', () => {
  const CAISSE = {
    id: 3,
    libelle: 'Caisse principale',
    point_de_vente: { id: 1, nom: 'Bar', site_id: 1 },
  };

  const VERSEMENT = {
    id: 12,
    caisse_id: 3,
    session_caisse_id: 4,
    montant: '200000.00',
    destination: 'coffre',
    destination_libelle: 'Coffre',
    beneficiaire_id: null,
    remis_a: 'Aminata D.',
    reference: 'BD-4417',
    notes: null,
    date_heure: '2026-08-29T19:30:00+00:00',
    en_service: true,
    auteur: 'Kouassi A.',
  };

  function rendre(
    options: { peutVerser?: boolean; versements?: unknown[]; sessions?: unknown[] } = {},
  ) {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SessionCaisseService,
          useValue: { list: () => of(options.sessions ?? [{ id: 4, statut: 'fermee' }]) },
        },
        { provide: PdfService, useValue: { rapportFermeture: vi.fn() } },
        { provide: ModeDePaiementService, useValue: { list: () => of([]) } },
        { provide: CaisseService, useValue: { list: () => of([CAISSE]) } },
        {
          provide: VersementService,
          useValue: { list: () => of(options.versements ?? []), create: vi.fn() },
        },
        {
          provide: AuthService,
          useValue: { hasPermission: () => options.peutVerser !== false },
        },
        {
          provide: SelectedSiteService,
          useValue: {
            selectedSite: () => ({ id: 1, nom: 'Site principal' }),
            estConsolide: () => false,
            selectedId: () => 1,
            sites: () => [],
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(SessionsPage);
    fixture.detectChanges();

    return fixture;
  }

  function boutons(fixture: ReturnType<typeof rendre>): HTMLButtonElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('button'));
  }

  it('offre un bouton « Verser » qui ouvre le tiroir', () => {
    const fixture = rendre();

    const verser = boutons(fixture).find((b) => b.textContent?.trim() === 'Verser');
    expect(verser).toBeDefined();
    expect(verser!.disabled).toBe(false);

    verser!.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.drawerMode()).toBe('verser');
    expect(fixture.nativeElement.textContent).toContain("Sortir de l'argent du tiroir");
  });

  it('ne propose pas le versement à qui n’en a pas le droit', () => {
    const fixture = rendre({ peutVerser: false });

    expect(boutons(fixture).some((b) => b.textContent?.trim() === 'Verser')).toBe(false);
  });

  /**
   * L'API rattache le versement à la dernière session connue : sans aucune
   * session, elle n'a rien à quoi le rattacher et refuse. Autant ne pas offrir
   * le geste plutôt que de le laisser échouer.
   */
  it('désactive le versement sur une caisse qui n’a jamais servi', () => {
    const fixture = rendre({ sessions: [] });

    const verser = boutons(fixture).find((b) => b.textContent?.trim() === 'Verser');
    expect(verser!.disabled).toBe(true);
  });

  /**
   * Un manquant s'explique en une ligne quand le versement au coffre est
   * affiché à côté des sessions, et se cherche une heure quand il ne l'est pas.
   */
  it('affiche les sorties de tiroir sous les sessions', () => {
    const fixture = rendre({ versements: [VERSEMENT] });

    const texte: string = fixture.nativeElement.textContent;
    expect(texte).toContain('Sorties de tiroir');
    expect(texte).toContain('Coffre');
    expect(texte).toContain('Aminata D.');
    expect(texte).toContain('BD-4417');
    expect(texte).toContain('En service');
    expect(texte).toContain('Kouassi A.');
  });

  it('nomme le bénéficiaire d’un reversement de pourboires', () => {
    // Destination « personnel » : ce n'est pas `remis_a` qui porte le nom, mais
    // le bénéficiaire du solde débité.
    const fixture = rendre({
      versements: [
        {
          ...VERSEMENT,
          destination: 'personnel',
          destination_libelle: 'Personnel',
          beneficiaire_id: 'uuid-kouassi',
          beneficiaire: 'Kouassi A.',
          remis_a: null,
        },
      ],
    });

    expect(fixture.nativeElement.textContent).toContain('Kouassi A.');
  });

  it('n’affiche aucune liste de sorties sans le droit de verser', () => {
    // La liste n'est même pas chargée : l'afficher vide laisserait croire que
    // rien n'est jamais sorti du tiroir.
    const fixture = rendre({ peutVerser: false, versements: [VERSEMENT] });

    expect(fixture.nativeElement.textContent).not.toContain('Sorties de tiroir');
  });
});
