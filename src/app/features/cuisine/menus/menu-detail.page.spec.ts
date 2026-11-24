import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { AuthService } from '../../../core/auth/auth.service';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { ComposerMenuPayload, Produit } from '../../../core/api/produit/produit.model';
import { MenuDetailPage, erreurComposition, versEdition, versPayload } from './menu-detail.page';

function menu(composition: Produit['composition'] = []): Produit {
  return {
    id: 9,
    categorie_id: 1,
    libelle: 'Menu Midi',
    description: null,
    est_menu: true,
    photo: null,
    photo_url: null,
    allergenes: null,
    statut: 'actif',
    composition,
    cout_menu: { min: 0, max: 0, complet: true },
  };
}

const CATALOGUE = [
  { id: 1, libelle: 'Salade avocat', est_menu: false, statut: 'actif', categorie: { libelle: 'Entrées' } },
  { id: 2, libelle: 'Poulet DG', est_menu: false, statut: 'actif', categorie: { libelle: 'Plats' } },
  { id: 3, libelle: 'Menu Soir', est_menu: true, statut: 'actif', categorie: { libelle: 'Menus' } },
] as unknown as Produit[];

describe('Composition d’un menu', () => {
  it('convertit la composition de l’API en édition et retour, l’ordre suivant la position', () => {
    const edition = versEdition([
      {
        id: 5,
        libelle: 'Plat',
        ordre: 1,
        nombre_choix: 1,
        imposee: false,
        produits: [
          { produit_id: 2, libelle: 'Poulet DG', categorie: 'Plats', statut: 'actif', supplement: '1500.00', cout_matiere: '900.00', a_fiche_active: true },
        ],
      },
    ]);
    edition[0].libelle = '  Plat  ';

    expect(versPayload(edition)).toEqual({
      sections: [{ id: 5, libelle: 'Plat', nombre_choix: 1, produits: [{ produit_id: 2, supplement: 1500 }] }],
    });
  });

  it('bloque une section sans nom, sans plat, ou au nombre de choix invalide', () => {
    const base = { cle: 1, id: null, libelle: 'Entrée', nombre_choix: 1, plats: [{ produit_id: 1, libelle: 'x', categorie: null, supplement: 0, a_fiche_active: null }] };

    expect(erreurComposition([base])).toBeNull();
    expect(erreurComposition([{ ...base, libelle: ' ' }])).toContain('n°1');
    expect(erreurComposition([{ ...base, plats: [] }])).toContain('aucun plat');
    expect(erreurComposition([{ ...base, nombre_choix: 0 }])).toContain('entre 1 et 10');
  });

  describe('page', () => {
    let composer: ReturnType<typeof vi.fn>;

    function creer() {
      composer = vi.fn((_id: number, _payload: ComposerMenuPayload) => of(menu([])));
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', '9']]) } } },
          { provide: AuthService, useValue: { hasPermission: () => true } },
          {
            provide: ProduitService,
            useValue: { get: () => of(menu()), list: () => of(CATALOGUE), composer },
          },
        ],
      });
      const fixture = TestBed.createComponent(MenuDetailPage);
      fixture.detectChanges();
      return fixture.componentInstance;
    }

    afterEach(() => TestBed.resetTestingModule());

    it('ne propose ni les menus ni les plats déjà dans la section', () => {
      const page = creer();
      page.ajouterSection();
      const section = page.sections()[0];
      page.ajouterPlat(section.cle, 1);

      expect(page.optionsPour(page.sections()[0]).map((o) => o.libelle)).toEqual(['Poulet DG']);
    });

    it('nomme les sections par défaut, les réordonne et envoie la composition', () => {
      const page = creer();
      page.ajouterSection();
      page.ajouterSection();
      const [entree, plat] = page.sections();
      page.ajouterPlat(entree.cle, 1);
      page.ajouterPlat(plat.cle, 2);
      page.changerSupplement(plat.cle, 2, '2000');
      page.deplacerSection(plat.cle, -1);

      expect(page.modifie()).toBe(true);
      page.enregistrer();

      expect(composer).toHaveBeenCalledWith(9, {
        sections: [
          { id: null, libelle: 'Plat', nombre_choix: 1, produits: [{ produit_id: 2, supplement: 2000 }] },
          { id: null, libelle: 'Entrée', nombre_choix: 1, produits: [{ produit_id: 1, supplement: 0 }] },
        ],
      });
      expect(page.modifie()).toBe(false);
    });

    it('n’envoie rien tant qu’une section est vide', () => {
      const page = creer();
      page.ajouterSection();
      page.enregistrer();

      expect(composer).not.toHaveBeenCalled();
      expect(page.erreur()).toContain('aucun plat');
    });
  });
});
