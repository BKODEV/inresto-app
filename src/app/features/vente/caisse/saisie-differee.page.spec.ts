import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { SaisieDiffereePage } from './saisie-differee.page';
import { SessionCaisseService } from '../../../core/api/session-caisse/session-caisse.service';
import { TableService } from '../../../core/api/table/table.service';
import { CarteService } from '../../../core/api/carte/carte.service';
import { CarteProduitService } from '../../../core/api/carte/carte-produit.service';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { CommandeClientService } from '../../../core/api/commande-client/commande-client.service';

const SESSION = {
  id: 7,
  statut: 'ouverte',
  saisie_differee: true,
  ouvert_le: '2026-12-15T12:00:00Z',
  caisse: { libelle: 'Caisse 1', point_de_vente_id: 1 },
};

const PRODUITS = [
  { id: 1, produit_id: 11, prix_vente: '2500.00', statut: 'actif', produit: { libelle: 'Poulet' } },
  { id: 2, produit_id: 12, prix_vente: '1000.00', statut: 'actif', produit: { libelle: 'Coca' } },
  {
    id: 3,
    produit_id: 13,
    prix_vente: '6000.00',
    statut: 'actif',
    produit: { libelle: 'Menu midi', est_menu: true },
  },
];

const MODES = [
  { id: 5, libelle: 'Espèces', compte_en_caisse: true, statut: 'actif', ordre: 1 },
  {
    id: 9,
    libelle: 'Hébergement (prépayé)',
    compte_en_caisse: false,
    exige_appartement: true,
    statut: 'actif',
    ordre: 2,
  },
];

/**
 * Rattraper une journée, c'est recopier un cahier : chaque note doit partir
 * complète et juste, ou ne pas partir du tout.
 */
describe('SaisieDiffereePage — saisie rapide', () => {
  function creer(notesExistantes: unknown[] = [], session: object = SESSION) {
    const saisirNoteDifferee = vi
      .fn()
      .mockReturnValue(
        of({ id: 42, table_numero: 'T01', montant_total: '2500.00', statut: 'encaissee' }),
      );
    const venteRapide = vi
      .fn()
      .mockReturnValue(
        of({ id: 43, table_numero: 'T01', montant_total: '2500.00', statut: 'envoyee_en_cuisine' }),
      );
    const listerNotes = vi.fn().mockReturnValue(of(notesExistantes));
    const succes = vi.fn();

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SessionCaisseService,
          useValue: { get: () => of(session), saisirNoteDifferee, venteRapide },
        },
        { provide: TableService, useValue: { list: () => of([{ id: 10, numero: 'T01' }]) } },
        {
          provide: CarteService,
          useValue: { list: () => of([{ id: 3, point_de_vente_id: 1, statut: 'active' }]) },
        },
        { provide: CarteProduitService, useValue: { list: () => of(PRODUITS) } },
        { provide: ModeDePaiementService, useValue: { list: () => of(MODES) } },
        { provide: AlerteService, useValue: { succes, erreur: vi.fn() } },
        { provide: CommandeClientService, useValue: { list: listerNotes } },
      ],
    });

    const fixture = TestBed.createComponent(SaisieDiffereePage);
    fixture.componentRef.setInput('id', '7');
    fixture.detectChanges();

    return {
      page: fixture.componentInstance,
      fixture,
      saisirNoteDifferee,
      venteRapide,
      succes,
      listerNotes,
    };
  }

  it('sur une session de service, fait une vente rapide réglée d’avance', () => {
    const { page, fixture, saisirNoteDifferee, venteRapide } = creer([], {
      ...SESSION,
      saisie_differee: false,
    });
    expect(page.enService()).toBe(true);
    expect(page.sessionUtilisable()).toBe(true);

    page.choisirTable(10);
    page.ajouterProduit(1);
    fixture.detectChanges();
    page.enregistrer();

    expect(venteRapide).toHaveBeenCalledWith(7, {
      table_id: 10,
      lignes: [{ produit_id: 11, quantite: 1 }],
      paiements: [{ mode_de_paiement_id: 5, montant: 2500, appartement: null }],
    });
    expect(saisirNoteDifferee).not.toHaveBeenCalled();
    expect(page.notesATerminer().map((n) => n.id)).toEqual([43]);
  });

  it('refuse de saisir dans une session fermée', () => {
    const { page } = creer([], { ...SESSION, statut: 'fermee' });

    expect(page.sessionUtilisable()).toBe(false);
  });

  it('laisse les menus hors de la saisie rapide', () => {
    const { page } = creer();

    expect(page.optionsProduits().map((o) => o.libelle)).toEqual(['Poulet', 'Coca']);
  });

  it('cumule un produit ajouté deux fois et fait suivre le règlement unique au total', () => {
    const { page, fixture } = creer();

    page.ajouterProduit(1);
    page.ajouterProduit(1);
    page.ajouterProduit(2);
    fixture.detectChanges();

    expect(page.lignes().map((l) => l.quantite)).toEqual([2, 1]);
    expect(page.total()).toBe(6000);
    expect(page.paiements()[0].montant).toBe(6000);
  });

  it('dit ce qui manque avant d’enregistrer', () => {
    const { page, fixture } = creer();

    expect(page.probleme()).toBe('Choisissez la table.');
    page.choisirTable(10);
    expect(page.probleme()).toBe('Ajoutez au moins un plat.');

    page.ajouterProduit(1);
    fixture.detectChanges();
    page.modifierPaiement(0, 'modeId', '9');

    expect(page.probleme()).toContain('appartement');
  });

  it('refuse un règlement partagé qui ne tombe pas juste', () => {
    const { page, fixture } = creer();
    page.choisirTable(10);
    page.ajouterProduit(1);
    fixture.detectChanges();

    page.ajouterPaiement();
    page.modifierPaiement(1, 'montant', '500');

    expect(page.probleme()).toContain('dépassent');
  });

  it('envoie la note complète puis se prépare pour la suivante', () => {
    const { page, fixture, saisirNoteDifferee, succes } = creer();
    page.choisirTable(10);
    page.ajouterProduit(1);
    fixture.detectChanges();
    page.ajouterPaiement();
    page.modifierPaiement(0, 'montant', '1000');
    page.modifierPaiement(1, 'modeId', '9');
    page.modifierPaiement(1, 'montant', '1500');
    page.appartement.set(' B12 ');

    page.enregistrer();

    expect(saisirNoteDifferee).toHaveBeenCalledWith(7, {
      table_id: 10,
      lignes: [{ produit_id: 11, quantite: 1 }],
      paiements: [
        { mode_de_paiement_id: 5, montant: 1000, appartement: 'B12' },
        { mode_de_paiement_id: 9, montant: 1500, appartement: 'B12' },
      ],
    });
    expect(succes).toHaveBeenCalled();
    expect(page.notes().map((n) => n.id)).toEqual([42]);
    expect(page.totalEncaisse()).toBe(2500);
    expect(page.lignes()).toEqual([]);
    expect(page.tableId()).toBeNull();
    expect(page.appartement()).toBe('');
  });

  it('reprend les notes déjà saisies dans la session, et signale celles à terminer', () => {
    const { page, listerNotes } = creer([
      { id: 40, table_numero: 'T02', montant_total: '3000.00', statut: 'encaissee' },
      { id: 41, table_numero: 'T03', montant_total: '1500.00', statut: 'ouverte' },
    ]);

    expect(listerNotes).toHaveBeenCalledWith({ session_caisse_id: 7 });
    expect(page.notes().map((n) => n.id)).toEqual([41, 40]);
    expect(page.totalEncaisse()).toBe(3000);
    expect(page.notesATerminer().map((n) => n.id)).toEqual([41]);
    expect(page.libelleTable(page.notes()[0])).toBe('Table T03');
  });
});
