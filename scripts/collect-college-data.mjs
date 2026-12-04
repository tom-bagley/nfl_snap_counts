import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { INCLUDED_CONFERENCES, validateCollegeCoverage } from './lib/college-coverage.mjs';

const OURLADS_INDEX = 'https://secure.ourlads.com/ncaa-football-depth-charts/default.aspx';
const OURLADS_ROOT = 'https://secure.ourlads.com/ncaa-football-depth-charts/';
const ON3_API = 'https://api.on3.com/public/rdb/v1';
const FOOTBALL_SPORT_KEY = 1;
const ON3_NAME_ALIASES = {
  'North Carolina State': 'NC State',
  'Central Florida': 'UCF',
  'Florida International': 'FIU',
  'Middle Tennessee': 'Middle Tennessee State',
  'Miami (Ohio)': 'Miami (OH)',
  Mississippi: 'Ole Miss',
  'Missouri State': 'Missouri State',
  'Sam Houston': 'Sam Houston State',
  'South Florida': 'USF',
};
const MANUAL_ON3_KEYS = { Arizona: 3376 };

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const year = Number.parseInt(process.argv[2] ?? new Date().getFullYear(), 10);
if (!Number.isInteger(year) || year < 2020 || year > 2035) {
  throw new Error('Pass a college season between 2020 and 2035, for example: npm run collect:college-data -- 2026');
}
const outputDir = path.join(rootDir, 'data', 'source', 'college');
const outputPath = path.join(outputDir, `${year}.json`);
const historyCache = new Map();
try {
  const previous = JSON.parse(await readFile(outputPath, 'utf8'));
  previous.teams?.forEach((team) => team.players?.forEach((player) => {
    if (player.schoolHistoryVerified && player.schoolHistory?.length) {
      historyCache.set(String(player.id), {
        personSportKey: player.personSportKey ?? null,
        schoolHistory: player.schoolHistory,
      });
    }
  }));
} catch (caught) {
  if (caught.code !== 'ENOENT') throw caught;
}

function cleanText(value) {
  return String(value ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeName(name) {
  let normalized = cleanText(name);
  if (normalized.includes(',')) {
    const [lastName, ...firstName] = normalized.split(',');
    normalized = `${firstName.join(' ').trim()} ${lastName.trim()}`;
  }
  return normalized
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(jr|sr|ii|iii|iv|v)\.?\b/gi, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function displayName(name) {
  const value = cleanText(name);
  if (!value.includes(',')) return value;
  const [lastName, ...firstName] = value.split(',');
  return `${firstName.join(' ').trim()} ${lastName.trim()}`;
}

function cleanDepthPlayer(value) {
  const raw = cleanText(value);
  const suffix = raw.match(/\s+((?:RS\s+)?(?:FR|SO|JR|SR|GR)(?:\/TR)?)$/i);
  return {
    name: suffix ? cleanText(raw.slice(0, suffix.index)) : raw,
    classRank: suffix?.[1]?.toUpperCase() ?? '',
    isTransfer: /\/TR$/i.test(suffix?.[1] ?? ''),
  };
}

async function fetchText(url, label) {
  const response = await fetch(url, {
    headers: {
      accept: 'text/html,application/xhtml+xml',
      'user-agent': 'Mozilla/5.0 (compatible; Snap-Atlas/2.0; college-data-collector)',
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`${label} failed with status ${response.status}.`);
  return response.text();
}

async function fetchJson(url, label, attempt = 0) {
  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
      'user-agent': 'Mozilla/5.0 (compatible; Snap-Atlas/2.0; college-data-collector)',
    },
  });
  if ((response.status === 429 || response.status >= 500) && attempt < 3) {
    await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    return fetchJson(url, label, attempt + 1);
  }
  if (!response.ok) throw new Error(`${label} failed with status ${response.status}.`);
  return response.json();
}

async function mapLimit(items, limit, worker) {
  const output = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return output;
}

function parseOurladsIndex(html) {
  const $ = load(html);
  const title = cleanText($('h1').first().text() || $('title').text());
  const pageYear = Number.parseInt(title.match(/\b(20\d{2})\b/)?.[1] ?? '', 10);
  if (pageYear !== year) throw new Error(`Ourlads is publishing ${pageYear || 'an unknown season'}, not ${year}.`);

  const teams = [];
  $('h3.ncaa-dc-mm-div-title').each((_, heading) => {
    const sourceConference = cleanText($(heading).text());
    const conference = INCLUDED_CONFERENCES.get(sourceConference);
    if (!conference) return;

    $(heading).nextUntil('h3').find('.ncaa-tm-body').each((__, card) => {
      const name = cleanText($(card).find('.ncaa-tm-school').text());
      const link = $(card).find('a[href*="depth-chart.aspx"]').first().attr('href');
      if (!name || !link) return;

      const url = new URL(link, OURLADS_ROOT);
      teams.push({
        key: url.searchParams.get('s'),
        name,
        conference,
        depthChartUrl: url.href,
      });
    });
  });

  validateCollegeCoverage(teams);
  return teams;
}

function parseDepthChart(html, teamName) {
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length < 2) throw new Error(`${teamName} did not contain offense and defense tables.`);

  const parseUnit = (table) => {
    const unit = {};
    $(table).find('tr').slice(1).each((_, row) => {
      const cells = $(row).find('th, td').map((__, cell) => cleanText($(cell).text())).get();
      const position = cells[0];
      if (!position || position === 'INJ') return;
      const players = [];
      for (let index = 1; index < cells.length - 1; index += 2) {
        const number = cells[index];
        const parsed = cleanDepthPlayer(cells[index + 1]);
        if (!parsed.name) continue;
        players.push({
          num: number,
          name: displayName(parsed.name),
          normalizedName: normalizeName(parsed.name),
          classRank: parsed.classRank,
          isTransfer: parsed.isTransfer,
          playerId: null,
        });
      }
      if (players.length) unit[position] = players;
    });
    return unit;
  };

  const depthCharts = { offense: parseUnit(tables[0]), defense: parseUnit(tables[1]) };
  if (Object.keys(depthCharts.offense).length < 8 || Object.keys(depthCharts.defense).length < 8) {
    throw new Error(`${teamName} produced an incomplete depth chart.`);
  }
  return depthCharts;
}

function compactRating(rating) {
  if (!rating || (!Number.isFinite(rating.rating) && !Number.isFinite(rating.stars))) return null;
  return {
    rating: rating.rating ?? null,
    stars: rating.stars ?? null,
    nationalRank: rating.nationalRank ?? null,
    positionRank: rating.positionRank ?? null,
    stateRank: rating.stateRank ?? null,
    position: rating.positionAbbr ?? null,
    state: rating.stateAbbr ?? null,
    year: rating.year ?? year,
    industryRating: rating.consensusRating ?? null,
    industryStars: rating.consensusStars ?? null,
    industryNationalRank: rating.consensusNationalRank ?? null,
    industryPositionRank: rating.consensusPositionRank ?? null,
    industryStateRank: rating.consensusStateRank ?? null,
  };
}

function compactRosterPlayer(item) {
  const player = item.player ?? {};
  return {
    id: String(player.key ?? item.psoKey),
    name: cleanText(player.fullName || `${player.firstName ?? ''} ${player.lastName ?? ''}`),
    normalizedName: normalizeName(player.fullName || `${player.firstName ?? ''} ${player.lastName ?? ''}`),
    slug: player.slug ?? null,
    jerseyNumber: player.jerseyNumber ?? null,
    position: player.position?.abbr ?? player.position?.name ?? null,
    classRank: player.classRank ?? null,
    height: player.height ?? null,
    weight: player.weight ?? null,
    hometown: cleanText(player.hometown?.name ?? player.homeTownName ?? ''),
    highSchool: cleanText(player.highSchoolName ?? player.highSchool?.name ?? ''),
    recruiting: compactRating(item.rating),
    currentAbility: compactRating(item.rosterRating),
    transfer: null,
    schoolHistory: [],
    schoolHistoryVerified: false,
    personSportKey: null,
  };
}

function depthChartRoster(depthCharts, sourceTeam, on3Players) {
  const on3ByName = new Map(on3Players.map((player) => [player.normalizedName, player]));
  const players = new Map();
  for (const unit of ['offense', 'defense']) {
    Object.entries(depthCharts[unit]).forEach(([position, depthPlayers]) => depthPlayers.forEach((depthPlayer) => {
      if (players.has(depthPlayer.normalizedName)) return;
      const on3Player = on3ByName.get(depthPlayer.normalizedName);
      players.set(depthPlayer.normalizedName, on3Player ?? {
        id: `${sourceTeam.key}:${depthPlayer.normalizedName}`,
        name: depthPlayer.name,
        normalizedName: depthPlayer.normalizedName,
        slug: null,
        jerseyNumber: depthPlayer.num || null,
        position,
        classRank: depthPlayer.classRank || null,
        height: null,
        weight: null,
        hometown: '',
        highSchool: '',
        recruiting: null,
        currentAbility: null,
        transfer: null,
        schoolHistory: [],
        schoolHistoryVerified: false,
        personSportKey: null,
        on3Unavailable: true,
      });
    }));
  }
  return [...players.values()];
}

function committedOrganization(item) {
  return item.commitStatus?.committedOrganization ?? item.interestStatus?.committedOrganization;
}

function compactTransfer(item, organizationKey) {
  const committed = committedOrganization(item);
  if (Number(committed?.key) !== Number(organizationKey)) return null;
  const rating = compactRating(item.transferRating ?? item.rosterRating);
  if (!rating) return null;
  return {
    ...rating,
    fromTeam: cleanText(item.lastTeam?.name ?? item.lastTeam?.fullName ?? ''),
    toTeam: cleanText(committed?.name ?? committed?.fullName ?? ''),
    portalYear: year,
  };
}

function compactSchoolHistory(item, organizationKey, currentTeam) {
  const committed = committedOrganization(item);
  if (Number(committed?.key) !== Number(organizationKey)) return [];

  const history = (item.organizationHistory ?? []).map((entry) => {
    const team = entry.team ?? {};
    const startYear = Number(entry.startYear);
    const endYear = Number(entry.latestYear ?? entry.startYear);
    if (!team.key || !Number.isInteger(startYear) || !Number.isInteger(endYear)) return null;
    return {
      organizationKey: Number(team.key),
      team: cleanText(team.name ?? team.fullName),
      abbreviation: cleanText(team.abbreviation ?? ''),
      primary: team.primaryColor ?? null,
      startYear,
      endYear,
    };
  }).filter(Boolean);

  const currentEntry = history.find((entry) => entry.organizationKey === Number(organizationKey) && entry.endYear >= year);
  if (!currentEntry) {
    history.push({
      organizationKey: Number(organizationKey),
      team: currentTeam.name,
      abbreviation: currentTeam.abbreviation,
      primary: currentTeam.primary,
      startYear: year,
      endYear: year,
    });
  }
  return history.sort((left, right) => right.endYear - left.endYear || right.startYear - left.startYear);
}

function inferredCollegeStart(player) {
  if (Number.isInteger(player.recruiting?.year)) {
    return Math.max(year - 6, Math.min(year, player.recruiting.year));
  }
  const classRank = String(player.classRank ?? '').toLowerCase();
  if (classRank.includes('graduate')) return year - 4;
  if (classRank.includes('senior')) return year - 3;
  if (classRank.includes('junior')) return year - 2;
  if (classRank.includes('sophomore')) return year - 1;
  return year;
}

function compactVerifiedSchoolHistory(response) {
  return (response.organizations ?? []).map((entry) => {
    const organization = entry.organization ?? {};
    const startYear = Number(entry.expMin);
    const endYear = Number(entry.expMax ?? entry.expMin);
    if ((organization.orgType ?? organization.orgTypeEnum) !== 'College') return null;
    if (!organization.key || !Number.isInteger(startYear) || !Number.isInteger(endYear)) return null;
    return {
      organizationKey: Number(organization.key),
      team: cleanText(organization.name ?? organization.fullName),
      abbreviation: cleanText(organization.abbreviation ?? ''),
      primary: organization.primaryColor ?? null,
      startYear,
      endYear,
    };
  }).filter(Boolean).sort((left, right) => right.endYear - left.endYear || right.startYear - left.startYear);
}

function matchPlayers(depthCharts, players) {
  const exact = new Map(players.map((player) => [player.normalizedName, player]));
  const abbreviated = new Map();
  players.forEach((player) => {
    const parts = player.normalizedName.split(' ');
    const key = `${parts[0]?.[0] ?? ''}|${parts.at(-1) ?? ''}`;
    if (!abbreviated.has(key)) abbreviated.set(key, []);
    abbreviated.get(key).push(player);
  });

  let slots = 0;
  let matched = 0;
  for (const unit of ['offense', 'defense']) {
    Object.values(depthCharts[unit]).forEach((positionPlayers) => {
      positionPlayers.forEach((depthPlayer) => {
        slots += 1;
        let rosterPlayer = exact.get(depthPlayer.normalizedName);
        if (!rosterPlayer) {
          const parts = depthPlayer.normalizedName.split(' ');
          const choices = abbreviated.get(`${parts[0]?.[0] ?? ''}|${parts.at(-1) ?? ''}`) ?? [];
          if (choices.length === 1) [rosterPlayer] = choices;
        }
        if (rosterPlayer) {
          depthPlayer.playerId = rosterPlayer.id;
          matched += 1;
        }
      });
    });
  }
  return { slots, matched };
}

async function refreshDepthChartsOnly() {
  const previous = JSON.parse(await readFile(outputPath, 'utf8'));
  if (previous.metadata?.season !== year) throw new Error('The saved college snapshot has the wrong season.');
  validateCollegeCoverage(previous.teams);
  const sourceTeams = parseOurladsIndex(await fetchText(OURLADS_INDEX, 'Ourlads college index'));
  const sourceByKey = new Map(sourceTeams.map((team) => [team.key, team]));
  if (sourceByKey.size !== previous.teams.length ||
      previous.teams.some((team) => !sourceByKey.has(team.key))) {
    throw new Error('Ourlads team keys do not match the saved snapshot; run the full collector after reviewing the team changes.');
  }

  let changedTeams = 0;
  let completed = 0;
  const teams = await mapLimit(previous.teams, 3, async (team) => {
    const sourceTeam = sourceByKey.get(team.key);
    const html = await fetchText(sourceTeam.depthChartUrl, team.name + ' Ourlads depth chart');
    const depthCharts = parseDepthChart(html, team.name);
    const match = matchPlayers(depthCharts, team.players);
    if (team.match?.slots && match.slots < team.match.slots * 0.6) {
      throw new Error(team.name + ' depth chart lost over 40% of its slots.');
    }
    const same = JSON.stringify(depthCharts) === JSON.stringify(team.depthCharts);
    if (!same) changedTeams += 1;
    completed += 1;
    if (completed % 25 === 0 || completed === sourceTeams.length) {
      console.log('Collected ' + completed + '/' + sourceTeams.length + ' college depth charts.');
    }
    return same ? team : { ...team, depthCharts, match };
  });
  if (!changedTeams) {
    console.log('All ' + teams.length + ' college depth charts are unchanged.');
    return;
  }

  const depthSlotCount = teams.reduce((sum, team) => sum + team.match.slots, 0);
  const matchedDepthSlots = teams.reduce((sum, team) => sum + team.match.matched, 0);
  if (!depthSlotCount || matchedDepthSlots / depthSlotCount < 0.65) {
    throw new Error('Too few refreshed depth-chart slots match the saved rosters.');
  }
  const transferPlayers = new Map();
  for (const team of teams) {
    const byId = new Map(team.players.map((player) => [player.id, player]));
    for (const slot of Object.values(team.depthCharts).flatMap((unit) => Object.values(unit).flat())) {
      const player = slot.isTransfer && byId.get(slot.playerId);
      if (player) transferPlayers.set(player.id, player);
    }
  }
  const output = {
    ...previous,
    metadata: {
      ...previous.metadata,
      generatedAt: new Date().toISOString(),
      depthSlotCount,
      matchedDepthSlots,
      transferPlayerCount: transferPlayers.size,
      verifiedTransferHistoryCount: [...transferPlayers.values()].filter(
        (player) => !player.on3Unavailable && player.schoolHistoryVerified,
      ).length,
    },
    teams,
  };
  const temporaryPath = outputPath + '.' + process.pid + '.tmp';
  await writeFile(temporaryPath, JSON.stringify(output, null, 2) + '\n');
  await rename(temporaryPath, outputPath);
  console.log('Updated ' + changedTeams + ' of ' + teams.length + ' college depth charts; saved rosters and ratings unchanged.');
}

if (process.argv.includes('--depth-charts-only')) {
  await refreshDepthChartsOnly();
} else {
const indexHtml = await fetchText(OURLADS_INDEX, 'Ourlads college index');
const sourceTeams = parseOurladsIndex(indexHtml);
const on3TeamResponse = await fetchJson(`${ON3_API}/filters/teams?sportKey=${FOOTBALL_SPORT_KEY}&year=${year}`, 'On3 team list');
const on3Teams = Array.isArray(on3TeamResponse) ? on3TeamResponse : on3TeamResponse.list ?? on3TeamResponse.options ?? [];
const on3ByName = new Map(on3Teams.map((team) => [cleanText(team.orgName ?? team.name), team]));

let completed = 0;
const teams = await mapLimit(sourceTeams, 4, async (sourceTeam) => {
  const on3Name = ON3_NAME_ALIASES[sourceTeam.name] ?? sourceTeam.name;
  const on3Team = on3ByName.get(on3Name) ?? { orgKey: MANUAL_ON3_KEYS[sourceTeam.name] };
  const organizationKey = on3Team?.orgKey ?? on3Team?.key;
  if (!organizationKey) throw new Error(`Could not match ${sourceTeam.name} to an On3 organization.`);

  const [depthHtml, rosterResponse] = await Promise.all([
    fetchText(sourceTeam.depthChartUrl, `${sourceTeam.name} Ourlads depth chart`),
    fetchJson(`${ON3_API}/organizations/${organizationKey}/roster?sportKey=${FOOTBALL_SPORT_KEY}&year=${year}`, `${sourceTeam.name} On3 roster`),
  ]);
  const depthCharts = parseDepthChart(depthHtml, sourceTeam.name);
  const on3Players = (rosterResponse.list ?? []).map(compactRosterPlayer).filter((player) => player.id && player.name);
  const org = rosterResponse.relatedModel?.orgResponse ?? rosterResponse.relatedModel?.org ?? {};
  const currentTeam = {
    name: sourceTeam.name,
    abbreviation: cleanText(org.abbreviation ?? on3Team.abbreviation ?? sourceTeam.key.slice(0, 4)).toUpperCase(),
    primary: org.primaryColor ?? on3Team.primaryColor ?? '#1d4f7a',
  };
  const players = on3Players.length >= 40 ? on3Players : depthChartRoster(depthCharts, sourceTeam, on3Players);
  if (on3Players.length < 40) {
    console.warn(`${sourceTeam.name} returned ${on3Players.length} On3 roster players; using its Ourlads depth chart as the roster fallback.`);
  }

  const depthTransfers = new Set(
    ['offense', 'defense'].flatMap((unit) => Object.values(depthCharts[unit]).flat())
      .filter((player) => player.isTransfer)
      .map((player) => player.normalizedName),
  );
  if (depthTransfers.size) {
    const firstPage = await fetchJson(
      `${ON3_API}/transfers/latest?orgKey=${organizationKey}&sportKey=${FOOTBALL_SPORT_KEY}&year=${year}&page=1`,
      `${sourceTeam.name} On3 transfers`,
    );
    const transferItems = [...(firstPage.list ?? [])];
    const found = new Set(transferItems.map((item) => normalizeName(item.name)).filter((name) => depthTransfers.has(name)));
    const pageCount = Math.min(Number(firstPage.pagination?.pageCount ?? 1), 5);
    if (found.size < depthTransfers.size && pageCount > 1) {
      const remaining = await Promise.all(Array.from({ length: pageCount - 1 }, (_, index) => fetchJson(
        `${ON3_API}/transfers/latest?orgKey=${organizationKey}&sportKey=${FOOTBALL_SPORT_KEY}&year=${year}&page=${index + 2}`,
        `${sourceTeam.name} On3 transfers page ${index + 2}`,
      )));
      remaining.forEach((page) => transferItems.push(...(page.list ?? [])));
    }

    const rosterByName = new Map(players.map((player) => [player.normalizedName, player]));
    transferItems.forEach((item) => {
      const player = rosterByName.get(normalizeName(item.name));
      const transfer = compactTransfer(item, organizationKey);
      if (!player || Number(committedOrganization(item)?.key) !== Number(organizationKey)) return;
      if (transfer) player.transfer = transfer;
      const schoolHistory = compactSchoolHistory(item, organizationKey, currentTeam);
      if (schoolHistory.length) {
        player.schoolHistory = schoolHistory;
        player.schoolHistoryVerified = true;
        player.personSportKey = item.personSportKey ?? null;
      }
    });
  }

  players.forEach((player) => {
    if (player.schoolHistory.length) return;
    player.schoolHistory = [{
      organizationKey: Number(organizationKey),
      team: currentTeam.name,
      abbreviation: currentTeam.abbreviation,
      primary: currentTeam.primary,
      startYear: inferredCollegeStart(player),
      endYear: year,
    }];
  });

  const match = matchPlayers(depthCharts, players);
  completed += 1;
  if (completed % 5 === 0 || completed === sourceTeams.length) {
    console.log(`Collected ${completed}/${sourceTeams.length} college teams...`);
  }

  return {
    key: sourceTeam.key,
    name: sourceTeam.name,
    mascot: cleanText(org.mascot ?? on3Team.mascot ?? ''),
    abbreviation: currentTeam.abbreviation,
    conference: sourceTeam.conference,
    primary: currentTeam.primary,
    secondary: '#f2b84b',
    on3OrganizationKey: Number(organizationKey),
    players,
    depthCharts,
    match,
  };
});

teams.sort((left, right) => left.name.localeCompare(right.name));
const transferPlayers = new Map();
teams.forEach((team) => {
  const playersById = new Map(team.players.map((player) => [player.id, player]));
  ['offense', 'defense'].forEach((unit) => Object.values(team.depthCharts[unit]).flat().forEach((slot) => {
    if (!slot.isTransfer || !slot.playerId) return;
    const player = playersById.get(slot.playerId);
    if (player) transferPlayers.set(player.id, player);
  }));
});

const historyLookups = [];
transferPlayers.forEach((player) => {
  if (player.schoolHistoryVerified || player.on3Unavailable) return;
  const cached = historyCache.get(player.id);
  if (cached) {
    player.personSportKey = cached.personSportKey;
    player.schoolHistory = cached.schoolHistory;
    player.schoolHistoryVerified = true;
  } else {
    historyLookups.push(player);
  }
});

let historiesCompleted = 0;
await mapLimit(historyLookups, 10, async (player) => {
  const profile = await fetchJson(`${ON3_API}/player/${player.id}/profile`, `${player.name} On3 profile`);
  const personSportKey = profile.personSportKey;
  if (!personSportKey) throw new Error(`${player.name} did not return an On3 person-sport key.`);
  const response = await fetchJson(`${ON3_API}/player/${personSportKey}/organizations`, `${player.name} On3 school history`);
  const schoolHistory = compactVerifiedSchoolHistory(response);
  if (!schoolHistory.length) throw new Error(`${player.name} did not return a verified college school history.`);
  player.personSportKey = Number(personSportKey);
  player.schoolHistory = schoolHistory;
  player.schoolHistoryVerified = true;
  historiesCompleted += 1;
  if (historiesCompleted % 25 === 0 || historiesCompleted === historyLookups.length) {
    console.log(`Verified ${historiesCompleted}/${historyLookups.length} older transfer histories...`);
  }
});

const depthSlotCount = teams.reduce((sum, team) => sum + team.match.slots, 0);
const matchedDepthSlots = teams.reduce((sum, team) => sum + team.match.matched, 0);
const rosterPlayerCount = teams.reduce((sum, team) => sum + team.players.length, 0);
const recruitingRatedCount = teams.reduce((sum, team) => sum + team.players.filter((player) => player.recruiting).length, 0);
const currentAbilityRatedCount = teams.reduce((sum, team) => sum + team.players.filter((player) => player.currentAbility).length, 0);
const transferRatedCount = teams.reduce((sum, team) => sum + team.players.filter((player) => player.transfer).length, 0);
const verifiableTransferPlayers = [...transferPlayers.values()].filter((player) => !player.on3Unavailable);
const verifiedTransferHistoryCount = verifiableTransferPlayers.filter((player) => player.schoolHistoryVerified).length;
if (verifiedTransferHistoryCount !== verifiableTransferPlayers.length) {
  throw new Error(`Verified ${verifiedTransferHistoryCount}/${verifiableTransferPlayers.length} transfer-player school histories.`);
}
if (matchedDepthSlots / depthSlotCount < 0.65) {
  throw new Error(`Only ${matchedDepthSlots}/${depthSlotCount} depth-chart slots matched On3 roster players.`);
}

const output = {
  metadata: {
    generatedAt: new Date().toISOString(),
    season: year,
    teamCount: teams.length,
    conferenceCount: new Set(teams.map((team) => team.conference)).size,
    rosterPlayerCount,
    depthSlotCount,
    matchedDepthSlots,
    recruitingRatedCount,
    currentAbilityRatedCount,
    transferRatedCount,
    transferPlayerCount: transferPlayers.size,
    verifiedTransferHistoryCount,
    sources: {
      depthCharts: 'Ourlads',
      recruiting: 'On3',
      transfers: 'On3 Transfer Portal',
    },
  },
  conferences: [...new Set(teams.map((team) => team.conference))],
  teams,
};

const temporaryPath = `${outputPath}.tmp`;
await mkdir(outputDir, { recursive: true });
await writeFile(temporaryPath, `${JSON.stringify(output, null, 2)}\n`);
await rename(temporaryPath, outputPath);

console.log(
  `Saved ${teams.length} teams, ${rosterPlayerCount.toLocaleString()} roster players, ` +
  `${matchedDepthSlots.toLocaleString()}/${depthSlotCount.toLocaleString()} matched depth slots, and ` +
  `${transferRatedCount.toLocaleString()} matched transfer ratings for ${year}.`,
);
}
