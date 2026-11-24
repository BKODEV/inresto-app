import { PropositionMenu, SectionMenu } from '../../../core/api/produit/produit.model';

/** Plats retenus par section : un id par choix, répété pour un plat pris deux fois. */
export type ChoixMenu = Record<number, number[]>;

/** Les plats qu'on peut encore proposer : un plat désactivé ne se sert plus. */
export function propositionsDisponibles(section: SectionMenu): PropositionMenu[] {
  return section.produits.filter((p) => p.statut === 'actif');
}

/** Une section imposée se remplit d'office ; les autres partent vides. */
export function initialiserChoix(sections: SectionMenu[]): ChoixMenu {
  const choix: ChoixMenu = {};
  for (const section of sections) {
    const disponibles = propositionsDisponibles(section);
    choix[section.id] =
      disponibles.length === 1 ? Array(section.nombre_choix).fill(disponibles[0].produit_id) : [];
  }
  return choix;
}

/**
 * Ajoute un plat à la section. Avec un seul choix à faire, un nouveau clic
 * remplace le précédent : c'est le geste attendu sur une caisse tactile.
 */
export function ajouterChoix(choix: ChoixMenu, section: SectionMenu, produitId: number): ChoixMenu {
  const actuels = choix[section.id] ?? [];
  if (section.nombre_choix === 1) {
    return { ...choix, [section.id]: [produitId] };
  }
  if (actuels.length >= section.nombre_choix) {
    return choix;
  }
  return { ...choix, [section.id]: [...actuels, produitId] };
}

/** Retire UN exemplaire du plat (le dernier ajouté). */
export function retirerChoix(choix: ChoixMenu, sectionId: number, produitId: number): ChoixMenu {
  const actuels = [...(choix[sectionId] ?? [])];
  const index = actuels.lastIndexOf(produitId);
  if (index >= 0) {
    actuels.splice(index, 1);
  }
  return { ...choix, [sectionId]: actuels };
}

export function nombrePris(choix: ChoixMenu, sectionId: number, produitId: number): number {
  return (choix[sectionId] ?? []).filter((id) => id === produitId).length;
}

/** Chaque section a reçu exactement son nombre de choix. */
export function choixComplets(sections: SectionMenu[], choix: ChoixMenu): boolean {
  return sections.length > 0 && sections.every((s) => (choix[s.id] ?? []).length === s.nombre_choix);
}

/** Somme des suppléments des plats choisis, pour UN menu. */
export function supplementTotal(sections: SectionMenu[], choix: ChoixMenu): number {
  return sections.reduce(
    (total, section) =>
      total +
      (choix[section.id] ?? []).reduce(
        (sousTotal, id) => sousTotal + Number(section.produits.find((p) => p.produit_id === id)?.supplement ?? 0),
        0,
      ),
    0,
  );
}

/** Contrat de l'API : un élément par choix. */
export function versChoixApi(choix: ChoixMenu): { section_id: number; produit_id: number }[] {
  return Object.entries(choix).flatMap(([sectionId, ids]) =>
    ids.map((produitId) => ({ section_id: Number(sectionId), produit_id: produitId })),
  );
}

/** « Salade avocat · 2× Alloco · Côte de bœuf », pour le panier. */
export function resumeChoix(sections: SectionMenu[], choix: ChoixMenu): string {
  return sections
    .flatMap((section) => {
      const ids = choix[section.id] ?? [];
      return [...new Set(ids)].map((id) => {
        const libelle = section.produits.find((p) => p.produit_id === id)?.libelle ?? `#${id}`;
        const n = ids.filter((x) => x === id).length;
        return n > 1 ? `${n}× ${libelle}` : libelle;
      });
    })
    .join(' · ');
}
