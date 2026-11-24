import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { MenuPublic } from '../../../core/api/public-menu/public-menu.model';
import { PublicMenuService } from '../../../core/api/public-menu/public-menu.service';
import { MenuPublicPage } from './menu-public.page';

const MENU: MenuPublic = {
  menu_indisponible: false,
  etablissement: { nom: 'Le Comptoir', slogan: null, logo_url: null, devise: 'XOF' },
  point_de_vente: { nom: 'Salle', type: 'restaurant' },
  categories: [
    {
      libelle: 'Menu du jour',
      produits: [
        {
          libelle: 'Menu Midi',
          description: null,
          allergenes: null,
          photo_url: null,
          prix: 8000,
          est_menu: true,
          composition: [
            { libelle: 'Entrée', nombre_choix: 1, choix: [{ libelle: 'Salade avocat', supplement: 0 }, { libelle: 'Soupe du jour', supplement: 0 }] },
            { libelle: 'Accompagnements', nombre_choix: 2, choix: [{ libelle: 'Alloco', supplement: 0 }, { libelle: 'Côte de bœuf', supplement: 2000 }] },
          ],
        },
        { libelle: 'Attiéké poisson', description: null, allergenes: null, photo_url: null, prix: 4500, est_menu: false, composition: [] },
      ],
    },
  ],
};

describe('Menu public — menus', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('affiche la composition d’un menu, ses alternatives et ses suppléments', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: PublicMenuService, useValue: { get: () => of(MENU) } }],
    });
    const fixture = TestBed.createComponent(MenuPublicPage);
    fixture.componentRef.setInput('token', 'jeton');
    fixture.detectChanges();

    const compos: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('.menu-compo')];
    expect(compos).toHaveLength(1);

    const texte = compos[0].textContent!.replace(/\s+/g, ' ');
    expect(texte).toContain('Entrée');
    expect(texte).toContain('Salade avocat ou Soupe du jour');
    expect(texte).toContain('(2 au choix)');
    expect(texte).toMatch(/Côte de bœuf \+2\s?000/);
  });
});
