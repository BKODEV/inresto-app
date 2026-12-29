import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { AlerteService } from '../../../core/alertes/alerte.service';
import { CarteProduitService } from '../../../core/api/carte/carte-produit.service';
import { CarteService } from '../../../core/api/carte/carte.service';
import { CommandeClientService } from '../../../core/api/commande-client/commande-client.service';
import {
  CommandeClient,
  LigneCommandeClient,
} from '../../../core/api/commande-client/commande-client.model';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { PdfService } from '../../../core/api/pdf/pdf.service';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { AuthService } from '../../../core/auth/auth.service';
import { CarteProduit } from '../../../core/api/carte/carte-produit.model';
import { CommandeVenteDetailPage } from './commande-detail.page';

function plat(produit_id: number, libelle: string, supplement = '0.00') {
  return {
    produit_id,
    libelle,
    categorie: null,
    statut: 'actif' as const,
    supplement,
    cout_matiere: null,
    a_fiche_active: true,
  };
}

const MENU_MIDI = {
  id: 50,
  libelle: 'Menu Midi',
  est_menu: true,
  composition: [
    {
      id: 1,
      libelle: 'Entrée',
      ordre: 1,
      nombre_choix: 1,
      imposee: false,
      produits: [plat(10, 'Salade'), plat(11, 'Soupe')],
    },
    {
      id: 2,
      libelle: 'Plat',
      ordre: 2,
      nombre_choix: 1,
      imposee: false,
      produits: [plat(20, 'Poulet'), plat(21, 'Bœuf', '2000.00')],
    },
    {
      id: 3,
      libelle: 'Dessert',
      ordre: 3,
      nombre_choix: 1,
      imposee: true,
      produits: [plat(30, 'Fruits')],
    },
  ],
};

const CARTE_MENU = {
  id: 7,
  produit_id: 50,
  prix_vente: '8000.00',
  statut: 'actif',
  produit: { id: 50, libelle: 'Menu Midi', est_menu: true },
} as unknown as CarteProduit;

function ligne(attrs: Partial<LigneCommandeClient>): LigneCommandeClient {
  return {
    id: 0,
    commande_client_id: 1,
    produit_id: 0,
    fiche_technique_id: null,
    quantite: 1,
    prix_unitaire: '0.00',
    commentaire: null,
    statut: 'actif',
    envoyee_le: null,
    prete_le: null,
    servie_le: null,
    retirable_sans_motif: false,
    est_menu: false,
    ligne_menu_id: null,
    menu_section_libelle: null,
    ...attrs,
  };
}

describe('Caisse — vente d’un menu', () => {
  let envoyerEnCuisine: ReturnType<typeof vi.fn>;
  let commande: CommandeClient;

  function creer() {
    envoyerEnCuisine = vi.fn(() => of(commande));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '1']]) } } },
        {
          provide: CommandeClientService,
          useValue: {
            corrections: () => of({ corrections: [] }),
            get: () => of(commande),
            envoyerEnCuisine,
          },
        },
        { provide: CarteService, useValue: { list: () => of([]) } },
        { provide: CarteProduitService, useValue: { list: () => of([]) } },
        { provide: ProduitService, useValue: { get: () => of(MENU_MIDI) } },
        { provide: ModeDePaiementService, useValue: { list: () => of([]) } },
        { provide: PdfService, useValue: {} },
        { provide: AuthService, useValue: { hasPermission: () => true } },
        { provide: AlerteService, useValue: {} },
      ],
    });
    return TestBed.createComponent(CommandeVenteDetailPage).componentInstance;
  }

  beforeEach(() => {
    localStorage.removeItem('inresto.panier.1');
    commande = { id: 1, statut: 'ouverte', lignes: [] } as unknown as CommandeClient;
  });

  afterEach(() => {
    localStorage.removeItem('inresto.panier.1');
    TestBed.resetTestingModule();
  });

  it('demande les choix, puis met le menu au panier avec ses suppléments', () => {
    const page = creer();
    page.ajouterProduit(CARTE_MENU);

    const menu = page.menuEnChoix()!;
    expect(menu.sections).toHaveLength(3);
    expect(page.menuComplet()).toBe(false);

    page.choisirPlat(menu.sections[0], 10);
    page.choisirPlat(menu.sections[1], 21);
    expect(page.menuComplet()).toBe(true);
    page.validerChoixMenu();

    expect(page.menuEnChoix()).toBeNull();
    expect(page.panier()).toEqual([
      expect.objectContaining({
        produitId: 50,
        prix: 10000,
        quantite: 1,
        detail: 'Salade · Bœuf · Fruits',
      }),
    ]);
  });

  it('envoie le menu avec ses choix', () => {
    const page = creer();
    page.ajouterProduit(CARTE_MENU);
    const menu = page.menuEnChoix()!;
    page.choisirPlat(menu.sections[0], 11);
    page.choisirPlat(menu.sections[1], 20);
    page.validerChoixMenu();

    page.envoyerEnCuisine();

    expect(envoyerEnCuisine).toHaveBeenCalledWith(1, [
      {
        produit_id: 50,
        quantite: 1,
        commentaire: null,
        choix: [
          { section_id: 1, produit_id: 11 },
          { section_id: 2, produit_id: 20 },
          { section_id: 3, produit_id: 30 },
        ],
      },
    ]);
  });

  it('range le menu dans le tour de ses plats, plats sous le menu', () => {
    const envoi = '2026-11-24T12:00:00+00:00';
    commande = {
      id: 1,
      statut: 'envoyee_en_cuisine',
      lignes: [
        ligne({ id: 1, produit_id: 50, est_menu: true, prix_unitaire: '8000.00' }),
        ligne({ id: 2, produit_id: 10, ligne_menu_id: 1, envoyee_le: envoi, servie_le: envoi }),
        ligne({ id: 3, produit_id: 20, ligne_menu_id: 1, envoyee_le: envoi }),
      ],
    } as unknown as CommandeClient;
    const page = creer();
    page.ngOnInit();

    const tours = page.toursTicket();
    expect(tours).toHaveLength(1);
    expect(tours[0].envoyeeLe).toBe(envoi);
    expect(tours[0].etat).toBe('en cuisine');
    expect(tours[0].lignes.map((l) => l.id)).toEqual([1]);
    expect(
      page
        .platsDuMenu()
        .get(1)
        ?.map((l) => l.id),
    ).toEqual([2, 3]);
  });
});
