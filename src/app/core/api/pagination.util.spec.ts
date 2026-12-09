import { firstValueFrom, of } from 'rxjs';

import { toutesLesPages } from './pagination.util';

describe('toutesLesPages', () => {
  it('enchaîne les pages jusqu’à la dernière et les concatène', async () => {
    const pages = [[1, 2], [3, 4], [5]];
    const appels: number[] = [];

    const tout = await firstValueFrom(
      toutesLesPages((numero) => {
        appels.push(numero);
        return of({
          items: pages[numero - 1],
          pagination: { total: 5, par_page: 2, page_courante: numero, derniere_page: 3 },
        });
      }),
    );

    expect(tout).toEqual([1, 2, 3, 4, 5]);
    expect(appels).toEqual([1, 2, 3]);
  });

  it('s’arrête à une seule page', async () => {
    const tout = await firstValueFrom(
      toutesLesPages(() =>
        of({
          items: ['a'],
          pagination: { total: 1, par_page: 100, page_courante: 1, derniere_page: 1 },
        }),
      ),
    );

    expect(tout).toEqual(['a']);
  });
});
