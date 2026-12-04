import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { normalizePlayerName } from '../src/lib/data.js';
import { teamEntries } from '../src/lib/teams.js';
import { parseCsv } from './lib/csv.mjs';

const sourceDir = new URL('../data/source/', import.meta.url);
const snapDir = new URL('snap-counts/', sourceDir);
const output = new URL('nfl-draft-profiles.json', sourceDir);
const temporaryOutput = new URL('nfl-draft-profiles.json.tmp', sourceDir);
const BASE = 'https://github.com/nflverse/nflverse-data/releases/download/';
const teamsByShort = new Map(teamEntries.map(([key, team]) => [team.short, { key, name: team.name }]));
const DRAFT_TEAM_CODES = {
  GNB: 'GB', KAN: 'KC', LA: 'LAR', LVR: 'LV', NOR: 'NO', NWE: 'NE', RAM: 'LAR', SFO: 'SF', TAM: 'TB', WSH: 'WAS',
};

// The pick table has no college for these non-college entrants.
const DRAFT_ORIGINS = {
  MailJo00: 'NFL International Player Pathway Program', // Philadelphia Eagles
  StigQw00: 'Toronto Argonauts (CFL)', // New York Jets
};

function clean(value) {
  const trimmed = value?.trim();
  return trimmed && trimmed !== 'NA' ? trimmed : null;
}

function positiveInteger(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function draftTeamName(code, year) {
  if (code === 'PHO' || (code === 'ARI' && year <= 1993)) return 'Phoenix Cardinals';
  if (code === 'STL') return year < 1988 ? 'St. Louis Cardinals' : 'St. Louis Rams';
  if (code === 'SDG' || (code === 'LAC' && year < 2017)) return 'San Diego Chargers';
  if (code === 'RAI' || code === 'OAK') return year >= 1982 && year <= 1994 ? 'Los Angeles Raiders' : 'Oakland Raiders';
  if (code === 'WAS' && year < 2022) return year >= 2020 ? 'Washington Football Team' : 'Washington';
  return teamsByShort.get(DRAFT_TEAM_CODES[code] ?? code)?.name ?? code;
}

async function collectCsv(asset, required, minimumRows) {
  const response = await fetch(`${BASE}${asset}/${asset}.csv`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`nflverse ${asset} returned HTTP ${response.status}.`);
  const [headers = [], ...rows] = parseCsv(await response.text(), asset);
  if (required.some((column) => !headers.includes(column)) || rows.length < minimumRows) {
    throw new Error(`nflverse ${asset} did not return the expected columns and coverage.`);
  }
  return rows.map((row) => Object.fromEntries(headers.map((key, i) => [key, clean(row[i])])));
}

const [picks, players, config, seasons] = await Promise.all([
  collectCsv('draft_picks', ['season', 'round', 'pick', 'team', 'pfr_player_id', 'gsis_id', 'pfr_player_name', 'college'], 10_000),
  collectCsv('players', ['pfr_id', 'gsis_id', 'display_name', 'college_name', 'rookie_season', 'last_season', 'latest_team', 'draft_year', 'draft_round', 'draft_pick', 'draft_team'], 20_000),
  readFile(new URL('config.json', sourceDir), 'utf8').then(JSON.parse),
  readdir(snapDir),
]);
const snapIds = new Set((await Promise.all(
  seasons.filter((fileName) => /^20\d{2}\.csv$/.test(fileName)).map(async (fileName) => {
    const [headers, ...rows] = parseCsv(await readFile(new URL(fileName, snapDir), 'utf8'), fileName);
    const idColumn = headers.indexOf('player_id');
    if (idColumn === -1) throw new Error(`${fileName} is missing the player_id column.`);
    return rows.map((row) => clean(row[idColumn])).filter(Boolean);
  }),
)).flat());

const byPfrId = new Map();
const byGsisId = new Map();
const draftNames = new Set();
const picksByYear = new Map();
// For players drafted twice, use their final selection.
for (const pick of picks.sort((a, b) => Number(a.season) - Number(b.season))) {
  if (pick.pfr_player_id) byPfrId.set(pick.pfr_player_id, pick);
  if (pick.gsis_id) byGsisId.set(pick.gsis_id, pick);
  draftNames.add(normalizePlayerName(pick.pfr_player_name));
  const year = positiveInteger(pick.season);
  if (year) picksByYear.set(year, (picksByYear.get(year) ?? 0) + 1);
}

function buildProfile(id, player, pick, rosterTeam) {
  const name = player?.display_name ?? pick?.pfr_player_name;
  const college = player?.college_name ?? null;
  const year = positiveInteger(pick?.season ?? player?.draft_year);
  const round = positiveInteger(pick?.round ?? player?.draft_round);
  const team = draftTeamName(pick?.team ?? player?.draft_team ?? null, year);
  const from = pick?.college ?? DRAFT_ORIGINS[id] ?? (college && !college.includes(';') ? college : null);

  const undrafted = !pick && !player?.draft_year && !player?.draft_round && !player?.draft_pick && !player?.draft_team
    && picksByYear.get(positiveInteger(player?.rookie_season)) >= 200 && !draftNames.has(normalizePlayerName(name));

  return {
    id, name,
    ...(rosterTeam && { rosterTeam }),
    ...(college && { college: college.replace(/;\s*/g, ' / ') }),
    ...(year && round && { draft: { year, round, pick: positiveInteger(pick?.pick), team, from } }),
    ...(undrafted && { undrafted: true }),
  };
}

const profiles = new Map();
for (const player of players) {
  const pick = byPfrId.get(player.pfr_id) ?? byGsisId.get(player.gsis_id);
  const id = player.pfr_id ?? pick?.pfr_player_id ?? (player.gsis_id ? `gsis:${player.gsis_id}` : null);
  const team = teamsByShort.get(DRAFT_TEAM_CODES[player.latest_team] ?? player.latest_team);
  const rosterTeam = Number(player.last_season) === config.depthChartSeason ? team?.key : undefined;
  if (!id || !player.display_name || (!snapIds.has(id) && !rosterTeam)) continue;
  profiles.set(id, buildProfile(id, player, pick, rosterTeam));
}
for (const id of snapIds) {
  const pick = byPfrId.get(id);
  if (!profiles.has(id) && pick?.pfr_player_name) profiles.set(id, buildProfile(id, null, pick));
}

const records = [...profiles.values()].sort((a, b) => a.id.localeCompare(b.id));
const metadata = {
  collectedAt: new Date().toISOString(),
  latestDraftYear: Math.max(...picksByYear.keys()),
  rosterSeason: config.depthChartSeason,
  source: 'nflverse / Pro Football Reference',
};
const content = `{\n  "metadata": ${JSON.stringify(metadata)},\n  "players": [\n${records.map((record) => `    ${JSON.stringify(record)}`).join(',\n')}\n  ]\n}\n`;
await writeFile(temporaryOutput, content);
await rename(temporaryOutput, output);
console.log(`Collected ${profiles.size.toLocaleString()} NFL profiles, including ${records.filter((player) => player.draft).length.toLocaleString()} draft records through ${metadata.latestDraftYear}.`);
