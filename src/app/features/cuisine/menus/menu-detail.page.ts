import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { apiErrorMessage } from '../../../core/api/api-error.util';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { ComposerMenuPayload, Produit, SectionMenu } from '../../../core/api/produit/produit.model';
import { AuthService } from '../../../core/auth/auth.service';
import { formatMontant } from '../../../shared/format/nombre.format';
import {
  OptionRecherche,
  RechercheSelectComponent,
} from '../../../shared/recherche-select/recherche-select.component';

export interface PlatEdition {
  produit_id: number;
  libelle: string;
  categorie: string | null;
  supplement: number;
  /** null tant que le serveur ne s'est pas prononcé (plat ajouté, pas encore enregistré). */
  a_fiche_active: boolean | null;
}

export interface SectionEdition {
  /** Clé locale stable pour le suivi d'affichage, y compris avant enregistrement. */
  cle: number;
  id: number | null;
  libelle: string;
  nombre_choix: number;
  plats: PlatEdition[];
}

let prochaineCle = 1;

/** Composition renvoyée par l'API → modèle d'édition. */
export function versEdition(sections: SectionMenu[]): SectionEdition[] {
  return sections.map((s) => ({
    cle: prochaineCle++,
    id: s.id,
    libelle: s.libelle,
    nombre_choix: s.nombre_choix,
    plats: s.produits.map((p) => ({
      produit_id: p.produit_id,
      libelle: p.libelle ?? `Produit #${p.produit_id}`,
      categorie: p.categorie,
      supplement: Number(p.supplement) || 0,
      a_fiche_active: p.a_fiche_active,
    })),
  }));
}

/** Modèle d'édition → contrat `PUT /produits/{id}/composition` (ordre = position). */
export function versPayload(sections: SectionEdition[]): ComposerMenuPayload {
  return {
    sections: sections.map((s) => ({
      id: s.id,
      libelle: s.libelle.trim(),
      nombre_choix: s.nombre_choix,
      produits: s.plats.map((p) => ({ produit_id: p.produit_id, supplement: p.supplement || 0 })),
    })),
  };
}

/** Message bloquant l'enregistrement, ou null si la composition est cohérente. */
export function erreurComposition(sections: SectionEdition[]): string | null {
  for (const [i, s] of sections.entries()) {
    if (s.libelle.trim() === '') {
      return `La section n°${i + 1} n'a pas de nom.`;
    }
    if (s.plats.length === 0) {
      return `La section « ${s.libelle.trim()} » ne propose aucun plat.`;
    }
    if (!Number.isInteger(s.nombre_choix) || s.nombre_choix < 1 || s.nombre_choix > 10) {
      return `La section « ${s.libelle.trim()} » doit demander entre 1 et 10 choix.`;
    }
    if (s.plats.some((p) => !(p.supplement >= 0))) {
      return `Un supplément de la section « ${s.libelle.trim()} » est invalide.`;
    }
  }
  return null;
}

/**
 * Composition d'un menu : ses sections, dans l'ordre où le client choisit, et
 * les plats proposés dans chacune. Une section qui ne propose qu'un plat est
 * imposée ; un plat peut porter un supplément.
 */
@Component({
  selector: 'app-menu-detail-page',
  standalone: true,
  imports: [RouterLink, RechercheSelectComponent],
  templateUrl: './menu-detail.page.html',
  styleUrl: './menu-detail.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenuDetailPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly produitService = inject(ProduitService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly menuId = Number(this.route.snapshot.paramMap.get('id'));

  readonly menu = signal<Produit | null>(null);
  readonly loading = signal(true);
  readonly sections = signal<SectionEdition[]>([]);
  readonly catalogue = signal<Produit[]>([]);
  readonly modifie = signal(false);
  readonly saving = signal(false);
  readonly erreur = signal<string | null>(null);
  readonly succes = signal(false);

  readonly peutModifier = computed(() => this.auth.hasPermission('produit.update'));

  /** Plats proposables : produits actifs qui ne sont pas eux-mêmes des menus. */
  private readonly optionsCatalogue = computed<OptionRecherche<number>[]>(() =>
    this.catalogue()
      .filter((p) => !p.est_menu && p.statut === 'actif')
      .map((p) => ({ valeur: p.id, libelle: p.libelle, groupe: p.categorie?.libelle ?? 'Sans catégorie' }))
      .sort((a, b) => (a.groupe ?? '').localeCompare(b.groupe ?? '') || a.libelle.localeCompare(b.libelle)),
  );

  readonly platsSansFiche = computed(() =>
    this.sections().flatMap((s) => s.plats.filter((p) => p.a_fiche_active === false).map((p) => p.libelle)),
  );

  ngOnInit(): void {
    this.produitService
      .get(this.menuId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (menu) => this.appliquer(menu),
        error: () => this.loading.set(false),
      });
    this.produitService
      .list({ statut: 'actif', est_menu: false })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((produits) => this.catalogue.set(produits));
  }

  /** Options de la section : le catalogue moins ce qu'elle propose déjà. */
  optionsPour(section: SectionEdition): OptionRecherche<number>[] {
    const deja = new Set(section.plats.map((p) => p.produit_id));
    return this.optionsCatalogue().filter((o) => !deja.has(o.valeur));
  }

  montant(valeur: unknown): string {
    return formatMontant(valeur);
  }

  ajouterSection(): void {
    const libelles = ['Entrée', 'Plat', 'Dessert', 'Boisson'];
    const libelle = libelles[this.sections().length] ?? '';
    this.maj((sections) => [
      ...sections,
      { cle: prochaineCle++, id: null, libelle, nombre_choix: 1, plats: [] },
    ]);
  }

  supprimerSection(cle: number): void {
    this.maj((sections) => sections.filter((s) => s.cle !== cle));
  }

  deplacerSection(cle: number, sens: -1 | 1): void {
    this.maj((sections) => {
      const i = sections.findIndex((s) => s.cle === cle);
      const j = i + sens;
      if (i < 0 || j < 0 || j >= sections.length) {
        return sections;
      }
      const copie = [...sections];
      [copie[i], copie[j]] = [copie[j], copie[i]];
      return copie;
    });
  }

  renommerSection(cle: number, libelle: string): void {
    this.majSection(cle, (s) => ({ ...s, libelle }));
  }

  changerNombreChoix(cle: number, valeur: string): void {
    this.majSection(cle, (s) => ({ ...s, nombre_choix: Number(valeur) }));
  }

  ajouterPlat(cle: number, produitId: number): void {
    const produit = this.catalogue().find((p) => p.id === produitId);
    if (!produit) {
      return;
    }
    this.majSection(cle, (s) =>
      s.plats.some((p) => p.produit_id === produitId)
        ? s
        : {
            ...s,
            plats: [
              ...s.plats,
              {
                produit_id: produit.id,
                libelle: produit.libelle,
                categorie: produit.categorie?.libelle ?? null,
                supplement: 0,
                a_fiche_active: null,
              },
            ],
          },
    );
  }

  retirerPlat(cle: number, produitId: number): void {
    this.majSection(cle, (s) => ({ ...s, plats: s.plats.filter((p) => p.produit_id !== produitId) }));
  }

  changerSupplement(cle: number, produitId: number, valeur: string): void {
    const supplement = valeur === '' ? 0 : Number(valeur);
    this.majSection(cle, (s) => ({
      ...s,
      plats: s.plats.map((p) => (p.produit_id === produitId ? { ...p, supplement } : p)),
    }));
  }

  annuler(): void {
    const menu = this.menu();
    if (menu) {
      this.sections.set(versEdition(menu.composition ?? []));
      this.modifie.set(false);
      this.erreur.set(null);
    }
  }

  enregistrer(): void {
    const bloquant = erreurComposition(this.sections());
    if (bloquant) {
      this.erreur.set(bloquant);
      return;
    }
    this.saving.set(true);
    this.erreur.set(null);
    this.produitService
      .composer(this.menuId, versPayload(this.sections()))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (menu) => {
          this.saving.set(false);
          this.appliquer(menu);
          this.succes.set(true);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.erreur.set(apiErrorMessage(err, 'Enregistrement de la composition impossible.'));
        },
      });
  }

  private appliquer(menu: Produit): void {
    this.menu.set(menu);
    this.sections.set(versEdition(menu.composition ?? []));
    this.modifie.set(false);
    this.loading.set(false);
  }

  private maj(fn: (sections: SectionEdition[]) => SectionEdition[]): void {
    this.sections.update(fn);
    this.modifie.set(true);
    this.succes.set(false);
  }

  private majSection(cle: number, fn: (section: SectionEdition) => SectionEdition): void {
    this.maj((sections) => sections.map((s) => (s.cle === cle ? fn(s) : s)));
  }
}
