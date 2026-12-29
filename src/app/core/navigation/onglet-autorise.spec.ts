import { estAutorise } from './onglet-autorise';

/**
 * Recharger une page qui n'est pas un onglet (fiche d'une note, saisie rapide)
 * ne doit pas renvoyer sur le premier onglet de la section.
 */
describe('estAutorise', () => {
  it('laisse passer un onglet visible', () => {
    expect(estAutorise('ventes', ['sessions', 'ventes'])).toBe(true);
  });

  it('refuse un onglet absent de la barre', () => {
    expect(estAutorise('pourboires', ['sessions', 'ventes'])).toBe(false);
  });

  it('laisse passer une page annexe déclarée', () => {
    expect(estAutorise('saisie-differee/:id', ['sessions'], ['saisie-differee/:id'])).toBe(true);
    expect(estAutorise('saisie-differee/:id', ['sessions'])).toBe(false);
  });

  it('ne redirige pas sans route enfant', () => {
    expect(estAutorise(undefined, ['sessions'])).toBe(true);
  });
});
