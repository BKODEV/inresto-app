import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { VentesPage } from './ventes.page';
import { CommandeClient } from '../../../core/api/commande-client/commande-client.model';
import {
  CommandeClientService,
  CommandeFiltres,
} from '../../../core/api/commande-client/commande-client.service';
import { SessionCaisse } from '../../../core/api/session-caisse/session-caisse.model';
import { SessionCaisseService } from '../../../core/api/session-caisse/session-caisse.service';
import { CaisseService } from '../../../core/api/caisse/caisse.service';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { PdfService } from '../../../core/api/pdf/pdf.service';
import { SelectedSiteService } from '../../../core/site/selected-site.service';

/**
 * Écran d'argent : un total affiché y engage. Ces tests portent surtout sur ce
 * que les chiffres prétendent être — le total d'une page n'est pas celui d'une
 * session, et le dire est la moitié du travail.
 */
describe('VentesPage — ventes d’une session de caisse', () => {
  function vente(surcharge: Partial<CommandeClient> = {}): CommandeClient {
    return {
      id: 142,
      session_caisse_id: 9,
      table_numero: 'T07',
      statut: 'encaissee',
      date_heure: '2026-08-20T19:00:00Z',
      montant_total: '5000.00',
      montant_du: '5000.00',
      montant_paye: '5000.00',
      reste_a_payer: '0.00',
      serveur: 'Kouassi A.',
      paiements: [
        {
          id: 1,
          montant: '5000.00',
          mode_de_paiement: { id: 5, libelle: 'Espèces' },
        },
      ],
      ...surcharge,
    } as CommandeClient;
  }

  function session(surcharge: Partial<SessionCaisse> = {}): SessionCaisse {
    return {
      id: 9,
      statut: 'fermee',
      ouvert_le: '2026-08-19T10:00:00Z',
      ...surcharge,
    } as SessionCaisse;
  }

  function creer(
    options: { ventes?: CommandeClient[]; total?: number; sessions?: SessionCaisse[] } = {},
  ) {
    const ventes = options.ventes ?? [vente()];
    const listPagine = vi.fn().mockReturnValue(
      of({
        commandes: ventes,
        pagination: {
          total: options.total ?? ventes.length,
          par_page: 50,
          page_courante: 1,
          derniere_page: Math.max(1, Math.ceil((options.total ?? ventes.length) / 50)),
        },
      }),
    );
    const sessions = options.sessions ?? [session()];

    TestBed.configureTestingModule({
      providers: [
        { provide: CommandeClientService, useValue: { listPagine } },
        { provide: SessionCaisseService, useValue: { list: () => of(sessions) } },
        { provide: CaisseService, useValue: { list: () => of([]) } },
        { provide: ModeDePaiementService, useValue: { list: () => of([]) } },
        { provide: PdfService, useValue: { recuClient: () => of(new Blob()) } },
        {
          provide: SelectedSiteService,
          useValue: { selectedSite: () => null, estConsolide: () => false, selectedId: () => 1 },
        },
      ],
    });

    const page = TestBed.runInInjectionContext(() => new VentesPage());

    return { page, listPagine };
  }

  it('demande toutes les notes vendues ou réglées pendant la session, paiements compris', () => {
    const { page, listPagine } = creer();

    page.onCaisseChange('3');

    const filtres = listPagine.mock.calls[0][0] as CommandeFiltres;
    expect(filtres.statut).toBeUndefined();
    expect(filtres.ventes_session_id).toBe(9);
    expect(filtres.avec_paiements).toBe(true);
  });

  it('liste les impayés de toutes les sessions et totalise le reste dû', () => {
    const { page, listPagine } = creer({
      ventes: [vente({ statut: 'servie', reste_a_payer: '3000.00' })],
    });
    page.onCaisseChange('3');

    page.onAffichageChange('impayes');

    const filtres = listPagine.mock.lastCall?.[0] as CommandeFiltres;
    expect(filtres.statut).toEqual(['servie']);
    expect(filtres.ventes_session_id).toBeUndefined();
    expect(page.totalPage()).toBe(3000);
  });

  const paiement = (commande: number, session: number | null, montant: string) => ({
    id: commande * 10 + (session ?? 0),
    commande_client_id: commande,
    session_caisse_id: session,
    montant,
    mode_de_paiement: { id: 5, libelle: 'Espèces' },
  });

  it('compte une note reportée : acompte encaissé, reste dû, total vendu', () => {
    const { page } = creer({
      ventes: [
        vente({ id: 1, paiements: [paiement(1, null, '5000.00')] } as Partial<CommandeClient>),
        vente({
          id: 2,
          statut: 'servie',
          situation_session: 'reportee',
          montant_du: '10000.00',
          reste_a_payer: '5000.00',
          paiements: [paiement(2, 9, '5000.00')],
        } as Partial<CommandeClient>),
      ],
    });
    page.onCaisseChange('3');

    expect([page.totalPage(), page.resteDu(), page.regleAilleurs(), page.totalVendu()]).toEqual([
      10000, 5000, 0, 15000,
    ]);
  });

  it('sépare ce qui a été réglé dans une autre session, et ne revend pas une note reprise', () => {
    const { page } = creer({
      ventes: [
        // Reportée puis soldée dans la session 12.
        vente({
          id: 1,
          session_caisse_id: 12,
          situation_session: 'reportee',
          montant_du: '10000.00',
          montant_paye: '10000.00',
          paiements: [paiement(1, 9, '4000.00'), paiement(1, null, '6000.00')],
        } as Partial<CommandeClient>),
        // Reprise de la session 7, soldée ici.
        vente({
          id: 2,
          situation_session: 'reprise',
          montant_du: '8000.00',
          montant_paye: '8000.00',
          paiements: [paiement(2, 7, '5000.00'), paiement(2, null, '3000.00')],
        } as Partial<CommandeClient>),
      ],
    });
    page.onCaisseChange('3');

    expect([page.totalPage(), page.resteDu(), page.regleAilleurs(), page.totalVendu()]).toEqual([
      7000, 0, 6000, 10000,
    ]);
  });

  /**
   * Le point des repas compris dans l'hébergement : la réception relit les
   * notes réglées par ce mode, appartement par appartement.
   */
  it('filtre par mode de paiement et repart de la première page', () => {
    const { page, listPagine } = creer();

    page.onCaisseChange('3');
    page.onModeChange('2');

    const filtres = listPagine.mock.calls.at(-1)![0] as CommandeFiltres;
    expect(filtres.mode_de_paiement_id).toBe(2);
    expect(filtres.page).toBe(1);

    page.onModeChange('');
    expect(
      (listPagine.mock.calls.at(-1)![0] as CommandeFiltres).mode_de_paiement_id,
    ).toBeUndefined();
  });

  it('ouvre sur la session en cours plutôt que sur la plus récemment ouverte', () => {
    // Une session ouverte hier et jamais fermée reste celle qu'on consulte.
    const { page } = creer({
      sessions: [
        session({ id: 9, statut: 'fermee', ouvert_le: '2026-08-20T10:00:00Z' }),
        session({ id: 4, statut: 'ouverte', ouvert_le: '2026-08-19T10:00:00Z' }),
      ],
    });

    page.onCaisseChange('3');

    expect(page.selectedSessionId()).toBe(4);
  });

  it('ventile par mode de paiement', () => {
    const { page } = creer({
      ventes: [
        vente({ id: 1, montant_du: '5000.00' }),
        vente({
          id: 2,
          montant_du: '3000.00',
          paiements: [{ id: 2, montant: '3000.00', mode_de_paiement: { id: 6, libelle: 'Carte' } }],
        } as Partial<CommandeClient>),
      ],
    });

    page.onCaisseChange('3');

    expect(page.ventilation()).toEqual([
      { libelle: 'Espèces', montant: 5000, pourboire: 0, notes: 1 },
      { libelle: 'Carte', montant: 3000, pourboire: 0, notes: 1 },
    ]);
  });

  it('agrège plusieurs paiements d’une même note sous leur mode', () => {
    // Espèces puis carte sur la même addition : deux lignes, pas une moyenne.
    const { page } = creer({
      ventes: [
        vente({
          montant_du: '8000.00',
          paiements: [
            { id: 1, montant: '5000.00', mode_de_paiement: { id: 5, libelle: 'Espèces' } },
            { id: 2, montant: '3000.00', mode_de_paiement: { id: 6, libelle: 'Carte' } },
          ],
        } as Partial<CommandeClient>),
      ],
    });

    page.onCaisseChange('3');

    expect(page.ventilation()).toEqual([
      { libelle: 'Espèces', montant: 5000, pourboire: 0, notes: 1 },
      { libelle: 'Carte', montant: 3000, pourboire: 0, notes: 1 },
    ]);
  });

  /**
   * Le pourboire est dans le tiroir mais dû au serveur : le confondre avec la
   * recette gonflerait le chiffre annoncé au comptoir.
   */
  it('tient les pourboires à l’écart de la recette', () => {
    const { page } = creer({
      ventes: [
        vente({
          montant_du: '5000.00',
          paiements: [
            {
              id: 1,
              montant: '5000.00',
              pourboire: '800.00',
              mode_de_paiement: { id: 5, libelle: 'Espèces' },
            },
          ],
        } as Partial<CommandeClient>),
      ],
    });

    page.onCaisseChange('3');

    expect(page.ventilation()).toEqual([
      { libelle: 'Espèces', montant: 5000, pourboire: 800, notes: 1 },
    ]);
    expect(page.totalPourboires()).toBe(800);
    // Le total encaissé reste la vente seule.
    expect(page.totalPage()).toBe(5000);
  });

  /**
   * Le total additionne les notes chargées, donc une page. Annoncer « total
   * encaissé » sur 50 notes d'une session qui en compte 120 serait un faux
   * chiffre — l'écran doit savoir qu'il ne montre qu'une part.
   */
  it('sait quand son total ne couvre pas toute la session', () => {
    const { page } = creer({ ventes: [vente()], total: 120 });

    page.onCaisseChange('3');

    expect(page.totalPage()).toBe(5000);
    expect(page.totalSession()).toBe(120);
    expect(page.pageUnique()).toBe(false);
  });

  it('assume son total quand la session tient sur une page', () => {
    const { page } = creer({ ventes: [vente()], total: 1 });

    page.onCaisseChange('3');

    expect(page.pageUnique()).toBe(true);
  });
});

/**
 * Le serveur ouvre la note, le caissier la solde — ce n'est pas toujours la
 * même personne. `encaisse_par` / `encaisse_le` étaient servis par l'API et
 * affichés nulle part : la piste d'audit de la clôture s'arrêtait en base.
 */
describe('VentesPage — la signature de la clôture', () => {
  function rendre(surcharge: Partial<CommandeClient> = {}) {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CommandeClientService,
          useValue: {
            listPagine: () =>
              of({
                commandes: [
                  {
                    id: 142,
                    table_numero: 'T07',
                    statut: 'encaissee',
                    date_heure: '2026-08-20T19:00:00Z',
                    montant_total: '5000.00',
                    montant_du: '5000.00',
                    montant_paye: '5000.00',
                    reste_a_payer: '0.00',
                    serveur: 'Kouassi A.',
                    encaisse_par: 'uuid-aminata',
                    encaisse_par_nom: 'Aminata D.',
                    encaisse_le: '2026-08-20T21:45:00Z',
                    paiements: [],
                    ...surcharge,
                  } as CommandeClient,
                ],
                pagination: { total: 1, par_page: 50, page_courante: 1, derniere_page: 1 },
              }),
          },
        },
        {
          provide: SessionCaisseService,
          useValue: {
            list: () => of([{ id: 9, statut: 'fermee', ouvert_le: '2026-08-19T10:00:00Z' }]),
          },
        },
        {
          provide: CaisseService,
          useValue: {
            list: () =>
              of([
                {
                  id: 3,
                  libelle: 'Caisse principale',
                  point_de_vente: { id: 1, nom: 'Bar', site_id: 1 },
                },
              ]),
          },
        },
        { provide: PdfService, useValue: { recuClient: () => of(new Blob()) } },
        provideRouter([]),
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

    const fixture = TestBed.createComponent(VentesPage);
    fixture.detectChanges();

    return fixture;
  }

  it('nomme le caissier qui a clôturé la note', () => {
    const fixture = rendre();

    const texte: string = fixture.nativeElement.textContent;
    expect(texte).toContain('Encaissé par');
    expect(texte).toContain('Aminata D.');
  });

  it('affiche l’heure de la clôture, distincte de celle de la note', () => {
    // La note ouverte à 19h a été soldée à 21h45 : les confondre effacerait la
    // durée du service, qui est justement ce qu'un contrôle regarde.
    const fixture = rendre();

    expect(fixture.componentInstance.ventes()[0].encaisse_le).toBe('2026-08-20T21:45:00Z');
    expect(fixture.nativeElement.querySelector('.detail-heure')).not.toBeNull();
  });

  it('ne prétend rien sur une note dont le caissier n’est pas chargé', () => {
    const fixture = rendre({ encaisse_par_nom: null, encaisse_le: null });

    expect(fixture.nativeElement.querySelector('.detail-heure')).toBeNull();
  });
});
