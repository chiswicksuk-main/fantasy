// Shared J.League scraping & parsing helpers for tools/sync-fixtures.mjs
// and tools/fetch-gw-stats.mjs. Zero external dependencies (Node 20+ fetch).

export const CLUB_BY_SLUG = {
  kashima: 'KAS',
  mito: 'MIT',
  urawa: 'URA',
  chiba: 'CHI',
  kashiwa: 'KSW',
  ftokyo: 'FCT',
  fctokyo: 'FCT',
  tokyov: 'VER',
  verdy: 'VER',
  machida: 'MAC',
  kawasakif: 'KAW',
  kawasaki: 'KAW',
  yokohamafm: 'YFM',
  shimizu: 'SHI',
  nagoya: 'NAG',
  kyoto: 'KYO',
  gosaka: 'GAM',
  gamba: 'GAM',
  cosaka: 'CER',
  cerezo: 'CER',
  kobe: 'KOB',
  okayama: 'OKA',
  hiroshima: 'HIR',
  fukuoka: 'FUK',
  nagasaki: 'NGS',
};

export const CLUB_BY_SHORT_JA = {
  '鹿島': 'KAS',
  '水戸': 'MIT',
  '浦和': 'URA',
  '千葉': 'CHI',
  '柏': 'KSW',
  'FC東京': 'FCT',
  'ＦＣ東京': 'FCT',
  '東京V': 'VER',
  '東京Ｖ': 'VER',
  '町田': 'MAC',
  '川崎F': 'KAW',
  '川崎Ｆ': 'KAW',
  '横浜FM': 'YFM',
  '横浜ＦＭ': 'YFM',
  '清水': 'SHI',
  '名古屋': 'NAG',
  '京都': 'KYO',
  'G大阪': 'GAM',
  'Ｇ大阪': 'GAM',
  'C大阪': 'CER',
  'Ｃ大阪': 'CER',
  '神戸': 'KOB',
  '岡山': 'OKA',
  '広島': 'HIR',
  '福岡': 'FUK',
  '長崎': 'NGS',
};

export function clubIdFromSlug(slug) {
  if (!slug) return null;
  const key = String(slug).toLowerCase().replace(/^\/club\//, '').replace(/\/.*$/, '').trim();
  return CLUB_BY_SLUG[key] || null;
}

export function clubIdFromShortJa(text) {
  if (!text) return null;
  return CLUB_BY_SHORT_JA[String(text).trim()] || null;
}

// Convert full-width digits/letters to ASCII.
export function toHalfWidth(str) {
  return String(str || '').replace(/[０-９Ａ-Ｚａ-ｚ]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

// Normalize a Japanese or English player name for fuzzy matching.
export function normName(str) {
  return toHalfWidth(str)
    .normalize('NFKC')
    .replace(/髙/g, '高')
    .replace(/﨑/g, '崎')
    .replace(/[邊邉]/g, '辺')
    .replace(/[齊齋]/g, '斉')
    .replace(/澤/g, '沢')
    .replace(/廣/g, '広')
    .toLowerCase()
    .replace(/[\s　・･·.'’`\-－―]/g, '');
}

// Fetch with simple retry and polite headers.
export async function fetchText(url, retries = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'J1FantasyBot/1.0 (+https://github.com/chiswicksuk-main/fantasy)',
          'Accept-Language': 'ja,en;q=0.8',
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 700 * attempt));
      }
    }
  }
  throw lastErr;
}

// Decode Next.js App Router RSC payload chunks embedded in jleague.jp HTML.
export function extractRscText(html) {
  const chunks = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try {
      chunks.push(JSON.parse(`"${m[1]}"`));
    } catch {
      // Ignore malformed chunk
    }
  }
  return chunks.join('');
}

// Extract a balanced JSON array/object starting at startIdx in str.
export function extractBalancedJson(str, startIdx) {
  const open = str[startIdx];
  const close = open === '[' ? ']' : open === '{' ? '}' : null;
  if (!close) return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = startIdx; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return str.slice(startIdx, i + 1);
    }
  }
  return null;
}

// Parse SFMS01 search HTML into structured 2026/27 J1 matches.
export function parseSfms01Fixtures(html) {
  const tbody = html.match(/<tbody>([\s\S]*?)<\/tbody>/);
  if (!tbody) throw new Error('Could not locate fixture table in SFMS01 response');
  const matches = [];
  for (const trMatch of tbody[1].matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const tr = trMatch[0];
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]);
    if (tds.length < 8) continue;

    const strip = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    const roundStr = toHalfWidth(strip(tds[2]));
    const gwMatch = roundStr.match(/第(\d+)節/);
    if (!gwMatch) continue;
    const gw = Number(gwMatch[1]);

    // Date e.g. "26/08/07(金)" or "未定"
    const dateStr = toHalfWidth(strip(tds[3]));
    const timeStr = toHalfWidth(strip(tds[4]));
    let kickoff = null;
    const dm = dateStr.match(/(\d{2})\/(\d{2})\/(\d{2})/);
    if (dm) {
      const yyyy = 2000 + Number(dm[1]);
      const mm = dm[2];
      const dd = dm[3];
      const tm = timeStr.match(/(\d{1,2}):(\d{2})/);
      const hhmm = tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : '14:00';
      kickoff = `${yyyy}-${mm}-${dd}T${hhmm}+09:00`;
    }

    const homeSlug = tds[5].match(/\/club\/([^/]+)\//)?.[1];
    const awaySlug = tds[7].match(/\/club\/([^/]+)\//)?.[1];
    const home = clubIdFromSlug(homeSlug) || clubIdFromShortJa(strip(tds[5]));
    const away = clubIdFromSlug(awaySlug) || clubIdFromShortJa(strip(tds[7]));
    if (!home || !away) continue;

    const scoreCell = tds[6];
    const cardId = scoreCell.match(/match_card_id=(\d+)/)?.[1] || null;
    const scoreText = toHalfWidth(strip(scoreCell));
    const sm = scoreText.match(/^(\d+)\s*[-–]\s*(\d+)$/);

    const entry = {
      gw,
      home,
      away,
      ...(kickoff ? { kickoff } : {}),
      status: sm ? 'played' : 'scheduled',
      ...(sm ? { homeScore: Number(sm[1]), awayScore: Number(sm[2]) } : {}),
      ...(cardId ? { matchCardId: cardId } : {}),
    };
    matches.push(entry);
  }
  return matches;
}

// Convert J.League event { period, time, extraTime } into an absolute match minute (1..90).
export function eventMinute(ev) {
  const period = String(ev.period || '');
  const t = Number(ev.time) || 0;
  if (period.includes('前半')) return Math.min(45, Math.max(1, t));
  if (period.includes('後半')) {
    if (t === 0) return 45; // Half-time substitution
    return Math.min(90, 45 + t);
  }
  return Math.min(90, Math.max(1, t));
}

// Parse a www.jleague.jp/match/j1/{year}/{id}/ HTML page into per-player match stats.
export function parseJleagueMatchPage(html) {
  const full = extractRscText(html);
  if (!full) throw new Error('Empty RSC payload on match page');

  // 1. Header: awayTeam, date, homeTeam, section
  const awayIdx = full.indexOf('"awayTeam":{"teamId":');
  if (awayIdx < 0) throw new Error('Could not find awayTeam metadata');
  const awayJson = extractBalancedJson(full, full.indexOf('{', awayIdx));
  const awayTeam = JSON.parse(awayJson);

  const homeIdx = full.indexOf('"homeTeam":{"teamId":', awayIdx);
  if (homeIdx < 0) throw new Error('Could not find homeTeam metadata');
  const homeJson = extractBalancedJson(full, full.indexOf('{', homeIdx));
  const homeTeam = JSON.parse(homeJson);

  const sectionMatch = full.slice(homeIdx, homeIdx + 1500).match(/"section":"([^"]+)"/);
  const sectionStr = toHalfWidth(sectionMatch ? sectionMatch[1] : '');
  const gwMatch = sectionStr.match(/第(\d+)節/);
  const gw = gwMatch ? Number(gwMatch[1]) : null;

  const homeClub = clubIdFromSlug(homeTeam.teamCode || homeTeam.code) || clubIdFromShortJa(homeTeam.nameS);
  const awayClub = clubIdFromSlug(awayTeam.teamCode || awayTeam.code) || clubIdFromShortJa(awayTeam.nameS);
  if (!homeClub || !awayClub) {
    throw new Error(`Unknown clubs: home=${homeTeam.code}/${homeTeam.nameS}, away=${awayTeam.code}/${awayTeam.nameS}`);
  }

  const homeScore = Number(homeTeam.score);
  const awayScore = Number(awayTeam.score);
  if (Number.isNaN(homeScore) || Number.isNaN(awayScore)) {
    return { played: false, gw, homeClub, awayClub };
  }

  // 2. Build full shirt-number lookup from lineup list items (starters + bench)
  // Pattern: m-lineup-list-item__position -> "GK 1", followed by m-lineup-list-item__name -> "谷 晃生"
  // Also use the structured "players":[...] arrays (first 2 are home/away starting XIs).
  const startingLists = [];
  let searchPos = 0;
  while (startingLists.length < 2) {
    const pIdx = full.indexOf('"players":[{"name":"', searchPos);
    if (pIdx < 0) break;
    const arrStr = extractBalancedJson(full, full.indexOf('[', pIdx));
    if (!arrStr) break;
    searchPos = pIdx + arrStr.length;
    try {
      const arr = JSON.parse(arrStr);
      if (arr.length === 11 && arr[0].position) startingLists.push(arr);
    } catch {
      // keep scanning
    }
  }
  if (startingLists.length < 2) {
    throw new Error(`Could not find starting lineups for ${homeClub} v ${awayClub}`);
  }

  // Map every player in lineup list items (name -> number + pos) per club/overall
  const numberByNormName = new Map();
  const posByNormName = new Map();
  for (const m of full.matchAll(/m-lineup-list-item__position"[^}]*"children":"([A-Z]+)\s+(\d+)"[\s\S]{0,450}?m-lineup-list-item__name"[^}]*"children":"([^"]+)"/g)) {
    const pos = m[1];
    const num = Number(m[2]);
    const name = m[3];
    numberByNormName.set(normName(name), num);
    posByNormName.set(normName(name), pos);
  }

  // Track players keyed by `${club}:${normName(name)}`
  const playersMap = new Map();
  const getOrCreate = (club, name, posRaw = '', num = null, jPlayerId = null) => {
    const key = `${club}:${normName(name)}`;
    let p = playersMap.get(key);
    const parsedNum = num ?? (posRaw.match(/\d+/) ? Number(posRaw.match(/\d+/)[0]) : null) ?? numberByNormName.get(normName(name)) ?? null;
    const parsedPos = (posRaw.match(/^(GK|DF|MF|FW)/)?.[1] || posByNormName.get(normName(name)) || '');
    if (!p) {
      p = {
        club,
        nameJa: name.replace(/\s+/g, ' ').trim(),
        number: parsedNum,
        posRaw: parsedPos,
        jPlayerId: jPlayerId || null,
        starter: false,
        subInMin: null,
        subOutMin: null,
        redMin: null,
        goals: 0,
        assists: 0,
        ownGoal: 0,
        yellow: 0,
        red: 0,
        saves: 0,
        pensMissed: 0,
        pensSaved: 0,
      };
      playersMap.set(key, p);
    } else {
      if (!p.number && parsedNum) p.number = parsedNum;
      if (!p.posRaw && parsedPos) p.posRaw = parsedPos;
      if (!p.jPlayerId && jPlayerId) p.jPlayerId = jPlayerId;
    }
    return p;
  };

  // Register starting XIs
  for (const [sideIdx, club] of [[0, homeClub], [1, awayClub]]) {
    for (const sp of startingLists[sideIdx]) {
      const p = getOrCreate(club, sp.name, sp.position, null, sp.legacyPlayerPhotoLookup?.playerId);
      p.starter = true;
    }
  }

  // 3. Parse events array (sub-in, sub-out, goal, yellow-card, red-card, yellow-yellow-red)
  const evIdx = full.indexOf('"events":[{"period":');
  const events = [];
  if (evIdx >= 0) {
    const evStr = extractBalancedJson(full, full.indexOf('[', evIdx));
    if (evStr) {
      try { events.push(...JSON.parse(evStr)); } catch {}
    }
  }

  // Track goal minutes per conceding side so we can calculate exact clean sheets
  const homeConcededMins = [];
  const awayConcededMins = [];

  // Process playerScoreList for own goals (authoritative flag)
  const ownGoalKeys = new Set();
  for (const [teamObj, scoringClub] of [[homeTeam, homeClub], [awayTeam, awayClub]]) {
    const concedingClub = scoringClub === homeClub ? awayClub : homeClub;
    for (const g of (teamObj.playerScoreList || [])) {
      const minNum = Math.min(90, parseInt(String(g.scoreTime || '90'), 10) || 90);
      if (concedingClub === homeClub) homeConcededMins.push(minNum);
      else awayConcededMins.push(minNum);

      if (g.ownGoal) {
        // Own goal player belongs to the conceding club
        const p = getOrCreate(concedingClub, g.name, '', null, g.href?.match(/\/player\/(\d+)/)?.[1]);
        p.ownGoal += 1;
        ownGoalKeys.add(`${concedingClub}:${normName(g.name)}:${minNum}`);
      }
    }
  }

  const yellowCounts = new Map();
  for (const ev of events) {
    const min = eventMinute(ev);
    const sides = [
      { club: homeClub, list: ev.homePlayers || [] },
      { club: awayClub, list: ev.awayPlayers || [] },
    ];
    for (const { club, list } of sides) {
      for (const ep of list) {
        // Skip coaches/staff
        if (ep.position && /^(監督|コーチ|スタッフ|トレーナー)/.test(ep.position)) continue;
        const p = getOrCreate(club, ep.name, ep.position || '', null, ep.legacyPlayerPhotoLookup?.playerId);
        const type = ep.eventType;
        if (type === 'sub-in') {
          p.subInMin = min;
        } else if (type === 'sub-out') {
          p.subOutMin = min;
        } else if (type === 'goal') {
          // Only credit a goal if not an own goal event
          if (!ownGoalKeys.has(`${club}:${normName(ep.name)}:${min}`)) {
            p.goals += 1;
          }
        } else if (type === 'own-goal') {
          if (!ownGoalKeys.has(`${club}:${normName(ep.name)}:${min}`)) {
            p.ownGoal += 1;
          }
        } else if (type === 'yellow-card') {
          const k = `${club}:${normName(ep.name)}`;
          yellowCounts.set(k, (yellowCounts.get(k) || 0) + 1);
          p.yellow += 1;
        } else if (type === 'red-card' || type === 'yellow-yellow-red') {
          p.red += 1;
          p.redMin = min;
        }
      }
    }
  }

  // Standard FPL rule: 2 yellows -> red counts as red (-3), not yellow+red (-4)
  for (const p of playersMap.values()) {
    if (p.yellow >= 2 && p.red > 0) {
      p.yellow = 0;
    } else if (p.yellow >= 2 && p.red === 0) {
      // Sometimes 2nd yellow isn't emitted as a separate red event
      p.yellow = 0;
      p.red = 1;
    }
  }

  // 4. Parse assists from play-by-play goal widgets
  // Note: goal widgets can appear twice (in summary & play-by-play tabs), so deduplicate by
  // comment text + assist player.
  const seenAssists = new Set();
  for (const m of full.matchAll(/"comment":"((?:[^"\\]|\\.)*)","assistPlayer":\{"name":"([^"]+)","photo":"([^"]*)","position":"([^"]*)"\}/g)) {
    const comment = m[1];
    const assistName = m[2];
    const photo = m[3];
    const posStr = m[4];
    const sig = `${comment}|${assistName}`;
    if (seenAssists.has(sig)) continue;
    seenAssists.add(sig);

    const slugFromPhoto = photo.match(/\/202\d\/([^/]+)\/player\//)?.[1];
    let club = clubIdFromSlug(slugFromPhoto);
    if (!club) {
      // Fallback: find which of the two teams has this player
      if (playersMap.has(`${homeClub}:${normName(assistName)}`)) club = homeClub;
      else if (playersMap.has(`${awayClub}:${normName(assistName)}`)) club = awayClub;
    }
    if (club) {
      const p = getOrCreate(club, assistName, posStr);
      p.assists += 1;
    }
  }

  // 5. Parse GK saves from o-team-comparison__stats-item ("セーブ数")
  const svIdx = full.indexOf('"セーブ数",{');
  let homeSaves = 0;
  let awaySaves = 0;
  if (svIdx >= 0) {
    const svBlock = full.slice(svIdx, svIdx + 1600);
    const hMatch = svBlock.match(/stats-points--home"[^}]*"children":\[(\d+)/);
    const aMatch = svBlock.match(/stats-points--away"[^}]*"children":\[(\d+)/);
    if (hMatch) homeSaves = Number(hMatch[1]);
    if (aMatch) awaySaves = Number(aMatch[1]);
  }

  // 6. Parse missed / saved penalties from play-by-play comments (deduped)
  const seenPkComments = new Set();
  const bodySlice = full.slice(Math.min(full.length, 300000));
  for (const m of bodySlice.matchAll(/"comment":"((?:[^"\\]|\\.)*ＰＫ(?:[^"\\]|\\.)*)"/g)) {
    const comment = m[1];
    if (seenPkComments.has(comment)) continue;
    seenPkComments.add(comment);

    // Missed/saved PK indicators in J.League Japanese play-by-play
    const isSaved = /ＰＫを.*(?:セーブ|防ぐ|止める|阻まれる|セーブされる)/.test(comment) ||
      /(?:ＰＫのキッカー|ペナルティキック).*?(?:セーブ|防ぐ|止める|阻まれる)/.test(comment);
    const isMissed = isSaved || /(?:ＰＫのキッカー|ＰＫを).*(?:枠外|外す|クロスバー|ポスト|失敗)/.test(comment);
    if (!isMissed) continue;

    // Identify kicker by matching player surnames in comment
    const kickerMatch = comment.match(/ＰＫのキッカーは([^。、はがをに]+)/);
    const kickerHint = kickerMatch ? normName(kickerMatch[1]) : '';
    let kicker = null;
    if (kickerHint) {
      for (const p of playersMap.values()) {
        if (!p.starter && p.subInMin === null) continue;
        const pNorm = normName(p.nameJa);
        const surname = normName(p.nameJa.split(/\s+/)[0]);
        if (pNorm === kickerHint || surname === kickerHint || pNorm.includes(kickerHint)) {
          kicker = p;
          break;
        }
      }
    }
    if (kicker) {
      kicker.pensMissed += 1;
      if (isSaved) {
        // Credit opponent's active GK
        const gkClub = kicker.club === homeClub ? awayClub : homeClub;
        const gk = [...playersMap.values()].find(x => x.club === gkClub && x.posRaw === 'GK' && (x.starter || x.subInMin !== null));
        if (gk) gk.pensSaved += 1;
      }
    }
  }

  // 7. Compute final minutes, clean sheets, and attribute GK saves
  const stats = [];
  for (const club of [homeClub, awayClub]) {
    const clubPlayers = [...playersMap.values()].filter(p => p.club === club);
    const concededMins = club === homeClub ? homeConcededMins : awayConcededMins;
    const teamSaves = club === homeClub ? homeSaves : awaySaves;

    const playedGks = [];
    for (const p of clubPlayers) {
      let startMin = null;
      let endMin = 90;
      if (p.starter) {
        startMin = 0;
        if (p.subOutMin !== null) endMin = p.subOutMin;
      } else if (p.subInMin !== null) {
        startMin = p.subInMin;
        if (p.subOutMin !== null && p.subOutMin >= p.subInMin) endMin = p.subOutMin;
      } else {
        continue; // Unused sub or non-playing
      }

      // Compute minutes (if subbed in at 90', still counts as 1 minute played!)
      const minutes = Math.max(1, Math.min(90, endMin - startMin));

      // Clean sheet: played >= 60 minutes AND 0 goals conceded while on pitch
      // (Note: per FPL rules, a sent-off player still loses CS if team concedes after red card.)
      const csEnd = p.subOutMin !== null ? p.subOutMin : 90;
      const concededWhileOn = concededMins.some(gm => gm > startMin && gm <= csEnd);
      const cleanSheet = minutes >= 60 && !concededWhileOn ? 1 : 0;

      const rec = {
        ...p,
        minutes,
        cleanSheet,
      };
      if (p.posRaw === 'GK') playedGks.push(rec);
      stats.push(rec);
    }

    // Attribute team saves to the GK who played most minutes
    if (teamSaves > 0 && playedGks.length > 0) {
      playedGks.sort((a, b) => b.minutes - a.minutes);
      playedGks[0].saves = teamSaves;
    }
  }

  return {
    played: true,
    gw,
    homeClub,
    awayClub,
    homeScore,
    awayScore,
    stats,
  };
}

// Match parsed match player stats against data/players.json entries.
export function buildPlayerMatcher(players) {
  const byClubNum = new Map();
  const byClubJa = new Map();
  const byClubEn = new Map();
  const byClubJaLoose = new Map();

  for (const p of players) {
    if (p.number != null) {
      byClubNum.set(`${p.club}:${p.number}`, p);
    }
    if (p.nameJa) {
      const k = `${p.club}:${normName(p.nameJa)}`;
      byClubJa.set(k, p);
      // Also index surname / katakana token for players registered under a single name
      const parts = toHalfWidth(p.nameJa).split(/[\s　・･]+/).filter(Boolean);
      for (const part of parts) {
        if (part.length >= 2) {
          const lk = `${p.club}:${normName(part)}`;
          if (!byClubJaLoose.has(lk)) byClubJaLoose.set(lk, []);
          byClubJaLoose.get(lk).push(p);
        }
      }
    }
    if (p.name) {
      byClubEn.set(`${p.club}:${normName(p.name)}`, p);
    }
  }

  return function matchPlayer(rec) {
    // 1. Exact club + Japanese name (most reliable across shirt-number swaps)
    const jaKey = `${rec.club}:${normName(rec.nameJa)}`;
    if (byClubJa.has(jaKey)) return byClubJa.get(jaKey);

    // 2. Exact club + shirt number
    if (rec.number != null) {
      const numKey = `${rec.club}:${rec.number}`;
      if (byClubNum.has(numKey)) return byClubNum.get(numKey);
    }

    // 3. Unique surname/mononym match within club
    const parts = toHalfWidth(rec.nameJa).split(/[\s　・･]+/).filter(Boolean);
    for (const part of parts) {
      if (part.length >= 2) {
        const hits = byClubJaLoose.get(`${rec.club}:${normName(part)}`);
        if (hits && hits.length === 1) return hits[0];
      }
    }

    return null;
  };
}
