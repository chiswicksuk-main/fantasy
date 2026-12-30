// Draws a finished season as one picture (1080 x 1640 PNG) to save or paste into Discord.
import { BRAND } from './brand.js';
import { Game } from './engine.js';
import { defs, shirt, scenes, LOOK } from './art.js';

const W = 1080, H = 1640;
const BIG = '"Dela Gothic One","Hiragino Sans","Noto Sans JP",sans-serif', TEXT = '"Zen Kaku Gothic New","Hiragino Sans","Noto Sans JP",sans-serif';
const COL = { W: '#ffe03d', D: '#ffffff', L: '#f5331d' };

// Turns one of the game's drawings into something a canvas can use.
function picture(svg, w, h, viewBox) {
  const own = svg.replace(/<svg [^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${viewBox}" font-family="sans-serif">${defs.match(/<defs>[\s\S]*<\/defs>/)[0]}`);
  return new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i); i.onerror = () => no(new Error('drawing failed'));
    i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(own);
  });
}

export async function seasonImage(r, label) {
  const pos = r.table.findIndex(t => t.id === r.club) + 1, [kanji, line, scene] = Game.verdict(r.s, pos), club = Game.club(r.club).name;
  const words = kanji + '無敗' + LOOK[r.club][3];
  await Promise.all([`40px "Dela Gothic One"`, `700 30px "Zen Kaku Gothic New"`, `900 30px "Zen Kaku Gothic New"`].flatMap(f => [document.fonts.load(f, 'Aé0'), document.fonts.load(f, words)])).catch(() => {});
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), x = c.getContext('2d');
  const text = (t, px, py, font, fill = '#fff', align = 'left', max) => { x.font = font; x.fillStyle = fill; x.textAlign = align; x.fillText(t, px, py, max); return Math.min(x.measureText(t).width, max || Infinity); };
  const box = (bx, by, w, h, rad, fill) => { x.fillStyle = fill; x.beginPath(); x.roundRect(bx, by, w, h, rad); x.fill(); };

  x.fillStyle = '#1a3be0'; x.fillRect(0, 0, W, H);
  x.drawImage(await picture(scenes[scene](), W, 346, '-75 0 750 240'), 0, 0);

  // verdict and record
  text(kanji, 48, 470, `104px ${BIG}`);
  text(club, W - 48, 412, `900 38px ${TEXT}`, '#fff', 'right', 520);
  text(label, W - 48, 460, `700 28px ${TEXT}`, '#d3dbff', 'right', 520);
  text(line, 48, 526, `700 30px ${TEXT}`, '#fff', 'left', W - 96);
  let rx = 48;
  for (const [n, t] of [[r.s.w, 'won'], [r.s.d, 'drawn'], [r.s.l, 'lost'], [r.s.pts, 'pts'], [Game.ord(pos), '']]) {
    rx += text(String(n), rx, 604, `58px ${BIG}`, t === 'pts' ? '#ffe03d' : '#fff') + 10;
    if (t) rx += text(t, rx, 604, `700 28px ${TEXT}`) + 30; else rx += 20;
  }

  // all 38 results, two rows of 19
  const gap = 6, s = (W - 96 - gap * 18) / 19;
  r.s.games.forEach((m, i) => {
    const gx = 48 + (i % 19) * (s + gap), gy = 634 + Math.floor(i / 19) * (s + gap);
    box(gx, gy, s, s, 8, COL[m.res]);
    text(`${m.f}-${m.g}`, gx + s / 2, gy + s / 2 + 7, `900 20px ${TEXT}`, m.res === 'L' ? '#fff' : '#0b1445', 'center', s - 4);
  });

  // pitch
  const py = 758, ph = 724, row = ph / 4;
  x.save(); x.beginPath(); x.roundRect(32, py, W - 64, ph, 24); x.clip();
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#12a150' : '#0f9147'; x.fillRect(32, py + (i * ph) / 8, W - 64, ph / 8 + 1); }
  x.restore(); x.strokeStyle = '#fff'; x.lineWidth = 5; x.beginPath(); x.roundRect(32, py, W - 64, ph, 24); x.stroke();
  const shirts = await Promise.all(r.xi.map(p => picture(shirt(p.k, p.r), 208, 194, '0 0 60 56')));
  ['FWD', 'MID', 'DEF', 'GK'].forEach((q, i) => {
    const ps = r.xi.map((p, k) => [p, shirts[k]]).filter(([p]) => p.q === q), step = (W - 90) / ps.length, top = py + i * row + 14;
    ps.forEach(([p, img], k) => {
      const cx = 45 + step * (k + 0.5), wide = Math.min(step - 10, 300);
      x.drawImage(img, cx - 52, top, 104, 97);
      x.font = `900 25px ${TEXT}`;
      const cut = p.n.lastIndexOf(' '), lines = x.measureText(p.n).width > wide && cut > 0 ? [p.n.slice(0, cut), p.n.slice(cut + 1)] : [p.n];
      lines.forEach((t, l) => text(t, cx, top + 124 + l * 27, `900 25px ${TEXT}`, '#fff', 'center', wide));
    });
  });

  // footer
  const first = r.s.games.find(m => m.res === 'L'), [star] = r.s.scorers;
  text(first ? `First defeat: MW${first.mw}, ${first.opp} (${first.home ? 'H' : 'A'}) ${first.f}-${first.g}` : 'Nobody beat this team', 48, 1532, `900 30px ${TEXT}`, '#fff', 'left', W - 96);
  text([star && `Top scorer: ${star[0]}, ${star[1]}`, `Goals ${r.s.gf}-${r.s.ga}`].filter(Boolean).join('  ·  '), 48, 1582, `700 27px ${TEXT}`, '#d3dbff', 'left', 640);
  text(BRAND.tag, W - 48, 1590, `42px ${BIG}`, '#ffe03d', 'right');
  return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('no image'))), 'image/png'));
}
