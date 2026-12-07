#!/usr/bin/env node
// Verifies and updates tools/roster.csv against official 2026/27 club player
// pages on https://www.jleague.jp/club/{slug}/player/, preserving hand-tuned
// roles and existing IDs, then rebuilds data/players.json.
//
// Usage:
//   node tools/sync-roster.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchText, extractRscText, normName } from './jleague-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const CLUB_SLUGS = [
  ['KAS', 'kashima'],
  ['MIT', 'mito'],
  ['URA', 'urawa'],
  ['CHI', 'chiba'],
  ['KSW', 'kashiwa'],
  ['FCT', 'ftokyo'],
  ['VER', 'tokyov'],
  ['MAC', 'machida'],
  ['KAW', 'kawasakif'],
  ['YFM', 'yokohamafm'],
  ['SHI', 'shimizu'],
  ['NAG', 'nagoya'],
  ['KYO', 'kyoto'],
  ['GAM', 'gosaka'],
  ['CER', 'cosaka'],
  ['KOB', 'kobe'],
  ['OKA', 'okayama'],
  ['HIR', 'hiroshima'],
  ['FUK', 'fukuoka'],
  ['NGS', 'nagasaki'],
];

const POS_MAP = { GK: 'GK', DF: 'DEF', MF: 'MID', FW: 'FWD' };

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(v => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(v => v.trim() !== '')) rows.push(row);
  const header = rows.shift().map(h => h.trim());
  return { header, rows: rows.map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()]))) };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[,"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Format official J.League English name ("SUZUKI Yuma" -> "Yuma Suzuki", "JACKSON IRVINE" -> "Jackson Irvine").
function formatEnName(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const titleWord = w => w.split('-').map(part =>
    part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part
  ).join('-');
  const tokens = s.split(/\s+/);
  if (tokens.length === 1) return titleWord(tokens[0]);
  // J.League convention: Japanese/Korean/Chinese names are "SURNAME Given" (first token ALL CAPS, second Mixed Case),
  // whereas Western/Brazilian names are ALL CAPS ("JACKSON IRVINE" or "LUCAS FERNANDES").
  const allUpper = tokens.every(t => t === t.toUpperCase());
  if (allUpper) return tokens.map(titleWord).join(' ');
  const firstUpper = tokens[0] === tokens[0].toUpperCase() && /[A-Z]/.test(tokens[0]);
  const restMixed = tokens.slice(1).some(t => /[a-z]/.test(t));
  if (firstUpper && restMixed) {
    // Keep Korean/Chinese surname-first order for common surnames? Match existing roster.csv style ("Yuma Suzuki" for JP, "Kim Tae-hyeon" for KR)
    const surname = titleWord(tokens[0]);
    const given = tokens.slice(1).join(' ');
    if (/^(Kim|Lee|Park|Cha|Oh|Eom|Yun|Na|Ko|Song|Jung|Choi|Cho|Han|Jeon|Seo|Shin|Kwon|Yoon|Jang|Lim|Kang|Bae|Baek|Yang|Hwang)$/.test(surname)) {
      return `${surname} ${given}`;
    }
    return `${given} ${surname}`;
  }
  return tokens.map(titleWord).join(' ');
}

function parseClubPlayers(html) {
  const full = extractRscText(html);
  const seen = new Map();
  const re = /"playerId":"(\d+)"[^}]*?"playerName":"([^"]+)"[^}]*?"playerNameEn":"([^"]*)"[^}]*?"uniformNo":"?(\d+)"?[^}]*?"position":"(GK|DF|MF|FW)"/g;
  for (const m of full.matchAll(re)) {
    const [, jId, nameJa, nameEn, numStr, posRaw] = m;
    const number = Number(numStr);
    if (!seen.has(jId)) {
      seen.set(jId, {
        jId,
        nameJa: nameJa.replace(/\s+/g, '').trim(),
        nameEn: formatEnName(nameEn),
        number,
        position: POS_MAP[posRaw] || 'MID',
      });
    }
  }
  return [...seen.values()];
}

async function main() {
  const rosterPath = join(root, 'tools', 'roster.csv');
  const { header, rows } = parseCsv(readFileSync(rosterPath, 'utf8'));

  const byClubJa = new Map();
  const byClubNum = new Map();
  for (const r of rows) {
    if (r.nameJa) byClubJa.set(`${r.club}:${normName(r.nameJa)}`, r);
    if (r.number) byClubNum.set(`${r.club}:${r.number}`, r);
  }

  let verifiedCount = 0;
  let addedCount = 0;
  let updatedPosCount = 0;
  const officialTotal = [];

  for (const [clubId, slug] of CLUB_SLUGS) {
    const url = `https://www.jleague.jp/club/${slug}/player/`;
    const html = await fetchText(url);
    const official = parseClubPlayers(html);
    officialTotal.push({ clubId, count: official.length });
    console.log(`${clubId} (${slug}): ${official.length} official registered players`);

    for (const op of official) {
      const jaKey = `${clubId}:${normName(op.nameJa)}`;
      const numKey = `${clubId}:${op.number}`;
      let existing = byClubJa.get(jaKey);
      if (!existing && byClubNum.has(numKey)) {
        const cand = byClubNum.get(numKey);
        // Only treat shirt-number match as same player if position matches or name is close
        if (cand.position === op.position && normName(cand.nameJa).slice(0, 2) === normName(op.nameJa).slice(0, 2)) {
          existing = cand;
        }
      }

      if (existing) {
        if (existing.verified !== '1') {
          existing.verified = '1';
          if (existing.note && /only in|not on official|missing from official|fan-site|wikipedia|not confirmed/i.test(existing.note)) {
            existing.note = '';
          }
          verifiedCount++;
        }
        if (existing.position !== op.position) {
          existing.position = op.position;
          updatedPosCount++;
        }
        if (!existing.number && op.number && !byClubNum.has(numKey)) {
          existing.number = String(op.number);
          byClubNum.set(numKey, existing);
        }
      } else {
        // Check if another player in this club already occupies that shirt number in roster.csv
        let numField = String(op.number);
        if (byClubNum.has(numKey)) {
          // Existing stale player had that shirt number; clear stale player's number if unverified so official player gets it
          const occupant = byClubNum.get(numKey);
          if (occupant.verified !== '1') {
            occupant.number = '';
            occupant.note = occupant.note || 'Replaced by newer shirt number holder';
            byClubNum.delete(numKey);
          } else {
            numField = '';
          }
        }
        const newRow = {
          club: clubId,
          number: numField,
          name: op.nameEn || op.nameJa,
          nameJa: op.nameJa,
          position: op.position,
          role: 'solid',
          verified: '1',
          note: '',
        };
        rows.push(newRow);
        byClubJa.set(jaKey, newRow);
        if (numField) byClubNum.set(numKey, newRow);
        addedCount++;
      }
    }
  }

  // Sort rows by club order, position order, then shirt number
  const clubOrder = Object.fromEntries(CLUB_SLUGS.map(([id], i) => [id, i]));
  const posOrder = { GK: 0, DEF: 1, MID: 2, FWD: 3 };
  rows.sort((a, b) =>
    (clubOrder[a.club] ?? 99) - (clubOrder[b.club] ?? 99) ||
    (posOrder[a.position] ?? 9) - (posOrder[b.position] ?? 9) ||
    (Number(a.number) || 999) - (Number(b.number) || 999) ||
    a.name.localeCompare(b.name)
  );

  const outLines = [header.join(',')];
  for (const r of rows) {
    outLines.push(header.map(h => csvCell(r[h])).join(','));
  }
  writeFileSync(rosterPath, outLines.join('\n') + '\n');
  console.log(`\nUpdated tools/roster.csv: +${addedCount} added, ${verifiedCount} newly verified, ${updatedPosCount} position updates.`);

  execFileSync(process.execPath, [join(root, 'tools', 'build-players.mjs')], { stdio: 'inherit' });
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
