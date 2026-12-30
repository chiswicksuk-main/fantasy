// Every picture in the game is drawn here. No club badges, no real kits, no photos.
import { BRAND } from './brand.js';
import { LAND, INSET, SPOT } from './map.js';

// main colour, second colour, pattern, Japanese name, home town, what to eat there
export const LOOK = {
  KAS: ['#a8112a', '#14204a', 'solid', '鹿島アントラーズ', 'Kashima 鹿嶋', 'melon'],
  MIT: ['#1b3f9c', '#ffffff', 'sash', '水戸ホーリーホック', 'Mito 水戸', 'natto'],
  URA: ['#e3001b', '#111111', 'solid', '浦和レッズ', 'Saitama さいたま', 'Soka senbei'],
  CHI: ['#ffd900', '#00703c', 'half', 'ジェフユナイテッド千葉', 'Chiba 千葉', 'peanuts'],
  KSW: ['#ffe400', '#111111', 'band', '柏レイソル', 'Kashiwa 柏', 'Kashiwa turnips'],
  FCT: ['#1e4fa3', '#d8152f', 'stripes', 'FC東京', 'Chofu 調布', 'Jindaiji soba'],
  VER: ['#007a3d', '#ffffff', 'solid', '東京ヴェルディ', 'Chofu 調布', 'Jindaiji soba'],
  MAC: ['#0d2a63', '#c9a227', 'solid', '町田ゼルビア', 'Machida 町田', 'Musashino udon'],
  KAW: ['#23a7e0', '#111111', 'stripes', '川崎フロンターレ', 'Kawasaki 川崎', 'kuzumochi'],
  YFM: ['#0b3da0', '#e3001b', 'band', '横浜F・マリノス', 'Yokohama 横浜', 'shumai'],
  SHI: ['#f28c00', '#12305f', 'solid', '清水エスパルス', 'Shizuoka 静岡', 'Shizuoka oden'],
  NAG: ['#d8000f', '#f39800', 'stripes', '名古屋グランパス', 'Nagoya 名古屋', 'miso katsu'],
  KYO: ['#5b2a86', '#ffffff', 'solid', '京都サンガ', 'Kameoka 亀岡', 'Kyoto pickles'],
  GAM: ['#0a50b4', '#111111', 'stripes', 'ガンバ大阪', 'Suita 吹田', 'takoyaki'],
  CER: ['#e5177b', '#1a2350', 'stripes', 'セレッソ大阪', 'Osaka 大阪', 'okonomiyaki'],
  KOB: ['#8d0a2e', '#ffffff', 'band', 'ヴィッセル神戸', 'Kobe 神戸', 'Kobe beef'],
  OKA: ['#8a1a3c', '#14204a', 'half', 'ファジアーノ岡山', 'Okayama 岡山', 'white peaches'],
  HIR: ['#53308f', '#ffffff', 'solid', 'サンフレッチェ広島', 'Hiroshima 広島', 'oysters'],
  FUK: ['#14284f', '#b8c4d6', 'stripes', 'アビスパ福岡', 'Fukuoka 福岡', 'tonkotsu ramen'],
  NGS: ['#0b56a8', '#f08300', 'sash', 'V・ファーレン長崎', 'Nagasaki 長崎', 'champon'],
};
const range = n => Array.from({ length: n }, (_, i) => i);
const FONT = 'font-family="Dela Gothic One,Hiragino Sans,sans-serif"';

export const defs = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <clipPath id="sh"><path d="M20 4 8 10 0 24l10 6 4-5v29h32V25l4 5 10-6-8-14-12-6q-10 8-20 0z"/></clipPath>
  <clipPath id="ins"><circle cx="${INSET.x}" cy="${INSET.y}" r="${INSET.r}"/></clipPath>
  <pattern id="crowd" width="66" height="40" patternUnits="userSpaceOnUse">${[['#fff', 6, 8], ['#e3001b', 22, 8], ['#ffe03d', 38, 8], ['#23a7e0', 54, 8], ['#e5177b', 14, 24], ['#fff', 30, 24], ['#f28c00', 46, 24], ['#53308f', 62, 24]].map(([c, x, y]) => `<circle cx="${x}" cy="${y}" r="5.5" fill="${c}"/><path d="M${x - 7} ${y + 14}q7-10 14 0z" fill="${c}"/>`).join('')}</pattern></defs></svg>`;

export function shirt(id, text = '', cls = '') {
  const [a, b, pat] = LOOK[id] || ['#8894c8', '#fff', 'solid'];
  const over = { solid: `<path d="M20 4q10 8 20 0l2 3q-12 9-24 0z" fill="${b}"/>`, stripes: [18, 28, 38].map(x => `<rect x="${x}" y="0" width="5" height="56" fill="${b}"/>`).join(''), half: `<rect x="30" width="30" height="56" fill="${b}"/>`, band: `<rect y="22" width="60" height="9" fill="${b}"/>`, sash: `<path d="M12 6h10l28 48H38z" fill="${b}"/>` }[pat];
  return `<svg class="shirt ${cls}" viewBox="0 0 60 56" aria-hidden="true"><g clip-path="url(#sh)"><rect width="60" height="56" fill="${a}"/>${over}</g><path d="M20 4 8 10 0 24l10 6 4-5v29h32V25l4 5 10-6-8-14-12-6q-10 8-20 0z" fill="none" stroke="#fff" stroke-width="1.5"/>${text !== '' ? `<rect x="17" y="26" width="26" height="19" rx="5" fill="#fff"/><text x="30" y="41" text-anchor="middle" font-size="15" font-weight="900" fill="#0b1445">${text}</text>` : ''}</svg>`;
}

const machineParts = () => {
  const cs = ['#f5331d', '#36c5ff', '#e5177b', '#ff9d1c', '#1a3be0', '#53308f'];
  const at = [[92, 172], [130, 178], [170, 178], [208, 172], [110, 138], [150, 142], [190, 138], [128, 102], [170, 104], [150, 68]];
  return `<rect x="52" y="24" width="196" height="184" rx="34" fill="#cfd8ff"/><g class="balls">${at.map(([x, y], i) => `<g transform="rotate(${i * 47} ${x} ${y})"><circle cx="${x}" cy="${y}" r="20" fill="#fff"/><path d="M${x - 20} ${y}a20 20 0 0 1 40 0z" fill="${cs[i % 6]}"/></g>`).join('')}</g>
    <path d="M52 58a34 34 0 0 1 34-34h30L52 130z" fill="#fff" opacity=".45"/><rect x="40" y="200" width="220" height="150" rx="18" fill="#ffe03d"/><rect x="56" y="350" width="40" height="16" fill="#0b1445"/><rect x="204" y="350" width="40" height="16" fill="#0b1445"/>
    <circle cx="150" cy="258" r="34" fill="#fff"/><g class="crank"><rect x="116" y="249" width="68" height="18" rx="9" fill="#f5331d"/></g><rect x="112" y="308" width="76" height="34" rx="10" fill="#0b1445"/><text x="62" y="240" font-size="${42 / BRAND.machine.length}" fill="#0b1445" ${FONT}>${BRAND.machine}</text>`;
};
export const machine = () => `<svg class="machine" viewBox="30 14 240 356" role="img" aria-label="Gacha machine full of capsules">${machineParts()}</svg>`;

const flag = (x, y, id, s = 1, d = 0) => { const [a, b] = LOOK[id]; return `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-3" y="-4" width="6" height="150" fill="#fff"/><g class="flag" style="animation-delay:-${d}s"><path d="M3 0q35-18 70 0t70 0v80q-35 18-70 0t-70 0z" fill="${a}"/><path d="M3 28q35-18 70 0t70 0v24q-35 18-70 0t-70 0z" fill="${b}"/></g></g>`; };
const streamers = (n, h, seed = 1) => range(n).map(i => { const x = (i * 97 * seed) % 1200, c = ['#fff', '#ffe03d', '#f5331d', '#36c5ff'][i % 4]; return `<path d="M${x} -10q${i % 2 ? 50 : -50} ${h / 3} 0 ${h / 1.6}t${i % 3 ? 26 : -26} ${h / 3}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round"/>`; }).join('');
const fuji = (x, y, w) => `<path d="M${x - w} ${y + w * .62}Q${x - w * .35} ${y + w * .3} ${x - w * .13} ${y}h${w * .26}Q${x + w * .35} ${y + w * .3} ${x + w} ${y + w * .62}z" fill="#0f249b"/><path d="M${x - w * .13} ${y}h${w * .26}q${w * .08} ${w * .12} ${w * .17} ${w * .2}l-${w * .1}-${w * .03}-${w * .07} ${w * .08}-${w * .11}-${w * .08}-${w * .1} ${w * .09}-${w * .09}-${w * .08}-${w * .1} ${w * .03}q${w * .1}-${w * .1} ${w * .17}-${w * .21}z" fill="#fff"/>`;

export const hero = () => `<svg class="scene" viewBox="0 0 1200 560" preserveAspectRatio="xMidYMax slice" role="img" aria-label="Night match in Japan: Mount Fuji behind a packed stand of flags, with a gacha machine on the pitch">
  <rect width="1200" height="560" fill="#1a3be0"/>${fuji(850, 130, 330)}
  ${[1120].map(x => `<rect x="${x - 6}" y="120" width="12" height="220" fill="#dfe5ff"/><rect x="${x - 56}" y="70" width="112" height="58" rx="6" fill="#0b1445"/>${range(8).map(i => `<circle cx="${x - 39 + (i % 4) * 26}" cy="${86 + (i > 3 ? 26 : 0)}" r="9" fill="#fff8c9"/>`).join('')}`).join('')}
  <path d="M0 330q600-60 1200 0v130H0z" fill="#0b1445"/><path d="M0 346q600-60 1200 0v110H0z" fill="url(#crowd)"/>
  ${flag(60, 268, 'KAS', .62)}${flag(190, 262, 'GAM', .62, .5)}${flag(330, 256, 'SHI', .62, 1)}${flag(760, 214, 'KAW', .9, .3)}${flag(905, 230, 'CER', .8, .8)}${flag(1035, 236, 'VER', .75, 1.2)}
  <rect y="430" width="1200" height="34" fill="#fff"/>${[BRAND.chant, 'ALLEZ ALLEZ', '共に戦え', '38試合', BRAND.chant, '共に戦え'].map((t, i) => `<text x="${100 + i * 200}" y="455" text-anchor="middle" font-size="22" fill="${i % 2 ? '#0b1445' : '#f5331d'}" ${FONT}>${t}</text>`).join('')}
  <rect y="464" width="1200" height="96" fill="#12a150"/>${range(6).map(i => `<path d="M${i * 200} 464h100l-30 96h-100z" fill="#0f9147"/>`).join('')}
  <ellipse cx="600" cy="548" rx="100" ry="9" fill="#0b6e35"/><g transform="translate(495 290) scale(.7)">${machineParts()}</g></svg>`;

const rainy = range(46).map(i => `<path d="M${(i * 71) % 620} ${(i * 43) % 230}l-8 24" stroke="#9fb0ff" stroke-width="2.5"/>`).join('');
export const scenes = {
  plate: () => `<svg class="scene" viewBox="0 0 600 240" preserveAspectRatio="xMidYMid meet" role="img" aria-label="A silver plate lifted among streamers"><rect x="-900" width="2400" height="240" fill="#f5331d"/>${[-600, 0, 600].map(x => `<g transform="translate(${x}) scale(.5)">${streamers(16, 420, 1)}</g>`).join('')}<rect x="-900" y="184" width="2400" height="56" fill="#0b1445"/><rect x="-900" y="190" width="2400" height="50" fill="url(#crowd)"/>
    <path d="M205 240l40-110 24 8-22 102zM395 240l-40-110-24 8 22 102z" fill="#ffe03d"/><circle cx="300" cy="104" r="78" fill="#fff"/><circle cx="300" cy="104" r="68" fill="#c9d2e8"/><circle cx="300" cy="104" r="48" fill="#eef2ff"/><text x="300" y="120" text-anchor="middle" font-size="42" fill="#0b1445" ${FONT}>優勝</text></svg>`,
  food: () => `<svg class="scene" viewBox="0 0 600 240" preserveAspectRatio="xMidYMid meet" role="img" aria-label="A stadium food stall selling yakisoba and takoyaki"><rect x="-900" width="2400" height="240" fill="#0f249b"/>${range(40).map(i => `<path d="M${i * 60 - 900} 20h60v46q-30 22-60 0z" fill="${i % 2 ? '#fff' : '#f5331d'}"/>`).join('')}
    ${[70, 530].map((x, i) => `<path d="M${x} 74v14" stroke="#fff" stroke-width="3"/><ellipse cx="${x}" cy="124" rx="28" ry="36" fill="#f5331d"/><path d="M${x - 24} 106h48M${x - 28} 124h56M${x - 24} 142h48" stroke="#b81f0d" stroke-width="3"/><text x="${x}" y="133" text-anchor="middle" font-size="24" fill="#fff" ${FONT}>${i ? '祭' : '味'}</text>`).join('')}
    <rect x="-900" y="196" width="2400" height="44" fill="#ffe03d"/><path d="M130 150h160l-16 48H146z" fill="#fff"/><path d="M138 152q14-34 34-12 16-32 38-8 20-26 38 2 24-12 34 18z" fill="#a4581c"/><path d="M160 138q16 10 30-4M206 132q14 14 34 0" stroke="#f1c27a" stroke-width="5" fill="none"/><path d="M196 126l12 6M232 124l-10 8M250 136l12 4" stroke="#f5331d" stroke-width="6"/>
    <path d="M320 164h170l-12 34H332z" fill="#fff"/>${range(5).map(i => `<circle cx="${345 + i * 30}" cy="152" r="17" fill="#c8772a"/><path d="M${333 + i * 30} 147q12-14 24 0" stroke="#5a2b0c" stroke-width="7" fill="none"/><circle cx="${343 + i * 30}" cy="142" r="2.5" fill="#12a150"/>`).join('')}<path d="M400 142l44-54" stroke="#e9c48b" stroke-width="5"/></svg>`,
  rain: () => `<svg class="scene" viewBox="0 0 600 240" preserveAspectRatio="xMidYMid meet" role="img" aria-label="The last train home in the rain"><rect x="-900" width="2400" height="240" fill="#0b1445"/>${[-620, 0, 620].map(x => `<g transform="translate(${x})">${rainy}</g>`).join('')}<rect x="90" y="66" width="1500" height="120" rx="18" fill="#dfe5ff"/><rect x="90" y="142" width="1500" height="14" fill="#f28c00"/>${range(14).map(i => `<rect x="${170 + i * 96}" y="84" width="66" height="44" rx="6" fill="#ffe9a0"/>`).join('')}<circle cx="300" cy="110" r="12" fill="#0b1445"/><path d="M280 128q20-18 40 0z" fill="#f5331d"/><path d="M102 88h46v40h-46z" fill="#36508f"/><circle cx="112" cy="168" r="7" fill="#fff8c9"/>
    <rect x="-900" y="186" width="2400" height="54" fill="#4a578f"/><rect x="-900" y="194" width="2400" height="7" fill="#ffe03d"/><rect x="22" y="40" width="9" height="150" fill="#fff"/><rect x="-6" y="30" width="86" height="34" rx="5" fill="#fff"/><text x="37" y="55" text-anchor="middle" font-size="20" fill="#0b1445" ${FONT}>終電</text></svg>`,
};

const RES = { W: '#ffe03d', D: '#ffffff', L: '#f5331d' };
// Each club is a capsule: left half is your home game against them, right half the away trip.
export function map(clubs, mine, games = [], sel = '') {
  const { cx, cy, k, x, y, r } = INSET;
  return `<svg class="map" viewBox="60 60 930 620" role="group" aria-label="Map of J1 clubs">
    <path d="${LAND}" fill="#3f5cf0" stroke="#8fa2ff" stroke-width="1.5"/>
    <circle cx="${cx}" cy="${cy}" r="${r / k}" fill="none" stroke="#fff" stroke-width="2.5"/><path d="M${cx} ${cy + r / k}L${x - 40} ${y - r + 6}" stroke="#fff" stroke-width="2.5"/>
    <circle cx="${x}" cy="${y}" r="${r}" fill="#0f249b"/><g clip-path="url(#ins)"><path transform="translate(${x - cx * k} ${y - cy * k}) scale(${k})" d="${LAND}" fill="#3f5cf0" stroke="#8fa2ff" stroke-width=".5"/></g><circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#fff" stroke-width="3"/><text x="${x}" y="${y - r - 12}" text-anchor="middle" fill="#fff" font-size="22" font-weight="700">Greater Tokyo</text>
    ${clubs.map(c => {
      const [a, b] = SPOT[c.id], g = games.filter(m => m.id === c.id), h = g.find(m => m.home), w = g.find(m => !m.home), me = c.id === mine;
      const fill = m => (m ? RES[m.res] : games.length || mine ? '#0b1445' : LOOK[c.id][0]);
      return `<g class="dot ${sel === c.id ? 'sel' : ''}" data-a="dot" data-id="${c.id}" tabindex="0" role="button" aria-label="${c.name}"><circle cx="${a}" cy="${b}" r="26" fill="transparent"/>${me ? `<g transform="translate(${a - 21} ${b - 20}) scale(.7)">${shirt(c.id).replace('<svg ', '<svg width="60" height="56" ')}</g>` : `<path d="M${a} ${b - 14}a14 14 0 0 0 0 28z" fill="${fill(h)}"/><path d="M${a} ${b - 14}a14 14 0 0 1 0 28z" fill="${w ? fill(w) : games.length || mine ? '#0b1445' : LOOK[c.id][1]}"/><circle cx="${a}" cy="${b}" r="14" fill="none" stroke="#fff" stroke-width="2.5"/>`}</g>`;
    }).join('')}</svg>`;
}
