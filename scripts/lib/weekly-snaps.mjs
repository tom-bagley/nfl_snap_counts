export function buildWeeklySnaps(season, rows, teamCodes) {
  const weeks = season >= 2021 ? 18 : 17;
  const gameIds = [...new Set(rows.map((row) => row.game_id))].sort();
  const gameIndex = new Map(gameIds.map((id, index) => [id, index]));
  const games = gameIds.map((id) => {
    const [year, week, away, home] = id.split('_');
    const number = Number(week);
    if (Number(year) !== season || !Number.isInteger(number) || number < 1 || number > weeks || !teamCodes[away] || !teamCodes[home]) {
      throw new Error(`Invalid regular-season game ID: ${id}.`);
    }
    return [number, teamCodes[away], teamCodes[home]];
  });
  let invalidPercentages = 0;
  const publishedPercent = (source) => {
    const value = String(source ?? '').trim();
    if (!value || value === 'NA') return null;
    const percent = value.endsWith('%') ? Number(value.slice(0, -1)) : Number(value) * 100;
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      invalidPercentages += 1;
      return null;
    }
    return Number(percent.toFixed(2));
  };
  const players = new Map();
  for (const row of rows) {
    const index = gameIndex.get(row.game_id);
    const [week, away, home] = games[index];
    const team = teamCodes[row.team];
    if (Number(row.week) !== week || (team !== away && team !== home)) {
      throw new Error(`Inconsistent week or team for ${row.game_id}.`);
    }
    const appearance = [
      index, team, publishedPercent(row.offense_pct), publishedPercent(row.defense_pct), publishedPercent(row.st_pct),
    ];
    const appearances = players.get(row.pfr_player_id) ?? new Map();
    const previous = appearances.get(index);
    if (previous && previous.some((value, field) => value !== appearance[field])) {
      throw new Error(`Conflicting snap percentages for ${row.pfr_player_id} in ${row.game_id}.`);
    }
    appearances.set(index, appearance);
    players.set(row.pfr_player_id, appearances);
  }
  return {
    season,
    weeks,
    throughWeek: Math.max(...games.map(([week]) => week)),
    invalidPercentages,
    games,
    players: Object.fromEntries([...players].sort(([a], [b]) => a.localeCompare(b)).map(([id, appearances]) => [
      id, [...appearances.values()].sort(([a], [b]) => a - b),
    ])),
  };
}

export function formatWeeklySnaps({ season, weeks, throughWeek, invalidPercentages, games, players }) {
  const playerLines = Object.entries(players).map(([id, appearances]) => `    ${JSON.stringify(id)}: ${JSON.stringify(appearances)}`);
  return `{\n  "season": ${season},\n  "weeks": ${weeks},\n  "throughWeek": ${throughWeek},\n  "invalidPercentages": ${invalidPercentages},\n  "games": ${JSON.stringify(games)},\n  "players": {\n${playerLines.join(',\n')}\n  }\n}\n`;
}
