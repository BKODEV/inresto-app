import { HttpErrorResponse } from '@angular/common/http';

import { MESSAGE_CONNEXION_PERDUE, apiErrorMessage } from './api-error.util';

describe('apiErrorMessage', () => {
  /**
   * Sur une tablette en 4G restée inactive, la requête part dans une connexion
   * morte : le navigateur répond « Failed to fetch », sans réponse du serveur.
   */
  it('traduit une requête restée sans réponse en message lisible', () => {
    const err = new HttpErrorResponse({ status: 0, error: new TypeError('Failed to fetch') });

    expect(apiErrorMessage(err, 'Création impossible.')).toBe(MESSAGE_CONNEXION_PERDUE);
  });

  it('préfère la première erreur de champ d’un 422', () => {
    const err = new HttpErrorResponse({
      status: 422,
      error: {
        message: 'Les données fournies sont invalides.',
        errors: { numero: ['Déjà pris.'] },
      },
    });

    expect(apiErrorMessage(err)).toBe('Déjà pris.');
  });

  it('retombe sur le message de secours sans corps exploitable', () => {
    expect(apiErrorMessage(new HttpErrorResponse({ status: 500 }), 'Oups.')).toBe('Oups.');
  });
});
