import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePlayerName } from '../src/lib/data.js';
import { parseCsv } from './lib/csv.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const sourceDir = path.join(rootDir, 'data', 'source');
const snapCountsDir = path.join(sourceDir, 'snap-counts');
const outputDir = path.join(rootDir, 'public', 'data');
const depthChartPath = path.join(sourceDir, 'depth-charts.json');
const draftProfilePath = path.join(sourceDir, 'nfl-draft-profiles.json');
const configPath = path.join(sourceDir, 'config.json');
const appDataPath = path.join(outputDir, 'nfl-data.json');
const weeklySourceDir = path.join(sourceDir, 'weekly-snap-counts');
const weeklyOutputDir = path.join(outputDir, 'nfl-weekly');

function numberValue(value, field, sourceLabel, rowNumber) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${field} in ${sourceLabel}, row ${rowNumber}: "${value}"`);
  }
  return parsed;
}

function buildSeasonRows(csvText, season, sourceLabel) {
  const [headers, ...values] = parseCsv(csvText, sourceLabel);
  const required = ['pos', 'player_id', 'player_name', 'team', 'offense', 'defense', 'special_teams'];
  const missing = required.filter((field) => !headers.includes(field));
  if (missing.length > 0) throw new Error(`${sourceLabel} is missing required columns: ${missing.join(', ')}`);

  const records = new Map();
  let duplicatesCollapsed = 0;

  values.forEach((cells, index) => {
    const source = Object.fromEntries(headers.map((header, cellIndex) => [header, cells[cellIndex] ?? '']));
    const playerId = source.player_id.trim();
    const team = source.team.toLowerCase().trim();
    const position = source.pos.trim();
    if (!playerId || !source.player_name || !team || !position) {
      throw new Error(`${sourceLabel}, row ${index + 2} is missing a player ID, name, team, or position.`);
    }

    const recordKey = [playerId, season, team, position].join('|');
    const record = {
      id: recordKey,
      playerId,
      playerKey: playerId,
      playerName: source.player_name,
      normalizedName: normalizePlayerName(source.player_name),
      position,
      season,
      team,
      offense: numberValue(source.offense, 'offense', sourceLabel, index + 2),
      defense: numberValue(source.defense, 'defense', sourceLabel, index + 2),
      specialTeams: numberValue(source.special_teams, 'special_teams', sourceLabel, index + 2),
    };

    const existing = records.get(recordKey);
    if (existing) {
      const sameFacts = ['offense', 'defense', 'specialTeams'].every((field) => existing[field] === record[field]);
      if (!sameFacts) throw new Error(`Conflicting duplicate in ${sourceLabel}, row ${index + 2}: ${recordKey}`);
      duplicatesCollapsed += 1;
      return;
    }
    records.set(recordKey, record);
  });

  return { rows: [...records.values()], duplicatesCollapsed, sourceRows: values.length };
}

function validateDepthCharts(depthCharts) {
  const teams = Object.entries(depthCharts);
  if (teams.length !== 32) throw new Error(`Expected 32 depth-chart teams but found ${teams.length}.`);
  for (const [team, chart] of teams) {
    for (const unit of ['offense', 'defense']) {
      if (!chart[unit] || typeof chart[unit] !== 'object') throw new Error(`${team} is missing its ${unit} chart.`);
      for (const [position, players] of Object.entries(chart[unit])) {
        if (!Array.isArray(players) || players.length === 0) throw new Error(`${team}/${unit}/${position} has no players.`);
        if (players.some((player) => !player.name)) throw new Error(`${team}/${unit}/${position} has a player without a name.`);
      }
    }
  }
}

async function readDraftProfiles() {
  try {
    return JSON.parse(await readFile(draftProfilePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function prepareWeeklySnaps() {
  let files;
  try {
    files = await readdir(weeklySourceDir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const snapshots = files.filter((name) => /^20\d{2}\.json$/.test(name)).sort();
  if (!snapshots.length) return [];
  await mkdir(weeklyOutputDir, { recursive: true });
  return Promise.all(snapshots.map(async (name) => {
    const source = path.join(weeklySourceDir, name);
    const data = JSON.parse(await readFile(source, 'utf8'));
    const year = Number.parseInt(name, 10);
    if (data.season !== year || ![17, 18].includes(data.weeks)
      || !Number.isInteger(data.throughWeek) || data.throughWeek < 1 || data.throughWeek > data.weeks
      || !Array.isArray(data.games) || !data.games.length || !Object.keys(data.players ?? {}).length) {
      throw new Error(`Invalid weekly snap file: ${name}.`);
    }
    await copyFile(source, path.join(weeklyOutputDir, name));
    return year;
  }));
}

function prepareDraftProfiles(source, snapPlayers, depthCharts, rosterSeason) {
  if (!source) return {};
  if (!Array.isArray(source.players) || !Number.isInteger(source.metadata?.latestDraftYear)) {
    throw new Error('The NFL draft profile file is invalid.');
  }
  const relevantIds = new Set(snapPlayers);
  const profiles = new Map();
  const rosterIds = new Map();

  for (const profile of source.players) {
    const { id, name, rosterTeam, draft } = profile;
    if (!id || !name || profiles.has(id) || (draft && (
      !Number.isInteger(draft.year) || draft.year > source.metadata.latestDraftYear
      || !Number.isInteger(draft.round) || draft.round < 1
    ))) throw new Error(`Invalid NFL draft profile for ${name ?? id}.`);
    profiles.set(id, profile);

    if (rosterTeam && source.metadata.rosterSeason === rosterSeason) {
      const key = `${rosterTeam}:${normalizePlayerName(name)}`;
      if (rosterIds.has(key)) rosterIds.set(key, null);
      else rosterIds.set(key, id);
    }
  }

  for (const [team, chart] of Object.entries(depthCharts)) {
    for (const players of [...Object.values(chart.offense), ...Object.values(chart.defense)]) {
      for (const player of players) {
        const id = rosterIds.get(`${team}:${normalizePlayerName(player.name)}`);
        if (!id) continue;
        player.playerId = id;
        relevantIds.add(id);
      }
    }
  }

  return Object.fromEntries([...relevantIds].flatMap((id) => {
    const profile = profiles.get(id);
    if (!profile) return [];
    const { college, draft, undrafted } = profile;
    return college || draft || undrafted ? [[id, { college, draft, undrafted }]] : [];
  }));
}

const seasonFileNames = (await readdir(snapCountsDir))
  .filter((fileName) => /^20\d{2}\.csv$/.test(fileName))
  .sort();
if (seasonFileNames.length === 0) throw new Error('No season CSV files were found in data/source/snap-counts.');

const seasonSources = await Promise.all(seasonFileNames.map(async (fileName) => {
  const filePath = path.join(snapCountsDir, fileName);
  const [text, fileStat] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
  return { fileName, text, fileStat, season: Number.parseInt(path.basename(fileName, '.csv'), 10) };
}));

const [depthText, configText, depthStat, draftProfileSource] = await Promise.all([
  readFile(depthChartPath, 'utf8'),
  readFile(configPath, 'utf8'),
  stat(depthChartPath),
  readDraftProfiles(),
]);

const snapCounts = [];
let duplicatesCollapsed = 0;
let sourceRowCount = 0;
for (const source of seasonSources) {
  const built = buildSeasonRows(source.text, source.season, source.fileName);
  snapCounts.push(...built.rows);
  duplicatesCollapsed += built.duplicatesCollapsed;
  sourceRowCount += built.sourceRows;
}

const depthCharts = JSON.parse(depthText);
const config = JSON.parse(configText);
validateDepthCharts(depthCharts);
if (!Number.isInteger(config.depthChartSeason)) throw new Error('depthChartSeason must be an integer.');

const snapSeasons = [...new Set(snapCounts.map((row) => row.season))].sort((a, b) => b - a);
const seasons = [...new Set([config.depthChartSeason, ...snapSeasons])].sort((a, b) => b - a);
const teams = [...new Set(snapCounts.map((row) => row.team))].sort();
const players = new Set(snapCounts.map((row) => row.playerId));
const draftProfiles = prepareDraftProfiles(draftProfileSource, players, depthCharts, config.depthChartSeason);
const weeklySnapSeasons = await prepareWeeklySnaps();
const latestSeason = snapSeasons[0];
const latestSnapMtime = new Date(Math.max(...seasonSources.map((source) => source.fileStat.mtimeMs)));

const output = {
  metadata: {
    generatedAt: new Date().toISOString(),
    snapCountsUpdatedAt: latestSnapMtime.toISOString(),
    depthChartsUpdatedAt: depthStat.mtime.toISOString(),
    latestSeason,
    depthChartSeason: config.depthChartSeason,
    seasons,
    seasonFileCount: seasonFileNames.length,
    teamCount: teams.length,
    playerCount: players.size,
    rowCount: snapCounts.length,
    sourceRowCount,
    duplicatesCollapsed,
    depthChartTeamCount: Object.keys(depthCharts).length,
    draftProfileCount: Object.keys(draftProfiles).length,
    weeklySnapSeasons,
    sources: {
      snapCounts: config.snapCountsSource,
      depthCharts: config.depthChartsSource,
      ...(draftProfileSource && { draft: draftProfileSource.metadata.source }),
    },
  },
  snapCounts,
  depthCharts,
  draftProfiles,
};

await mkdir(outputDir, { recursive: true });
await writeFile(appDataPath, JSON.stringify(output));
console.log(
  `Prepared ${snapCounts.length.toLocaleString()} rows from ${seasonFileNames.length} seasons, ` +
  `${players.size.toLocaleString()} players, ${teams.length} teams, and ${Object.keys(depthCharts).length} depth charts.`,
);
