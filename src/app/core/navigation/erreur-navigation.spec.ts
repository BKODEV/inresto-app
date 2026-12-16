import {
  estEchecChargementModule,
  messageErreurNavigation,
  peutRechargerVers,
} from './erreur-navigation';

/**
 * Un onglet ouvert avant un déploiement réclame des fichiers d'écran qui
 * n'existent plus : la navigation échouait en silence et le clic semblait ne
 * rien faire. On recharge dans ce cas, une seule fois, et on affiche sinon.
 */
describe('erreur de navigation', () => {
  class StockageMemoire implements Storage {
    private donnees = new Map<string, string>();
    get length(): number {
      return this.donnees.size;
    }
    clear(): void {
      this.donnees.clear();
    }
    getItem(cle: string): string | null {
      return this.donnees.get(cle) ?? null;
    }
    key(index: number): string | null {
      return [...this.donnees.keys()][index] ?? null;
    }
    removeItem(cle: string): void {
      this.donnees.delete(cle);
    }
    setItem(cle: string, valeur: string): void {
      this.donnees.set(cle, valeur);
    }
  }

  it.each([
    'Failed to fetch dynamically imported module: https://x/chunk-AB12.js',
    'error loading dynamically imported module: https://x/chunk-AB12.js',
    'Importing a module script failed.',
    'Loading chunk 42 failed.',
  ])('reconnaît un fichier d’écran introuvable : %s', (message) => {
    expect(estEchecChargementModule(new TypeError(message))).toBe(true);
  });

  it('ne confond pas une erreur de l’écran avec un fichier introuvable', () => {
    expect(estEchecChargementModule(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false);
  });

  it('recharge une fois, puis refuse de boucler sur la même URL', () => {
    const stockage = new StockageMemoire();

    expect(peutRechargerVers('/vente/tables', stockage, 1_000)).toBe(true);
    expect(peutRechargerVers('/vente/tables', stockage, 5_000)).toBe(false);
  });

  it('recharge de nouveau passé le délai, ou vers une autre URL', () => {
    const stockage = new StockageMemoire();

    peutRechargerVers('/vente/tables', stockage, 1_000);

    expect(peutRechargerVers('/parametres', stockage, 2_000)).toBe(true);
    expect(peutRechargerVers('/vente/tables', stockage, 100_000)).toBe(true);
  });

  it('ne recharge pas sans stockage de session', () => {
    expect(peutRechargerVers('/vente/tables', null, 1_000)).toBe(false);
  });

  it('donne un message lisible', () => {
    expect(messageErreurNavigation(new Error('boom'))).toBe('boom');
    expect(messageErreurNavigation('texte')).toBe('texte');
  });
});
