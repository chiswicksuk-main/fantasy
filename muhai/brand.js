// The same code runs two sites. gachaleven/ is the public one: the deploy step copies this folder's code into it.
export const OPEN = document.documentElement.dataset.game === 'open';
export const BRAND = OPEN
  ? { h1: 'Gachaleven', tag: 'GACHALEVEN', file: 'gachaleven', machine: 'ガチャ', chant: '夢の11人', lead: 'Gachaleven: eleven players out of a gacha machine. Draft your XI and get through 38 J1 games without losing.' }
  : { h1: '無敗', tag: '無敗 MUHAI', file: 'muhai', machine: '無敗', chant: '俺たちの無敗', lead: 'Muhai means unbeaten. Draft an XI from the gacha machine and get through 38 J1 games without losing.' };
