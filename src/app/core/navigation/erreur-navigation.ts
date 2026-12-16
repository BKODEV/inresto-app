import { inject } from '@angular/core';
import { NavigationError } from '@angular/router';

import { AlerteService } from '../alertes/alerte.service';

/**
 * Formulations, selon le navigateur, de l'échec de chargement d'un écran
 * paresseux : Chrome/Android, Firefox, Safari/iPad, et les anciens bundlers.
 */
const MOTIFS_ECHEC_CHARGEMENT = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /loading chunk .* failed/i,
  /chunkloaderror/i,
];

/** Clé de session : dernière URL rechargée faute de fichier, avec l'heure. */
const CLE_RECHARGEMENT = 'inresto.rechargement-navigation';

/**
 * En deçà de ce délai, un second échec sur la même URL n'est plus attribué à
 * un déploiement : le fichier manque vraiment, et recharger tournerait en rond.
 */
const DELAI_ANTI_BOUCLE_MS = 30_000;

export function estEchecChargementModule(erreur: unknown): boolean {
  const texte = erreur instanceof Error ? `${erreur.name} ${erreur.message}` : String(erreur ?? '');
  return MOTIFS_ECHEC_CHARGEMENT.some((motif) => motif.test(texte));
}

/**
 * Vrai si l'on peut recharger vers `url` sans risquer une boucle, et retient
 * la tentative. Sans `sessionStorage` (navigation privée stricte), on ne
 * recharge pas : mieux vaut montrer l'erreur que boucler.
 */
export function peutRechargerVers(url: string, stockage: Storage | null, maintenant: number): boolean {
  if (stockage === null) {
    return false;
  }

  try {
    const precedent = JSON.parse(stockage.getItem(CLE_RECHARGEMENT) ?? 'null') as {
      url: string;
      le: number;
    } | null;

    if (precedent !== null && precedent.url === url && maintenant - precedent.le < DELAI_ANTI_BOUCLE_MS) {
      return false;
    }

    stockage.setItem(CLE_RECHARGEMENT, JSON.stringify({ url, le: maintenant }));
    return true;
  } catch {
    return false;
  }
}

export function messageErreurNavigation(erreur: unknown): string {
  if (erreur instanceof Error) {
    return erreur.message || erreur.name;
  }
  return String(erreur ?? 'Erreur inconnue');
}

/**
 * Une navigation qui échoue ne laissait aucune trace : le clic semblait
 * simplement ne rien faire, ce qui est indiagnosticable sur une tablette.
 *
 * - Fichier de l'écran introuvable : l'onglet a été ouvert avant un
 *   déploiement et réclame des fichiers qui n'existent plus. On recharge
 *   directement sur l'écran demandé, qui arrive dans la nouvelle version.
 * - Toute autre erreur : on l'affiche, pour qu'elle puisse être rapportée.
 *
 * Exécutée dans un contexte d'injection (`withNavigationErrorHandler`).
 */
export function gererErreurNavigation(evenement: NavigationError): void {
  if (typeof window === 'undefined') {
    return;
  }

  console.error('[navigation]', evenement.url, evenement.error);

  if (estEchecChargementModule(evenement.error)) {
    let stockage: Storage | null = null;
    try {
      stockage = window.sessionStorage;
    } catch {
      stockage = null;
    }

    if (peutRechargerVers(evenement.url, stockage, Date.now())) {
      window.location.assign(evenement.url);
      return;
    }
  }

  inject(AlerteService).erreur(
    messageErreurNavigation(evenement.error),
    "Impossible d'ouvrir cet écran",
  );
}
