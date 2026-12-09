import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { AlerteService } from '../../../core/alertes/alerte.service';
import { AuthService } from '../../../core/auth/auth.service';
import { CategorieMatierePremièreService } from '../../../core/api/categorie-matiere-premiere/categorie-matiere-premiere.service';
import {
  ApercuChangementUnite,
  MatierePremiere,
} from '../../../core/api/matiere-premiere/matiere-premiere.model';
import { MatierePremiereService } from '../../../core/api/matiere-premiere/matiere-premiere.service';
import { UniteDeMesureService } from '../../../core/api/unite-de-mesure/unite-de-mesure.service';
import { MatieresPremieresPage } from './matieres-premieres.page';

const UNITES = [
  { id: 1, libelle: 'Kilogramme', symbole: 'kg' },
  { id: 2, libelle: 'Pièce', symbole: 'pce' },
];

function riz(verrouillee: boolean, uniteId = 1): MatierePremiere {
  return {
    id: 7,
    categorie_id: 1,
    unite_de_mesure_id: uniteId,
    libelle: 'Riz noir',
    seuil_alerte_stock: '1.000',
    gestion_peremption: false,
    stock_courant: '0',
    pmp: '0',
    statut: 'actif',
    unite_verrouillee: verrouillee,
    unite: UNITES.find((u) => u.id === uniteId),
    created_at: '',
    updated_at: '',
  } as MatierePremiere;
}

const APERCU: ApercuChangementUnite = {
  ancienne_unite: { id: 1, symbole: 'kg' },
  nouvelle_unite: { id: 2, symbole: 'pce' },
  facteur: 2,
  seuil_alerte: { avant: 1, apres: 2 },
  stocks: [{ site: 'Marcory', stock_avant: 1, stock_apres: 2, pmp_avant: 2600, pmp_apres: 1300 }],
  fiches_techniques: 1,
  sous_recettes: 0,
  catalogue_fournisseur: 0,
  inventaires_en_cours: 0,
  quantites_perdues: [],
};

describe('Matières premières — changement d’unité', () => {
  let apercuChangementUnite: ReturnType<typeof vi.fn>;
  let changerUnite: ReturnType<typeof vi.fn>;

  function creer(permis = true) {
    apercuChangementUnite = vi.fn(() => of(APERCU));
    changerUnite = vi.fn(() => of(riz(true, 2)));
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { hasPermission: () => permis } },
        { provide: AlerteService, useValue: { confirmer: async () => true, succes: vi.fn() } },
        { provide: CategorieMatierePremièreService, useValue: { list: () => of([]) } },
        { provide: UniteDeMesureService, useValue: { list: () => of(UNITES) } },
        {
          provide: MatierePremiereService,
          useValue: { list: () => of([riz(true)]), apercuChangementUnite, changerUnite },
        },
      ],
    });
    const fixture = TestBed.createComponent(MatieresPremieresPage);
    fixture.detectChanges();
    return { page: fixture.componentInstance, fixture };
  }

  it('verrouille l’unité d’une matière déjà utilisée et laisse libre celle d’une matière neuve', () => {
    const { page } = creer();

    page.openEdit(riz(true));
    expect(page.form.controls.unite_de_mesure_id.disabled).toBe(true);

    page.openEdit(riz(false));
    expect(page.form.controls.unite_de_mesure_id.disabled).toBe(false);
  });

  it('n’offre le changement d’unité qu’avec la permission dédiée', () => {
    const { page, fixture } = creer(false);
    page.openEdit(riz(true));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain("Changer l'unité…");
  });

  it('montre l’effet du facteur, puis convertit après confirmation', async () => {
    const { page } = creer();
    page.openEdit(riz(true));
    page.ouvrirChangementUnite();

    expect(page.autresUnites().map((u) => u.symbole)).toEqual(['pce']);

    page.uniteForm.setValue({ unite_de_mesure_id: 2, facteur: 2 });
    page.voirApercu();
    expect(apercuChangementUnite).toHaveBeenCalledWith(7, { unite_de_mesure_id: 2, facteur: 2 });
    expect(page.apercu()).toEqual(APERCU);

    // Toute modification invalide l'aperçu affiché.
    page.uniteForm.controls.facteur.setValue(3);
    expect(page.apercu()).toBeNull();

    page.voirApercu();
    await page.changerUnite();

    expect(changerUnite).toHaveBeenCalledWith(7, { unite_de_mesure_id: 2, facteur: 2 });
    expect(page.mode()).toBe('formulaire');
    expect(page.editingItem()?.unite_de_mesure_id).toBe(2);
  });
});
