import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';

export interface OptionRecherche<T> {
  valeur: T;
  libelle: string;
  /** Regroupe les options sous un intitulé (ex. la catégorie d'un produit). */
  groupe?: string;
  /** Précision affichée en petit à droite (ex. « sans fiche »). */
  detail?: string;
}

interface GroupeAffiche<T> {
  groupe: string | null;
  options: { option: OptionRecherche<T>; index: number }[];
}

/**
 * Minuscules, sans accents ni ligatures : « Côte » se trouve en tapant « cote »,
 * « Bœuf » en tapant « boeuf ».
 */
export function normaliserRecherche(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .trim();
}

/**
 * Liste déroulante avec saisie de recherche, pour remplacer un `<select>` dès
 * que la liste est longue (produits, matières, fournisseurs…).
 *
 * Deux usages :
 *  - sélection : `[(valeur)]` porte l'option choisie, son libellé reste affiché ;
 *  - ajout : `[effacerApresChoix]="true"` + `(choisi)`, le champ se vide après
 *    chaque choix pour enchaîner les ajouts.
 *
 * Clavier : ↑/↓ pour parcourir, Entrée pour choisir, Échap pour fermer.
 */
@Component({
  selector: 'app-recherche-select',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:mousedown)': 'clicDocument($event)',
    '(window:resize)': 'positionner()',
  },
  template: `
    <div class="rs" [class.rs-ouvert]="ouvert()">
      <input
        class="field-input rs-input"
        type="text"
        role="combobox"
        autocomplete="off"
        [attr.aria-expanded]="ouvert()"
        [placeholder]="placeholder()"
        [disabled]="desactive()"
        [value]="texteAffiche()"
        (focus)="ouvrir()"
        (input)="saisir($any($event.target).value)"
        (keydown)="clavier($event)"
      />
      @if (ouvert()) {
        <ul
          class="rs-liste"
          role="listbox"
          [style.top.px]="position().haut"
          [style.bottom.px]="position().bas"
          [style.left.px]="position().gauche"
          [style.width.px]="position().largeur"
          [style.max-height.px]="position().hauteurMax"
        >
          @for (g of groupes(); track g.groupe) {
            @if (g.groupe) {
              <li class="rs-groupe" role="presentation">{{ g.groupe }}</li>
            }
            @for (o of g.options; track o.index) {
              <li
                class="rs-option"
                role="option"
                [class.rs-actif]="o.index === indexActif()"
                [attr.aria-selected]="o.index === indexActif()"
                (mousedown)="$event.preventDefault()"
                (click)="choisir(o.option)"
                (mouseenter)="indexActif.set(o.index)"
              >
                <span class="rs-libelle">{{ o.option.libelle }}</span>
                @if (o.option.detail) {
                  <span class="rs-detail">{{ o.option.detail }}</span>
                }
              </li>
            }
          } @empty {
            <li class="rs-vide" role="presentation">{{ videMessage() }}</li>
          }
        </ul>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      position: relative;
    }
    /* Fixe par rapport à l'écran : un conteneur qui défile ou coupe son
       contenu (carte, tiroir) ne peut plus masquer la liste. */
    .rs-liste {
      position: fixed;
      z-index: 1000;
      overflow-y: auto;
      margin: 0;
      padding: 4px 0;
      list-style: none;
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-md);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
    }
    .rs-groupe {
      padding: 8px 12px 4px;
      font-size: var(--text-xs);
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--text-mute);
    }
    .rs-option {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px;
      cursor: pointer;
      color: var(--text);
      font-size: var(--text-base);
    }
    .rs-actif {
      background: var(--surface-3);
    }
    .rs-detail {
      color: var(--text-mute);
      font-size: var(--text-sm);
      white-space: nowrap;
    }
    .rs-vide {
      padding: 10px 12px;
      color: var(--text-mute);
      font-size: var(--text-sm);
    }
  `,
})
export class RechercheSelectComponent<T> {
  private readonly hote = inject(ElementRef<HTMLElement>);

  constructor() {
    // Capture : un défilement dans un conteneur interne ne remonte pas jusqu'au
    // document, et la liste resterait clouée à l'ancienne position du champ.
    if (typeof document !== 'undefined') {
      const suivre = (): void => this.positionner();
      document.addEventListener('scroll', suivre, true);
      inject(DestroyRef).onDestroy(() => document.removeEventListener('scroll', suivre, true));
    }
  }

  readonly options = input.required<OptionRecherche<T>[]>();
  readonly placeholder = input('Rechercher…');
  readonly videMessage = input('Aucun résultat');
  readonly desactive = input(false);
  /** Mode ajout : le champ se vide après chaque choix. */
  readonly effacerApresChoix = input(false);

  readonly valeur = model<T | null>(null);
  readonly choisi = output<T>();

  readonly ouvert = signal(false);
  readonly position = signal<{
    haut: number | null;
    bas: number | null;
    gauche: number;
    largeur: number;
    hauteurMax: number;
  }>({
    haut: null,
    bas: null,
    gauche: 0,
    largeur: 0,
    hauteurMax: 280,
  });
  readonly recherche = signal('');
  readonly indexActif = signal(0);
  private readonly enSaisie = signal(false);

  private readonly filtrees = computed(() => {
    const terme = normaliserRecherche(this.recherche());
    const options = this.options();
    return terme === ''
      ? options
      : options.filter((o) =>
          normaliserRecherche(`${o.libelle} ${o.groupe ?? ''}`).includes(terme),
        );
  });

  readonly groupes = computed<GroupeAffiche<T>[]>(() => {
    const groupes = new Map<string | null, GroupeAffiche<T>>();
    this.filtrees().forEach((option, index) => {
      const cle = option.groupe ?? null;
      if (!groupes.has(cle)) {
        groupes.set(cle, { groupe: cle, options: [] });
      }
      groupes.get(cle)!.options.push({ option, index });
    });
    return [...groupes.values()];
  });

  readonly texteAffiche = computed(() => {
    if (this.enSaisie()) {
      return this.recherche();
    }
    const courante = this.valeur();
    return courante === null
      ? ''
      : (this.options().find((o) => o.valeur === courante)?.libelle ?? '');
  });

  ouvrir(): void {
    this.recherche.set('');
    this.enSaisie.set(true);
    this.indexActif.set(0);
    this.positionner(true);
    this.ouvert.set(true);
  }

  /**
   * Place la liste sous le champ, ou au-dessus quand la place manque en bas
   * de l'écran (champ en fin de page, clavier mobile ouvert).
   */
  positionner(force = false): void {
    if ((!force && !this.ouvert()) || typeof window === 'undefined') {
      return;
    }
    const champ = this.hote.nativeElement.querySelector('input')?.getBoundingClientRect();
    if (!champ) {
      return;
    }
    const marge = 8;
    const ecart = 4;
    const dessous = window.innerHeight - champ.bottom - marge;
    const dessus = champ.top - marge;
    const enHaut = dessous < 200 && dessus > dessous;
    this.position.set({
      haut: enHaut ? null : champ.bottom + ecart,
      bas: enHaut ? window.innerHeight - champ.top + ecart : null,
      gauche: champ.left,
      largeur: champ.width,
      hauteurMax: Math.max(120, Math.min(280, (enHaut ? dessus : dessous) - ecart)),
    });
  }

  fermer(): void {
    this.ouvert.set(false);
    this.enSaisie.set(false);
    this.recherche.set('');
  }

  saisir(texte: string): void {
    this.recherche.set(texte);
    this.enSaisie.set(true);
    this.indexActif.set(0);
    if (!this.ouvert()) {
      this.positionner(true);
    }
    this.ouvert.set(true);
  }

  choisir(option: OptionRecherche<T>): void {
    this.choisi.emit(option.valeur);
    this.valeur.set(this.effacerApresChoix() ? null : option.valeur);
    this.fermer();
  }

  clavier(event: KeyboardEvent): void {
    const total = this.filtrees().length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!this.ouvert()) {
          this.ouvrir();
          return;
        }
        this.indexActif.update((i) => (total === 0 ? 0 : (i + 1) % total));
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.indexActif.update((i) => (total === 0 ? 0 : (i - 1 + total) % total));
        break;
      case 'Enter': {
        const option = this.filtrees()[this.indexActif()];
        if (this.ouvert() && option) {
          event.preventDefault();
          this.choisir(option);
        }
        break;
      }
      case 'Escape':
        this.fermer();
        break;
    }
  }

  clicDocument(event: MouseEvent): void {
    if (this.ouvert() && !this.hote.nativeElement.contains(event.target as Node)) {
      this.fermer();
    }
  }
}
