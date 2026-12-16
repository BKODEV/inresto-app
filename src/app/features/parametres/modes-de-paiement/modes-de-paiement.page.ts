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

import { ModeDePaiementService } from '../../../core/api/mode-de-paiement/mode-de-paiement.service';
import { ModeDePaiement } from '../../../core/api/mode-de-paiement/mode-de-paiement.model';
import { Statut } from '../../../core/api/api.types';
import { apiErrorMessage } from '../../../core/api/api-error.util';
import { AlerteService } from '../../../core/alertes/alerte.service';
import { ListeFiltree } from '../../../shared/liste/liste-filtree';
import { BarreFiltresComponent } from '../../../shared/liste/barre-filtres.component';
import { TriColonneComponent } from '../../../shared/liste/tri-colonne.component';

@Component({
  selector: 'app-modes-de-paiement-page',
  standalone: true,
  imports: [ReactiveFormsModule, BarreFiltresComponent, TriColonneComponent],
  templateUrl: './modes-de-paiement.page.html',
  styleUrl: './modes-de-paiement.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModesDePaiementPage implements OnInit {
  private readonly service = inject(ModeDePaiementService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly alertes = inject(AlerteService);

  readonly items = signal<ModeDePaiement[]>([]);

  readonly liste = new ListeFiltree<ModeDePaiement>({
    source: this.items,
    texte: (m) => [m.libelle],
    colonnes: {
      ordre: (m) => m.ordre,
      libelle: (m) => m.libelle,
      tiroir: (m) => m.compte_en_caisse,
      statut: (m) => m.statut,
    },
    // L'ordre des boutons à la caisse.
    triParDefaut: { cle: 'ordre', sens: 'asc' },
    filtres: { statut: (m, v) => m.statut === v },
  });
  readonly loading = signal(true);
  readonly drawerOpen = signal(false);
  readonly editingItem = signal<ModeDePaiement | null>(null);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly deletingId = signal<number | null>(null);

  /**
   * Aucun mode actif n'alimente le tiroir : le montant théorique d'une session
   * se réduirait alors au fonds initial, et chaque vente semblerait s'être
   * évaporée à la fermeture. Un avertissement et non un blocage — un
   * établissement entièrement dématérialisé est légitime.
   */
  readonly aucunModeEnTiroir = computed(() => {
    const actifs = this.items().filter((m) => m.statut === 'actif');

    return actifs.length > 0 && !actifs.some((m) => m.compte_en_caisse);
  });

  readonly form = this.fb.nonNullable.group({
    libelle: ['', [Validators.required, Validators.maxLength(255)]],
    compte_en_caisse: [true],
    exige_appartement: [false],
    ordre: [0, [Validators.min(0)]],
    statut: ['actif' as Statut],
  });

  ngOnInit(): void {
    this.load();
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
    this.form.reset({
      libelle: '',
      compte_en_caisse: true,
      exige_appartement: false,
      ordre: 0,
      statut: 'actif',
    });
    this.formError.set(null);
    this.drawerOpen.set(true);
  }

  openEdit(item: ModeDePaiement): void {
    this.editingItem.set(item);
    this.form.reset({
      libelle: item.libelle,
      compte_en_caisse: item.compte_en_caisse,
      exige_appartement: item.exige_appartement,
      ordre: item.ordre,
      statut: item.statut,
    });
    this.formError.set(null);
    this.drawerOpen.set(true);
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

    const payload = this.form.getRawValue();
    const editing = this.editingItem();

    const request$ = editing
      ? this.service.update(editing.id, payload)
      : this.service.create(payload);

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving.set(false);
        this.drawerOpen.set(false);
        // Rechargement plutôt que mutation locale : poser un mode à une place
        // occupée décale ses voisins côté serveur, et la liste en mémoire
        // ignorerait ces décalages.
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(apiErrorMessage(err, 'Une erreur est survenue.'));
      },
    });
  }

  async delete(item: ModeDePaiement): Promise<void> {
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
