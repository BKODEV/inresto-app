import { HttpErrorResponse } from '@angular/common/http';

import { ApiErrorResponse } from './api.types';

/**
 * Message d'erreur le plus précis d'une réponse API.
 *
 * Sur un 422, le backend renvoie `{ message, errors: { champ: [msg…] } }` où
 * `message` est générique (« Les données fournies sont invalides. ») et le
 * détail vit dans `errors`. On privilégie donc la première erreur de champ,
 * puis le message global, puis un fallback.
 */
/**
 * Requête qui n'a jamais obtenu de réponse (statut 0) : réseau coupé, ou
 * connexion mobile tombée en silence après une longue inactivité. Le navigateur
 * ne donne alors qu'un « Failed to fetch » brut, illisible pour l'équipe.
 */
export const MESSAGE_CONNEXION_PERDUE =
  "Le serveur n'a pas pu être joint (connexion perdue). Rien n'a été enregistré : vérifiez le réseau et réessayez.";

export function apiErrorMessage(err: unknown, fallback = 'Une erreur est survenue.'): string {
  if (err instanceof HttpErrorResponse && err.status === 0) {
    return MESSAGE_CONNEXION_PERDUE;
  }

  const body = err instanceof HttpErrorResponse ? (err.error as ApiErrorResponse | null) : null;

  const premiereErreurChamp = body?.errors
    ? Object.values(body.errors)
        .flat()
        .find((message) => !!message)
    : undefined;

  return premiereErreurChamp ?? body?.message ?? fallback;
}
