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
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';

import { apiErrorMessage } from '../../../core/api/api-error.util';
import { ProduitService } from '../../../core/api/produit/produit.service';
import { Produit } from '../../../core/api/produit/produit.model';
import { CategorieProduitService } from '../../../core/api/categorie-produit/categorie-produit.service';
import { CategorieProduit } from '../../../core/api/categorie-produit/categorie-produit.model';
import { AuthService } from '../../../core/auth/auth.service';
import { ListeFiltree } from '../../../shared/liste/liste-filtree';
import { BarreFiltresComponent } from '../../../shared/liste/barre-filtres.component';
import { TriColonneComponent } from '../../../shared/liste/tri-colonne.component';

/**
 * Menus (formules) : des produits `est_menu` composés de sections. Le menu se
 * range dans n'importe quelle catégorie (« Menu du jour », « Promotions »…) et
 * se met sur la carte comme un autre produit, avec son prix.
 */
@Component({
  selector: 'app-menus-page',
  standalone: true,
  imports: [ReactiveFormsModule, BarreFiltresComponent, TriColonneComponent],
  templateUrl: './menus.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenusPage implements OnInit {
  private readonly produitService = inject(ProduitService);
  private readonly categorieService = inject(CategorieProduitService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  readonly menus = signal<Produit[]>([]);
  readonly categories = signal<CategorieProduit[]>([]);
  readonly loading = signal(true);
  readonly drawerOpen = signal(false);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);

  readonly liste = new ListeFiltree<Produit>({
    source: this.menus,
    texte: (m) => [m.libelle, m.categorie?.libelle, m.description],
    colonnes: {
      libelle: (m) => m.libelle,
      categorie: (m) => m.categorie?.libelle,
      sections: (m) => m.nombre_sections ?? 0,
      statut: (m) => m.statut,
    },
    triParDefaut: { cle: 'libelle', sens: 'asc' },
    filtres: {
      categorie: (m, v) => m.categorie_id === Number(v),
      composition: (m, v) => (m.nombre_sections ?? 0) > 0 === (v === 'compose'),
      statut: (m, v) => m.statut === v,
    },
  });

  readonly peutCreer = computed(() => this.auth.hasPermission('produit.create'));

  readonly form = this.fb.nonNullable.group({
    libelle: ['', [Validators.required, Validators.maxLength(255)]],
    categorie_id: [0, [Validators.required, Validators.min(1)]],
    description: [''],
  });

  ngOnInit(): void {
    forkJoin({
      menus: this.produitService.list({ est_menu: true }),
      categories: this.categorieService.list(),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ menus, categories }) => {
          this.menus.set(menus);
          this.categories.set(categories);
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }

  ouvrir(menu: Produit): void {
    this.router.navigate(['/cuisine/menus', menu.id]);
  }

  ouvrirCreation(): void {
    this.form.reset({ libelle: '', categorie_id: 0, description: '' });
    this.formError.set(null);
    this.drawerOpen.set(true);
  }

  fermer(): void {
    this.drawerOpen.set(false);
  }

  /** Crée le menu puis ouvre sa composition : un menu sans section ne se vend pas. */
  creer(): void {
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    const { libelle, categorie_id, description } = this.form.getRawValue();

    this.produitService
      .create({
        libelle,
        categorie_id: Number(categorie_id),
        description: description || null,
        est_menu: true,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (menu) => {
          this.saving.set(false);
          this.drawerOpen.set(false);
          this.ouvrir(menu);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.formError.set(apiErrorMessage(err));
        },
      });
  }
}
