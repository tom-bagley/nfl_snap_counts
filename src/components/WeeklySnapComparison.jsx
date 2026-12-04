import { useMemo, useState } from 'react';
import { snapTotal } from '../lib/data';
import { teamEntries, teamFor } from '../lib/teams';
import useStoredState from '../hooks/useStoredState';
import WeeklySnapCalendar from './WeeklySnapCalendar';

const PAGE_SIZE = 80;
const POSITION_GROUPS = [
  ['Quarterback', 'offense', 'QB'],
  ['Running back', 'offense', 'RB', 'HB'],
  ['Fullback', 'offense', 'FB'],
  ['Wide receiver', 'offense', 'WR'],
  ['Tight end', 'offense', 'TE'],
  ['Offensive tackle', 'offense', 'T', 'OT', 'LT', 'RT'],
  ['Guard', 'offense', 'G', 'OG', 'LG', 'RG'],
  ['Center', 'offense', 'C'],
  ['Offensive line', 'offense', 'OL'],
  ['Defensive end', 'defense', 'DE', 'EDGE'],
  ['Defensive tackle', 'defense', 'DT'],
  ['Nose tackle', 'defense', 'NT'],
  ['Defensive line', 'defense', 'DL'],
  ['Linebacker', 'defense', 'LB', 'OLB', 'ILB', 'MLB'],
  ['Cornerback', 'defense', 'CB'],
  ['Safety', 'defense', 'S', 'FS', 'SS'],
  ['Defensive back', 'defense', 'DB'],
  ['Kicker', 'specialTeams', 'K', 'PK'],
  ['Punter', 'specialTeams', 'P'],
  ['Long snapper', 'specialTeams', 'LS'],
  ['Other positions', 'total', 'other'],
].map(([label, unit, ...codes], order) => ({ label, unit, codes, order, key: codes[0] }));
const POSITION_BY_CODE = new Map(POSITION_GROUPS.flatMap((group) => group.codes.map((code) => [code, group])));
const SNAP_LABELS = {
  offense: 'Offense snaps',
  defense: 'Defense snaps',
  specialTeams: 'Special-teams snaps',
  total: 'Total snaps',
};

function rankPlayer(player, team) {
  const totals = new Map();
  for (const row of player.rows) {
    if (team !== 'all' && row.team !== team) continue;
    const codes = row.position.toUpperCase().split(/[,/\s]+/);
    const group = codes.map((code) => POSITION_BY_CODE.get(code)).find(Boolean) ?? POSITION_BY_CODE.get('other');
    const snaps = group.unit === 'total'
      ? snapTotal(row, 'offense') + snapTotal(row, 'defense') + snapTotal(row, 'specialTeams')
      : snapTotal(row, group.unit);
    totals.set(group, (totals.get(group) ?? 0) + snaps);
  }
  const [primary] = [...totals].sort(([left, leftSnaps], [right, rightSnaps]) => rightSnaps - leftSnaps || left.order - right.order);
  return primary && { ...player, group: primary[0], snaps: primary[1] };
}

function savedSelectionsAreValid(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([year, keys]) => /^20\d{2}$/.test(year)
      && Array.isArray(keys) && keys.every((key) => typeof key === 'string') && new Set(keys).size === keys.length);
}

export default function WeeklySnapComparison({ snapCounts, weeklySeasons, initialSeason, initialTeam, initialUnit }) {
  const seasons = [...weeklySeasons].sort((left, right) => right - left);
  const defaultSeason = seasons.includes(initialSeason) ? initialSeason : seasons[0];
  const [savedSeason, setSeason] = useStoredState('snap-atlas-nfl-compare-season', defaultSeason, (year) => seasons.includes(year));
  const [selectedBySeason, setSelectedBySeason] = useStoredState('snap-atlas-nfl-compare-players', {}, savedSelectionsAreValid);
  const [team, setTeam] = useState(initialTeam);
  const [position, setPosition] = useState('all');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const season = seasons.includes(savedSeason) ? savedSeason : defaultSeason;

  const playersById = useMemo(() => {
    const byId = new Map();
    for (const row of snapCounts) {
      const { playerKey, playerName, team, season: rowSeason } = row;
      if (rowSeason !== season) continue;
      if (!byId.has(playerKey)) byId.set(playerKey, { playerKey, playerName, teams: new Set(), rows: [] });
      const player = byId.get(playerKey);
      player.teams.add(team);
      player.rows.push(row);
    }
    return byId;
  }, [season, snapCounts]);

  const rankedPlayers = useMemo(() => [...playersById.values()]
    .map((player) => rankPlayer(player, team))
    .filter(Boolean)
    .sort((left, right) => left.group.order - right.group.order || right.snaps - left.snaps
      || left.playerName.localeCompare(right.playerName)), [playersById, team]);
  const selectedIds = selectedBySeason[season] ?? [];
  const selectedKeys = new Set(selectedIds);
  const selected = selectedIds.map((key) => playersById.get(key)).filter(Boolean);
  const query = search.trim().toLowerCase();
  const matches = rankedPlayers.filter((player) => (
    (position === 'all' || player.group.key === position) && player.playerName.toLowerCase().includes(query)
  ));
  const visibleGroups = new Map();
  for (const player of matches.slice(0, visibleCount)) {
    const group = visibleGroups.get(player.group) ?? [];
    group.push(player);
    visibleGroups.set(player.group, group);
  }

  const togglePlayer = (key) => {
    setSelectedBySeason((previous) => {
      const keys = previous[season] ?? [];
      return { ...previous, [season]: keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key] };
    });
  };

  return (
    <section className="snap-comparison" aria-labelledby="snap-comparison-title">
      <h1 id="snap-comparison-title">Weekly snap comparison</h1>
      {season ? (
        <div className="snap-comparison-layout">
          <fieldset className="snap-comparison-picker">
            <legend>Select players</legend>
            <div className="snap-comparison-filters">
              <label>
                <span>Season</span>
                <select value={season} onChange={(event) => {
                  setSeason(Number(event.target.value));
                  setVisibleCount(PAGE_SIZE);
                }}>
                  {seasons.map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </label>
              <label>
                <span>Team</span>
                <select value={team} onChange={(event) => { setTeam(event.target.value); setVisibleCount(PAGE_SIZE); }}>
                  <option value="all">All teams</option>
                  {teamEntries.map(([key, entry]) => <option key={key} value={key}>{entry.name}</option>)}
                </select>
              </label>
              <label>
                <span>Position</span>
                <select value={position} onChange={(event) => { setPosition(event.target.value); setVisibleCount(PAGE_SIZE); }}>
                  <option value="all">All positions</option>
                  {POSITION_GROUPS.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label>
                <span>Search players</span>
                <input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setVisibleCount(PAGE_SIZE); }} />
              </label>
            </div>
            {matches.length > 0 ? (
              <div className="snap-comparison-options">
                {[...visibleGroups].map(([group, players]) => (
                  <section className="snap-comparison-group" aria-label={group.label} key={group.key}>
                    <div className="snap-comparison-group-heading">
                      <h2>{group.label}</h2>
                      <span>{SNAP_LABELS[group.unit]}</span>
                    </div>
                    {players.map((player) => (
                      <label className="snap-comparison-option" key={player.playerKey}>
                        <input type="checkbox" checked={selectedKeys.has(player.playerKey)} onChange={() => togglePlayer(player.playerKey)} />
                        <span>
                          {player.playerName}
                          <small>{team === 'all' ? [...player.teams].map((code) => teamFor(code).short).join(' / ') : teamFor(team).short}</small>
                        </span>
                        <strong className="snap-comparison-snap-count">{player.snaps.toLocaleString()}</strong>
                      </label>
                    ))}
                  </section>
                ))}
                {matches.length > visibleCount && (
                  <button type="button" className="snap-comparison-more" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
                    Show more players
                  </button>
                )}
              </div>
            ) : <p className="snap-comparison-message">No players match these filters.</p>}
          </fieldset>

          <div className="snap-comparison-results">
            {selected.length > 0 ? (
              <>
                <ul className="snap-comparison-selected" aria-label="Selected players">
                  {selected.map((player) => (
                    <li key={player.playerKey}>
                      <button type="button" aria-label={`Remove ${player.playerName}`} onClick={() => togglePlayer(player.playerKey)}>
                        {player.playerName}<span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <WeeklySnapCalendar
                  key={season}
                  season={season}
                  comparisonPlayers={selected}
                  available
                  initialUnit={initialUnit}
                />
              </>
            ) : <p className="snap-comparison-message">Check players to add them to the same calendar.</p>}
          </div>
        </div>
      ) : <p className="snap-comparison-message">Weekly snap data is unavailable.</p>}
    </section>
  );
}
