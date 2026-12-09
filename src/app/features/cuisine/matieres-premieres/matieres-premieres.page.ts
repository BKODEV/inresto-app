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

import { MatierePremiereService } from '../../../core/api/matiere-premiere/matiere-premiere.service';
import {
  ApercuChangementUnite,
  MatierePremiere,
} from '../../../core/api/matiere-premiere/matiere-premiere.model';
import { CategorieMatierePremièreService } from '../../../core/api/categorie-matiere-premiere/categorie-matiere-premiere.service';
import { CategorieMatierePremiere } from '../../../core/api/categorie-matiere-premiere/categorie-matiere-premiere.model';
import { UniteDeMesureService } from '../../../core/api/unite-de-mesure/unite-de-mesure.service';
import { UniteDeMesure } from '../../../core/api/unite-de-mesure/unite-de-mesure.model';
import { Statut } from '../../../core/api/api.types';
import { apiErrorMessage } from '../../../core/api/api-error.util';
import { QuantitePipe, CoutUnitairePipe } from '../../../shared/format/nombre.pipes';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ListeFiltree } from '../../../shared/liste/liste-filtree';
import { BarreFiltresComponent } from '../../../shared/liste/barre-filtres.component';
import { TriColonneComponent } from '../../../shared/liste/tri-colonne.component';

/** Le tiroir édite la matière, ou change son unité avec un facteur de conversion. */
type ModeTiroir = 'formulaire' | 'unite';

@Component({
  selector: 'app-matieres-premieres-page',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    QuantitePipe,
    CoutUnitairePipe,
    BarreFiltresComponent,
    TriColonneComponent,
  ],
  templateUrl: './matieres-premieres.page.html',
  styleUrl: './matieres-premieres.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatieresPremieresPage implements OnInit {
  private readonly service = inject(MatierePremiereService);
  private readonly categorieService = inject(CategorieMatierePremièreService);
  private readonly uniteService = inject(UniteDeMesureService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly alertes = inject(AlerteService);
  private readonly auth = inject(AuthService);

  readonly items = signal<MatierePremiere[]>([]);
  readonly categories = signal<CategorieMatierePremiere[]>([]);
  readonly unites = signal<UniteDeMesure[]>([]);
  readonly loading = signal(true);
  readonly drawerOpen = signal(false);
  readonly editingItem = signal<MatierePremiere | null>(null);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly deletingId = signal<number | null>(null);

  readonly liste = new ListeFiltree<MatierePremiere>({
    source: this.items,
    texte: (m) => [m.libelle, m.categorie?.libelle, m.unite?.symbole],
    colonnes: {
      id: (m) => m.id,
      libelle: (m) => m.libelle,
      categorie: (m) => m.categorie?.libelle,
      unite: (m) => m.unite?.symbole,
      seuil: (m) => Number(m.seuil_alerte_stock),
      statut: (m) => m.statut,
    },
    triParDefaut: { cle: 'libelle', sens: 'asc' },
    filtres: {
      categorie: (m, v) => m.categorie_id === Number(v),
      unite: (m, v) => m.unite_de_mesure_id === Number(v),
      statut: (m, v) => m.statut === v,
    },
  });

  readonly mode = signal<ModeTiroir>('formulaire');
  readonly peutChangerUnite = computed(() =>
    this.auth.hasPermission('matiere-premiere.changer_unite'),
  );
  readonly apercu = signal<ApercuChangementUnite | null>(null);
  readonly apercuEnCours = signal(false);
  readonly changementEnCours = signal(false);
  readonly uniteError = signal<string | null>(null);
  /** Unités proposées pour le changement : toutes sauf l'unité actuelle. */
  readonly autresUnites = computed(() =>
    this.unites().filter((u) => u.id !== this.editingItem()?.unite_de_mesure_id),
  );
  readonly nouvelleUnite = signal<number | null>(null);

  readonly form = this.fb.nonNullable.group({
    libelle: ['', [Validators.required, Validators.maxLength(255)]],
    categorie_id: [null as number | null, [Validators.required]],
    unite_de_mesure_id: [null as number | null, [Validators.required]],
    seuil_alerte_stock: [0 as number | null, [Validators.min(0)]],
    gestion_peremption: [false],
    statut: ['actif' as Statut],
  });

  /** 1 unité actuelle = `facteur` unités nouvelles. */
  readonly uniteForm = this.fb.nonNullable.group({
    unite_de_mesure_id: [null as number | null, [Validators.required]],
    facteur: [null as number | null, [Validators.required, Validators.min(0.000001)]],
  });

  constructor() {
    // Un aperçu ne vaut que pour les valeurs qui l'ont produit.
    this.uniteForm.valueChanges.pipe(takeUntilDestroyed()).subscribe((valeur) => {
      this.apercu.set(null);
      this.uniteError.set(null);
      this.nouvelleUnite.set(valeur.unite_de_mesure_id ?? null);
    });
  }

  readonly symboleNouvelleUnite = computed(
    () => this.unites().find((u) => u.id === this.nouvelleUnite())?.symbole ?? '…',
  );

  ngOnInit(): void {
    this.load();
    this.categorieService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((data) => this.categories.set(data));
    this.uniteService
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((data) => this.unites.set(data));
  }

  private load(): void {
    this.loading.set(true);
    this.service
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.items.set(data);
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }

  openCreate(): void {
    this.editingItem.set(null);
    this.mode.set('formulaire');
    this.form.controls.unite_de_mesure_id.enable();
    this.form.reset({
      libelle: '',
      categorie_id: null,
      unite_de_mesure_id: null,
      seuil_alerte_stock: 0,
      gestion_peremption: false,
      statut: 'actif',
    });
    this.formError.set(null);
    this.drawerOpen.set(true);
  }

  openEdit(item: MatierePremiere): void {
    this.editingItem.set(item);
    this.mode.set('formulaire');
    this.form.reset({
      libelle: item.libelle,
      categorie_id: item.categorie_id,
      unite_de_mesure_id: item.unite_de_mesure_id,
      seuil_alerte_stock: Number(item.seuil_alerte_stock),
      gestion_peremption: item.gestion_peremption,
      statut: item.statut,
    });
    // Unité verrouillée : elle ne change qu'avec un facteur de conversion.
    if (item.unite_verrouillee) {
      this.form.controls.unite_de_mesure_id.disable();
    } else {
      this.form.controls.unite_de_mesure_id.enable();
    }
    this.formError.set(null);
    this.drawerOpen.set(true);
  }

  ouvrirChangementUnite(): void {
    this.uniteForm.reset({ unite_de_mesure_id: null, facteur: null });
    this.apercu.set(null);
    this.uniteError.set(null);
    this.mode.set('unite');
  }

  retourFormulaire(): void {
    this.mode.set('formulaire');
  }

  voirApercu(): void {
    const item = this.editingItem();
    if (!item || this.uniteForm.invalid || this.apercuEnCours()) {
      this.uniteForm.markAllAsTouched();
      return;
    }

    const raw = this.uniteForm.getRawValue();
    this.apercuEnCours.set(true);
    this.uniteError.set(null);
    this.service
      .apercuChangementUnite(item.id, {
        unite_de_mesure_id: raw.unite_de_mesure_id!,
        facteur: raw.facteur!,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (apercu) => {
          this.apercu.set(apercu);
          this.apercuEnCours.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.apercuEnCours.set(false);
          this.uniteError.set(apiErrorMessage(err, "L'aperçu n'a pas pu être calculé."));
        },
      });
  }

  async changerUnite(): Promise<void> {
    const item = this.editingItem();
    const apercu = this.apercu();
    if (!item || !apercu || apercu.quantites_perdues.length > 0 || this.changementEnCours()) {
      return;
    }

    const confirme = await this.alertes.confirmer({
      titre: "Changer l'unité de stockage ?",
      texte:
        "Stock, PMP, fiches techniques, sous-recettes et catalogue seront convertis. L'historique (mouvements, réceptions, inventaires clôturés) reste dans l'ancienne unité.",
      recap: [
        { label: 'Matière', valeur: item.libelle },
        {
          label: 'Conversion',
          valeur: `1 ${apercu.ancienne_unite.symbole} = ${apercu.facteur} ${apercu.nouvelle_unite.symbole}`,
        },
      ],
      confirmer: "Changer l'unité",
      danger: true,
    });
    if (!confirme) {
      return;
    }

    this.changementEnCours.set(true);
    this.service
      .changerUnite(item.id, {
        unite_de_mesure_id: apercu.nouvelle_unite.id,
        facteur: apercu.facteur,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.changementEnCours.set(false);
          // Stock et PMP affichés dans la liste ont changé : on la relit.
          this.load();
          this.openEdit(saved);
          this.alertes.succes(
            `${saved.libelle} est désormais suivie en ${saved.unite?.symbole ?? apercu.nouvelle_unite.symbole}.`,
          );
        },
        error: (err: HttpErrorResponse) => {
          this.changementEnCours.set(false);
          this.uniteError.set(apiErrorMessage(err, "L'unité n'a pas pu être changée."));
        },
      });
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  save(): void {
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    this.formError.set(null);

    const raw = this.form.getRawValue();
    const payload = {
      libelle: raw.libelle,
      categorie_id: raw.categorie_id!,
      unite_de_mesure_id: raw.unite_de_mesure_id!,
      seuil_alerte_stock: raw.seuil_alerte_stock ?? 0,
      gestion_peremption: raw.gestion_peremption,
      statut: raw.statut,
    };
    const editing = this.editingItem();

    const request$ = editing
      ? this.service.update(editing.id, payload)
      : this.service.create(payload);

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (saved) => {
        if (editing) {
          this.items.update((list) => list.map((i) => (i.id === saved.id ? saved : i)));
        } else {
          this.items.update((list) => [...list, saved]);
        }
        this.saving.set(false);
        this.drawerOpen.set(false);
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(apiErrorMessage(err, 'Une erreur est survenue.'));
      },
    });
  }

  async delete(item: MatierePremiere): Promise<void> {
    if (!(await this.alertes.confirmerSuppression(item.libelle))) {
      return;
    }
    this.deletingId.set(item.id);
    this.service
      .delete(item.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.items.update((list) => list.filter((i) => i.id !== item.id));
          this.deletingId.set(null);
        },
        error: () => this.deletingId.set(null),
      });
  }
}
