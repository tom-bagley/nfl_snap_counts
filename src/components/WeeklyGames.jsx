import { useEffect, useId, useState } from 'react';
import { loadWeeklyGames, weeklyGames } from '../lib/schedule';

const REFRESH_INTERVAL_MS = 60_000;
const KICKOFF_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

function kickoffLabel(game) {
  if (game.kickoff === null) return 'Kickoff time TBD';
  if (!game.timeKnown) return `${DATE_FORMAT.format(game.kickoff)} · Time TBD`;
  return KICKOFF_FORMAT.format(game.kickoff);
}

export default function WeeklyGames({ league, teams, onSelectGame, matchupHeadingRef }) {
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    let closed = false;
    let request;

    const refresh = async () => {
      if (request || document.hidden) return;
      request = new AbortController();
      const timeout = window.setTimeout(() => request.abort(), 12_000);
      try {
        const result = await loadWeeklyGames(league, request.signal);
        if (!Array.isArray(result?.events)) throw new Error('The scoreboard did not return a schedule.');
        if (!closed) {
          setPayload(result);
          setError(false);
        }
      } catch {
        if (!closed) setError(true);
      } finally {
        window.clearTimeout(timeout);
        request = null;
      }
    };

    refresh();
    const interval = window.setInterval(refresh, REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      closed = true;
      request?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [attempt, league, open]);

  const games = payload ? weeklyGames(payload, league, teams) : [];
  const openMatchup = (game) => {
    setOpen(false);
    onSelectGame(game);
    requestAnimationFrame(() => matchupHeadingRef.current?.focus());
  };

  return (
    <section className="weekly-games" aria-label="Weekly schedule">
      <button className="weekly-games-toggle" type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span>This week’s games</span>
        <small>{open ? 'Hide games' : 'Browse live and upcoming games'}</small>
        <span className="weekly-games-chevron" aria-hidden="true" />
      </button>
      <div className="weekly-games-panel" id={panelId} hidden={!open}>
        {!payload && !error && <p role="status">Loading this week’s games…</p>}
        {error && (
          <div className="weekly-games-message">
            <p role="status">{payload ? 'Schedule updates are delayed.' : 'The schedule is temporarily unavailable.'}</p>
            <button type="button" onClick={() => setAttempt((current) => current + 1)}>Retry</button>
          </div>
        )}
        {!error && payload && !games.length && <p role="status">No live or upcoming games with depth charts this week.</p>}
        {games.length > 0 && (
          <ul className="weekly-game-list">
            {games.map((game) => (
              <li key={game.id}>
                <button type="button" className="weekly-game" onClick={() => openMatchup(game)}>
                  <span className="weekly-game-time">
                    {game.live ? <><strong>{error ? 'Last update' : 'Live'}</strong>{game.status}</> : kickoffLabel(game)}
                  </span>
                  <span className="weekly-game-team"><span>{game.away.name}</span>{game.live && <strong>{game.awayScore ?? '–'}</strong>}</span>
                  <span className="weekly-game-team"><span><small>{game.neutral ? 'vs' : 'at'}</small> {game.home.name}</span>{game.live && <strong>{game.homeScore ?? '–'}</strong>}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
