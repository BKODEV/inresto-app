import { TestBed } from '@angular/core/testing';

import { PeriodeFiltre } from './periode-filtre';
import { ReportingFilter } from '../../../core/api/reporting/reporting.model';

/**
 * La liste affichait « Jour » à l'ouverture alors que le filtre émis était
 * « mois » : on lisait un chiffre mensuel en le croyant journalier, et choisir
 * « Jour » ne déclenchait rien puisqu'il paraissait déjà choisi.
 */
describe('PeriodeFiltre', () => {
  function creer() {
    const fixture = TestBed.createComponent(PeriodeFiltre);
    const emis: ReportingFilter[] = [];
    fixture.componentInstance.filterChange.subscribe((f) => emis.push(f));
    fixture.detectChanges();
    const select = fixture.nativeElement.querySelector('select') as HTMLSelectElement;

    return { fixture, emis, select };
  }

  it('affiche la période réellement émise', () => {
    const { emis, select } = creer();

    expect(emis.at(-1)?.periode).toBe('mois');
    expect(select.value).toBe('mois');
  });

  it('suit la période choisie', () => {
    const { fixture, emis, select } = creer();

    select.value = 'jour';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(emis.at(-1)?.periode).toBe('jour');
    expect(select.value).toBe('jour');
  });
});
