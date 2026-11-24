import { SectionMenu } from '../../../core/api/produit/produit.model';
import {
  ajouterChoix,
  choixComplets,
  initialiserChoix,
  nombrePris,
  resumeChoix,
  retirerChoix,
  supplementTotal,
  versChoixApi,
} from './choix-menu.util';

function plat(produit_id: number, libelle: string, supplement = '0.00', statut: 'actif' | 'inactif' = 'actif') {
  return { produit_id, libelle, categorie: null, statut, supplement, cout_matiere: null, a_fiche_active: true };
}

const ENTREE: SectionMenu = { id: 1, libelle: 'Entrée', ordre: 1, nombre_choix: 1, imposee: false, produits: [plat(10, 'Salade'), plat(11, 'Soupe')] };
const ACCOMPAGNEMENTS: SectionMenu = { id: 2, libelle: 'Accompagnements', ordre: 2, nombre_choix: 2, imposee: false, produits: [plat(20, 'Alloco'), plat(21, 'Attiéké', '500.00')] };
const DESSERT: SectionMenu = { id: 3, libelle: 'Dessert', ordre: 3, nombre_choix: 1, imposee: true, produits: [plat(30, 'Fruits')] };
const SECTIONS = [ENTREE, ACCOMPAGNEMENTS, DESSERT];

describe('Choix d’un menu à la caisse', () => {
  it('remplit d’office une section imposée, y compris quand un seul plat reste disponible', () => {
    const avecRupture: SectionMenu = { ...ENTREE, produits: [plat(10, 'Salade'), plat(11, 'Soupe', '0.00', 'inactif')] };

    expect(initialiserChoix([avecRupture, DESSERT])).toEqual({ 1: [10], 3: [30] });
  });

  it('remplace le choix d’une section à choix unique, cumule jusqu’à la limite sinon', () => {
    let choix = initialiserChoix(SECTIONS);
    choix = ajouterChoix(choix, ENTREE, 10);
    choix = ajouterChoix(choix, ENTREE, 11);
    choix = ajouterChoix(choix, ACCOMPAGNEMENTS, 20);
    choix = ajouterChoix(choix, ACCOMPAGNEMENTS, 20);
    choix = ajouterChoix(choix, ACCOMPAGNEMENTS, 21);

    expect(choix[1]).toEqual([11]);
    expect(choix[2]).toEqual([20, 20]);
    expect(nombrePris(choix, 2, 20)).toBe(2);
    expect(choixComplets(SECTIONS, choix)).toBe(true);
  });

  it('n’est complet que si chaque section a son nombre de choix', () => {
    let choix = initialiserChoix(SECTIONS);
    choix = ajouterChoix(choix, ENTREE, 10);
    choix = ajouterChoix(choix, ACCOMPAGNEMENTS, 20);

    expect(choixComplets(SECTIONS, choix)).toBe(false);
    choix = retirerChoix(ajouterChoix(choix, ACCOMPAGNEMENTS, 21), 2, 21);
    expect(choix[2]).toEqual([20]);
  });

  it('additionne les suppléments, résume et traduit pour l’API', () => {
    let choix = initialiserChoix(SECTIONS);
    choix = ajouterChoix(choix, ENTREE, 10);
    choix = ajouterChoix(choix, ACCOMPAGNEMENTS, 21);
    choix = ajouterChoix(choix, ACCOMPAGNEMENTS, 21);

    expect(supplementTotal(SECTIONS, choix)).toBe(1000);
    expect(resumeChoix(SECTIONS, choix)).toBe('Salade · 2× Attiéké · Fruits');
    expect(versChoixApi(choix)).toEqual([
      { section_id: 1, produit_id: 10 },
      { section_id: 2, produit_id: 21 },
      { section_id: 2, produit_id: 21 },
      { section_id: 3, produit_id: 30 },
    ]);
  });
});
