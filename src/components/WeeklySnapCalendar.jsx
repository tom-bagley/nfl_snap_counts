import { useEffect, useState } from 'react';
import { teamFor } from '../lib/teams';

const UNITS = [
  { key: 'offense', label: 'Offense', column: 2 },
  { key: 'defense', label: 'Defense', column: 3 },
  { key: 'specialTeams', label: 'Special teams', column: 4 },
];

function snapFillStyle(percent) {
  const hue = percent <= 50 ? percent * 1.08 : 54 + (percent - 50) * 1.64;
  return {
    width: percent === 0 ? '3px' : `${percent}%`,
    backgroundColor: `hsl(${hue} 72% 61%)`,
  };
}

function gamesByWeek(data, playerKey, unit) {
  const appearances = data?.players?.[playerKey] ?? [];
  const multipleTeams = new Set(appearances.map(([, team]) => team)).size > 1;
  const byWeek = new Map();
  for (const appearance of appearances) {
    const [week, away, home] = data.games[appearance[0]];
    const team = appearance[1];
    const games = byWeek.get(week) ?? [];
    games.push({
      key: appearance[0],
      team: multipleTeams ? teamFor(team).short : '',
      opponent: teamFor(team === away ? home : away).short,
      venue: team === away ? '@' : 'vs',
      percent: appearance[unit.column],
    });
    byWeek.set(week, games);
  }
  return byWeek;
}

function SnapGames({ games }) {
  return (games ?? [null]).map((game) => {
    const percent = game?.percent;
    const hasPercent = Number.isFinite(percent);
    const missingLabel = game ? 'Snap percentage unavailable' : 'No snap record';
    return (
      <div className="weekly-snap-game" key={game?.key ?? 'missing'}>
        <strong aria-label={hasPercent ? undefined : missingLabel}>{hasPercent ? `${percent}%` : '—'}</strong>
        <span className="weekly-snap-bar" aria-hidden="true">
          {hasPercent && <span style={snapFillStyle(percent)} />}
        </span>
        {game && <small>{game.team && `${game.team} `}{game.venue} {game.opponent}</small>}
      </div>
    );
  });
}

export default function WeeklySnapCalendar({ season, playerKey, comparisonPlayers, available, initialUnit, id }) {
  const [unit, setUnit] = useState(UNITS.find(({ key }) => key === initialUnit) ?? UNITS[0]);
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!available) return undefined;
    const controller = new AbortController();
    fetch(`/data/nfl-weekly/${season}.json`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Weekly snap data is unavailable.');
        return response.json();
      })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [available, retry, season]);

  const comparing = Boolean(comparisonPlayers);
  const players = (comparisonPlayers ?? [{ playerKey }]).map((player) => ({
    ...player,
    byWeek: gamesByWeek(data, player.playerKey, unit),
  }));
  const hasGames = players.some((player) => player.byWeek.size > 0);

  return (
    <section className={`weekly-snaps${comparing ? ' weekly-snaps-comparison' : ''}`} id={id} aria-label={`${season} weekly snaps`}>
      <h3>{season} weekly snaps</h3>
      {!available && <p>Weekly snap percentages are unavailable for {season}.</p>}
      {available && !data && !failed && <p role="status">Loading weekly snap percentages…</p>}
      {failed && (
        <div className="weekly-snaps-error">
          <p role="status">Weekly snap percentages could not be loaded.</p>
          <button type="button" onClick={() => { setFailed(false); setRetry((count) => count + 1); }}>Retry</button>
        </div>
      )}
      {data && !hasGames && <p>No weekly snap records for {comparing ? 'the selected players' : 'this player'} in {season}.</p>}
      {data && hasGames && (
        <>
          <div className="weekly-snap-units" role="group" aria-label="Snap unit">
            {UNITS.map((choice) => (
              <button type="button" key={choice.key} aria-pressed={choice.key === unit.key} onClick={() => setUnit(choice)}>
                {choice.label}
              </button>
            ))}
          </div>
          <p className="weekly-snap-caption">
            <span>Regular season · Share of team snaps</span>
            <span>{data.throughWeek < data.weeks && `Data through Week ${data.throughWeek} · `}— = no data</span>
          </p>
          <ol className="weekly-snap-grid" aria-label={`Week-by-week ${unit.label.toLowerCase()} snap share`}>
            {Array.from({ length: data.weeks }, (_, index) => {
              const week = index + 1;
              const hasWeek = players.some((player) => player.byWeek.has(week));
              return (
                <li className={`weekly-snap-week${hasWeek ? '' : ' is-empty'}`} key={week}>
                  <span className="weekly-snap-week-label">Week {week}</span>
                  {comparing ? players.map((player) => (
                    <div className="weekly-snap-person" key={player.playerKey}>
                      <span className="weekly-snap-person-name">{player.playerName}</span>
                      <SnapGames games={player.byWeek.get(week)} />
                    </div>
                  )) : <SnapGames games={players[0].byWeek.get(week)} />}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
