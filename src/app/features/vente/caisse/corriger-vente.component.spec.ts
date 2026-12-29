import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { AlerteService } from '../../../core/alertes/alerte.service';
import { CommandeClient } from '../../../core/api/commande-client/commande-client.model';
import { CommandeClientService } from '../../../core/api/commande-client/commande-client.service';
import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { CorrigerVenteComponent } from './corriger-vente.component';

const VENTE = {
  id: 9,
  montant_du: '8000.00',
  appartement_nom: '2B',
  lignes: [
    {
      id: 1,
      produit_id: 5,
      quantite: 2,
      prix_unitaire: '4000.00',
      statut: 'actif',
      ligne_menu_id: null,
      produit: { libelle: 'Jus de passion' },
    },
    { id: 2, produit_id: 6, quantite: 1, prix_unitaire: '0.00', statut: 'actif', ligne_menu_id: 1 },
    {
      id: 3,
      produit_id: 7,
      quantite: 1,
      prix_unitaire: '500.00',
      statut: 'inactif',
      ligne_menu_id: null,
    },
  ],
  paiements: [{ id: 4, mode_de_paiement_id: 1, montant: '8000.00' }],
} as unknown as CommandeClient;

describe('CorrigerVenteComponent', () => {
  function creer() {
    const corriger = vi.fn().mockReturnValue(of({ commande: VENTE, avertissements: ['Vérifiez'] }));
    const alertes = { succes: vi.fn(), avertissement: vi.fn() };
    TestBed.configureTestingModule({
      imports: [CorrigerVenteComponent],
      providers: [
        {
          provide: CommandeClientService,
          useValue: { corrections: () => of({ commande: VENTE, corrections: [] }), corriger },
        },
        { provide: ModeDePaiementService, useValue: { list: () => of([]) } },
        { provide: ProduitService, useValue: { list: () => of([]) } },
        { provide: AlerteService, useValue: alertes },
      ],
    });
    const fixture = TestBed.createComponent(CorrigerVenteComponent);
    fixture.componentRef.setInput('commandeId', 9);
    fixture.detectChanges();

    return { page: fixture.componentInstance, fixture, corriger, alertes };
  }

  it('part des articles actifs et des paiements de la vente', () => {
    const { page } = creer();

    expect(page.lignes().map((l) => l.id)).toEqual([1]);
    expect(page.total()).toBe(8000);
    expect(page.reste()).toBe(0);
  });

  it('exige un motif et refuse un trop-payé', () => {
    const { page, corriger } = creer();

    page.enregistrer();
    expect(page.erreur()).toContain('motif');
    page.motif.set('Un seul jus');
    page.modifierLigne(0, 'quantite', '1');
    page.enregistrer();
    expect(page.erreur()).toContain('dépassent');
    expect(corriger).not.toHaveBeenCalled();
  });

  it("envoie l'état voulu et relaie les avertissements", () => {
    const { page, corriger, alertes } = creer();
    page.modifierLigne(0, 'quantite', '1');
    page.modifierPaiement(0, 'montant', '4000');
    page.motif.set(' Un seul jus ');

    page.enregistrer();

    expect(corriger).toHaveBeenCalledWith(9, {
      motif: 'Un seul jus',
      appartement: '2B',
      lignes: [{ id: 1, produit_id: 5, quantite: 1, prix_unitaire: 4000 }],
      paiements: [{ id: 4, mode_de_paiement_id: 1, montant: 4000 }],
    });
    expect(alertes.avertissement).toHaveBeenCalledWith('Vérifiez');
  });

  it('retirer le paiement laisse la vente impayée', () => {
    const { page, fixture } = creer();
    page.retirerPaiement(0);
    fixture.detectChanges();

    expect(page.reste()).toBe(8000);
    expect(fixture.nativeElement.textContent).toContain('Restera impayé');
  });
});
