import { TestBed } from '@angular/core/testing';

import {
  OptionRecherche,
  RechercheSelectComponent,
  normaliserRecherche,
} from './recherche-select.component';

const OPTIONS: OptionRecherche<number>[] = [
  { valeur: 1, libelle: 'Salade avocat', groupe: 'Entrées' },
  { valeur: 2, libelle: 'Côte de bœuf', groupe: 'Plats' },
  { valeur: 3, libelle: 'Poulet DG', groupe: 'Plats', detail: 'sans fiche' },
];

describe('RechercheSelectComponent', () => {
  function creer(effacerApresChoix = false) {
    const fixture = TestBed.createComponent(RechercheSelectComponent<number>);
    fixture.componentRef.setInput('options', OPTIONS);
    fixture.componentRef.setInput('effacerApresChoix', effacerApresChoix);
    fixture.detectChanges();
    return fixture;
  }

  function saisir(fixture: ReturnType<typeof creer>, texte: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    input.dispatchEvent(new Event('focus'));
    input.value = texte;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function libellesAffiches(fixture: ReturnType<typeof creer>): string[] {
    return [...fixture.nativeElement.querySelectorAll('.rs-libelle')].map((e: Element) =>
      e.textContent!.trim(),
    );
  }

  afterEach(() => TestBed.resetTestingModule());

  it('ignore accents, majuscules et ligatures', () => {
    expect(normaliserRecherche('  Côte de BŒUF ')).toBe('cote de boeuf');
  });

  it('filtre à la frappe, sans tenir compte des accents', () => {
    const fixture = creer();
    saisir(fixture, 'cote');

    expect(libellesAffiches(fixture)).toEqual(['Côte de bœuf']);
  });

  it('cherche aussi dans le groupe et affiche les intitulés de groupe', () => {
    const fixture = creer();
    saisir(fixture, 'plats');

    expect(libellesAffiches(fixture)).toEqual(['Côte de bœuf', 'Poulet DG']);
    expect(fixture.nativeElement.querySelector('.rs-groupe').textContent.trim()).toBe('Plats');
  });

  it('choisit au clavier et garde le libellé en mode sélection', () => {
    const fixture = creer();
    const choisis: number[] = [];
    fixture.componentInstance.choisi.subscribe((v) => choisis.push(v));
    saisir(fixture, '');

    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();

    expect(choisis).toEqual([2]);
    expect(fixture.componentInstance.valeur()).toBe(2);
    expect(input.value).toBe('Côte de bœuf');
    expect(fixture.nativeElement.querySelector('.rs-liste')).toBeNull();
  });

  it('se vide après le choix en mode ajout', () => {
    const fixture = creer(true);
    saisir(fixture, 'poulet');
    fixture.nativeElement.querySelector('.rs-option').click();
    fixture.detectChanges();

    expect(fixture.componentInstance.valeur()).toBeNull();
    expect(fixture.nativeElement.querySelector('input').value).toBe('');
  });

  it('annonce l’absence de résultat', () => {
    const fixture = creer();
    saisir(fixture, 'zzz');

    expect(fixture.nativeElement.querySelector('.rs-vide').textContent.trim()).toBe(
      'Aucun résultat',
    );
  });

  it('place la liste à l’écran sous le champ, hors de tout conteneur', () => {
    const fixture = creer();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    input.getBoundingClientRect = () => ({
      top: 100,
      bottom: 142,
      left: 30,
      width: 300,
      height: 42,
      right: 330,
      x: 30,
      y: 100,
      toJSON: () => ({}),
    });
    saisir(fixture, '');

    const liste: HTMLElement = fixture.nativeElement.querySelector('.rs-liste');
    expect(liste.style.top).toBe('146px');
    expect(liste.style.left).toBe('30px');
    expect(liste.style.width).toBe('300px');
  });

  it('ouvre la liste vers le haut quand la place manque en bas', () => {
    const fixture = creer();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    const bas = window.innerHeight - 20;
    input.getBoundingClientRect = () => ({
      top: bas - 42,
      bottom: bas,
      left: 0,
      width: 200,
      height: 42,
      right: 200,
      x: 0,
      y: bas - 42,
      toJSON: () => ({}),
    });
    saisir(fixture, '');

    const liste: HTMLElement = fixture.nativeElement.querySelector('.rs-liste');
    expect(liste.style.top).toBe('');
    expect(liste.style.bottom).toBe(`${20 + 42 + 4}px`);
  });
});
