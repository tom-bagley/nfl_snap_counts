import { useEffect, useMemo, useRef, useState } from 'react';
import CollegeApp from './CollegeApp';
import DepthChart, { NflDepthPlayers, useNflDepthRows } from './components/DepthChart';
import MatchupField from './components/MatchupField';
import PlayerList from './components/PlayerList';
import PlayerPanel from './components/PlayerPanel';
import WeeklyGames from './components/WeeklyGames';
import WeeklySnapComparison from './components/WeeklySnapComparison';
import { formatDate, loadNflData, snapTotal } from './lib/data';
import { teamEntries, teamFor } from './lib/teams';
import useCompactFormation from './hooks/useCompactFormation';
import useStoredState from './hooks/useStoredState';

const LAYOUT_STORAGE_KEY = 'snap-atlas-position-layouts';
const NFL_TEAMS = teamEntries.map(([key, team]) => ({ key, ...team }));
const isNflTeam = (value) => NFL_TEAMS.some((team) => team.key === value);

function loadSavedLayouts() {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

function LoadingState() {
  return (
    <main className="status-page">
      <div className="loader" aria-hidden="true"><span /><span /><span /></div>
      <h1>Loading the league</h1>
      <p>Preparing snap counts and depth charts.</p>
    </main>
  );
}

function ErrorState({ message }) {
  return (
    <main className="status-page">
      <div className="error-mark">!</div>
      <h1>We couldn’t load the data</h1>
      <p>{message}</p>
      <p className="status-hint">Run <code>npm run prepare-data</code> and refresh the page.</p>
    </main>
  );
}

function NflApp({ onLeagueChange }) {
  const compactFormation = useCompactFormation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [teamCode, setTeamCode] = useStoredState('snap-atlas-nfl-team', 'crd', isNflTeam);
  const [opponentCode, setOpponentCode] = useStoredState('snap-atlas-nfl-opponent', 'sfo', isNflTeam);
  const [matchupSwapped, setMatchupSwapped] = useStoredState('snap-atlas-nfl-swapped', false, (value) => typeof value === 'boolean');
  const [season, setSeason] = useStoredState('snap-atlas-nfl-season', null, (value) => Number.isInteger(value));
  const [view, setView] = useStoredState('snap-atlas-nfl-view', 'depth', (value) => ['depth', 'list', 'compare'].includes(value));
  const [unit, setUnit] = useStoredState('snap-atlas-nfl-unit', 'offense', (value) => ['offense', 'defense'].includes(value));
  const [search, setSearch] = useState('');
  const [position, setPosition] = useState('all');
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [savedLayouts, setSavedLayouts] = useState(loadSavedLayouts);
  const matchupHeadingRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    loadNflData(controller.signal)
      .then((result) => {
        setData(result);
        setSeason((current) => result.metadata.seasons.includes(current) ? current : result.metadata.depthChartSeason);
      })
      .catch((caught) => {
        if (caught.name !== 'AbortError') setError(caught.message);
      });
    return () => controller.abort();
  }, []);

  const rows = useMemo(
    () => data?.snapCounts.filter((row) => row.season === season && row.team === teamCode) ?? [],
    [data, season, teamCode],
  );
  const history = useMemo(
    () => data?.snapCounts.filter((row) => row.playerKey === selectedPlayer?.playerKey) ?? [],
    [data, selectedPlayer],
  );
  const depthRows = useMemo(() => {
    const seasonRows = data?.snapCounts.filter((row) => row.season === season) ?? [];
    const combined = new Map();
    seasonRows.forEach((row) => {
      const existing = combined.get(row.playerKey);
      if (existing) {
        existing.offense += row.offense;
        existing.defense += row.defense;
        existing.specialTeams += row.specialTeams;
        if (!existing.teams.includes(row.team)) existing.teams.push(row.team);
      } else {
        combined.set(row.playerKey, { ...row, teams: [row.team], id: `depth-${season}-${row.playerKey}` });
      }
    });
    return [...combined.values()];
  }, [data, season]);
  const depthPlayerRows = useNflDepthRows(depthRows, data?.snapCounts);

  if (error) return <ErrorState message={error} />;
  if (!data || season === null) return <LoadingState />;

  const { metadata, depthCharts } = data;
  const draftProfileKey = selectedPlayer?.draftProfileKey === undefined ? selectedPlayer?.playerKey : selectedPlayer.draftProfileKey;
  const team = teamFor(teamCode);
  const teamBCode = opponentCode !== teamCode ? opponentCode : teamCode === 'sfo' ? 'sea' : 'sfo';
  const opponent = teamFor(teamBCode);
  const offenseCode = matchupSwapped ? teamBCode : teamCode;
  const defenseCode = matchupSwapped ? teamCode : teamBCode;
  const chartAvailable = Boolean(depthCharts[offenseCode]?.offense && depthCharts[defenseCode]?.defense);
  const seasonHasSnaps = data.snapCounts.some((row) => row.season === season);
  const seasonTeamCount = new Set(data.snapCounts.filter((row) => row.season === season).map((row) => row.team)).size;
  const leader = [...rows].sort((left, right) => snapTotal(right, unit) - snapTotal(left, unit))[0];
  const unitTotal = rows.reduce((sum, row) => sum + snapTotal(row, unit), 0);
  const depthPlayerProps = { playerRows: depthPlayerRows, season, teamCode, emptySeason: !seasonHasSnaps, onSelect: setSelectedPlayer };

  const chooseTeam = (value) => {
    setTeamCode(value);
    setMatchupSwapped(false);
    setPosition('all');
    setSearch('');
    setSelectedPlayer(null);
  };
  const chooseGame = ({ away, home }) => {
    chooseTeam(away.key);
    setOpponentCode(home.key);
    setSeason(metadata.depthChartSeason);
    setView('depth');
  };
  const layoutKey = `${teamCode}:${unit}`;
  const currentLayout = savedLayouts[layoutKey] ?? {};
  const offenseFieldKey = `${offenseCode}:offense:compact`;
  const defenseFieldKey = `${defenseCode}:defense:compact`;

  const savePosition = (key, positionName, coordinates) => {
    setSavedLayouts((existing) => {
      const next = { ...existing, [key]: { ...(existing[key] ?? {}), [positionName]: coordinates } };
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const resetPositions = (...keys) => {
    setSavedLayouts((existing) => {
      const next = { ...existing };
      keys.forEach((key) => delete next[key]);
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const fieldSide = (code, side, key) => {
    const sideTeam = teamFor(code);
    return {
      name: sideTeam.name,
      color: sideTeam.primary,
      chart: depthCharts[code][side],
      layout: savedLayouts[key],
      onPositionMove: (positionName, coordinates) => savePosition(key, positionName, coordinates),
      renderPlayers: (positionName, players) => (
        <NflDepthPlayers players={players} position={positionName} category={side} {...depthPlayerProps} teamCode={code} />
      ),
    };
  };

  const chooseUnit = (nextUnit) => {
    setUnit(nextUnit);
    setPosition('all');
    setSelectedPlayer(null);
  };
  const chooseView = (nextView) => {
    setView(nextView);
    if (nextView === 'compare' || view === 'compare') window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const unitControl = (
    <div className="unit-switch" role="group" aria-label="Unit">
      <button className={unit === 'offense' ? 'active' : ''} aria-pressed={unit === 'offense'} type="button" onClick={() => chooseUnit('offense')}>Offense</button>
      <button className={unit === 'defense' ? 'active' : ''} aria-pressed={unit === 'defense'} type="button" onClick={() => chooseUnit('defense')}>Defense</button>
    </div>
  );

  return (
    <div className="app-shell" style={{ '--team-primary': team.primary, '--team-secondary': team.secondary }}>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="NFL Snap Atlas home">
          <span className="brand-mark">SA</span>
          <span><strong>SNAP ATLAS</strong><small>NFL personnel intelligence</small></span>
        </a>
        <div className="header-tools">
          <div className="league-switch" role="group" aria-label="League">
            <button className="active" type="button">NFL</button>
            <button type="button" onClick={() => onLeagueChange('college')}>College</button>
          </div>
          <div className="data-stamp">
            <span className="live-dot" />
            {metadata.depthChartSeason} rosters · snaps through {metadata.latestSeason}
          </div>
        </div>
      </header>

      <main id="top">
        {view !== 'compare' && (
          <>
            <section className="team-hero">
              <div className="hero-glow" />
              <div className="team-monogram" aria-hidden="true">{team.short}</div>
              <div className="hero-copy">
                <p className="eyebrow">{season} season overview</p>
                <h1>{view === 'depth' ? `${team.short} vs ${opponent.short}` : team.name}</h1>
                <p>{view === 'depth' ? `${team.name} vs ${opponent.name}` : 'Personnel, workload, and depth—mapped onto the field.'}</p>
              </div>
              <div className="hero-metrics">
                <div><strong>{rows.length}</strong><span>{team.short} players with snaps</span></div>
                <div><strong>{unitTotal.toLocaleString()}</strong><span>{unit === 'offense' ? 'Offensive' : 'Defensive'} snaps</span></div>
                <div><strong>{leader?.playerName ?? '—'}</strong><span>Team leader · {leader ? snapTotal(leader, unit).toLocaleString() : 0}</span></div>
              </div>
            </section>
            <WeeklyGames league="nfl" teams={NFL_TEAMS} onSelectGame={chooseGame} matchupHeadingRef={matchupHeadingRef} />
          </>
        )}

        <section className={`control-deck nfl-${view}-controls`} aria-label="Data controls">
          {view !== 'compare' && (
            <label>
              <span>{view === 'depth' ? 'Team A' : 'Team'}</span>
              <select value={teamCode} onChange={(event) => chooseTeam(event.target.value)}>
                {NFL_TEAMS.map(({ key, name }) => <option value={key} disabled={view === 'depth' && key === teamBCode} key={key}>{name}</option>)}
              </select>
            </label>
          )}
          {view === 'depth' && (
            <label>
              <span>Team B</span>
              <select value={teamBCode} onChange={(event) => {
                setOpponentCode(event.target.value);
                setMatchupSwapped(false);
                setSelectedPlayer(null);
              }}>
                {NFL_TEAMS.map(({ key, name }) => <option value={key} disabled={key === teamCode} key={key}>{name}</option>)}
              </select>
            </label>
          )}
          {view !== 'compare' && (
            <label>
              <span>Season</span>
              <select value={season} onChange={(event) => { setSeason(Number(event.target.value)); setSelectedPlayer(null); }}>
                {metadata.seasons.map((year) => <option value={year} key={year}>{year}</option>)}
              </select>
            </label>
          )}
          <div className="segmented-control" aria-label="View">
            <span>View</span>
            <div>
              <button className={view === 'depth' ? 'active' : ''} aria-pressed={view === 'depth'} type="button" onClick={() => chooseView('depth')}>Depth chart</button>
              <button className={view === 'list' ? 'active' : ''} aria-pressed={view === 'list'} type="button" onClick={() => chooseView('list')}>Player list</button>
              <button className={view === 'compare' ? 'active' : ''} aria-pressed={view === 'compare'} type="button" onClick={() => chooseView('compare')}>Compare</button>
            </div>
          </div>
        </section>

        {view !== 'compare' && seasonTeamCount > 0 && seasonTeamCount < 32 && (
          <div className="season-notice">
            <span className="notice-icon">i</span>
            <div>
              <h3>{season} snap coverage: {seasonTeamCount} of 32 teams</h3>
              <p>{rows.length ? 'Showing available regular-season games.' : `Snap counts for ${team.name} are not available in the current update.`}</p>
            </div>
          </div>
        )}

        {view === 'depth' ? (
          <section className="depth-section">
            <div className="section-heading matchup-heading">
              <h2 ref={matchupHeadingRef} tabIndex={-1}>Matchup formations</h2>
              <button className="matchup-main-swap" type="button" onClick={() => {
                setMatchupSwapped((current) => !current);
                setSelectedPlayer(null);
              }}><span aria-hidden="true">⇄</span> Switch sides</button>
            </div>
            {chartAvailable ? (
              <>
                <div className="chart-context">
                  <span>{metadata.depthChartSeason} current depth chart</span>
                  <span>{seasonHasSnaps ? `Showing ${season} snap totals` : `${season} snaps not available`}</span>
                </div>
                <MatchupField
                  key={`${offenseCode}:${defenseCode}`}
                  offense={fieldSide(offenseCode, 'offense', offenseFieldKey)}
                  defense={fieldSide(defenseCode, 'defense', defenseFieldKey)}
                  onResetPositions={() => resetPositions(offenseFieldKey, defenseFieldKey)}
                />
                {!compactFormation && depthCharts[teamCode] && (
                  <details className="desktop-depth-details">
                    <summary>{team.name} detailed depth charts</summary>
                    <div className="chart-actions">
                      <button className="reset-layout" type="button" onClick={() => resetPositions(layoutKey)} disabled={Object.keys(currentLayout).length === 0}>Reset positions</button>
                      {unitControl}
                    </div>
                    <DepthChart
                      chart={depthCharts[teamCode][unit]}
                      unit={unit}
                      customLayout={currentLayout}
                      onPositionMove={(positionName, coordinates) => savePosition(layoutKey, positionName, coordinates)}
                      {...depthPlayerProps}
                    />
                  </details>
                )}
              </>
            ) : (
              <div className="season-notice">
                <span className="notice-icon">!</span>
                <div>
                  <h3>Depth chart unavailable</h3>
                  <p>The current source file is missing a depth chart for this matchup.</p>
                </div>
              </div>
            )}
          </section>
        ) : view === 'compare' ? (
          <WeeklySnapComparison
            snapCounts={data.snapCounts}
            weeklySeasons={metadata.weeklySnapSeasons ?? []}
            initialSeason={season}
            initialTeam={teamCode}
            initialUnit={unit}
          />
        ) : (
          <PlayerList
            rows={rows}
            category={unit}
            unitControl={unitControl}
            search={search}
            position={position}
            onSearch={setSearch}
            onPosition={setPosition}
            onSelectPlayer={setSelectedPlayer}
          />
        )}
      </main>

      <footer>
        <span>Snap Atlas · NFL</span>
        <span>{metadata.rowCount.toLocaleString()} records · Generated {formatDate(metadata.generatedAt)}</span>
        <span>Sources: {[...new Set([metadata.sources.snapCounts, metadata.sources.depthCharts, metadata.sources.draft].filter(Boolean))].join(' & ')}</span>
      </footer>

      <PlayerPanel
        player={selectedPlayer}
        history={history}
        draftProfile={data.draftProfiles?.[draftProfileKey]}
        weeklySeasons={metadata.weeklySnapSeasons}
        initialUnit={selectedPlayer?.snapCategory ?? unit}
        onClose={() => setSelectedPlayer(null)}
      />
    </div>
  );
}

export default function App() {
  const [league, setLeague] = useStoredState(
    'snap-atlas-league',
    'nfl',
    (value) => ['nfl', 'college'].includes(value),
    window.location.hash === '#college' ? 'college' : undefined,
  );

  const chooseLeague = (nextLeague) => {
    setLeague(nextLeague);
    window.history.replaceState(null, '', nextLeague === 'college' ? '#college' : window.location.pathname);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return league === 'college'
    ? <CollegeApp onLeagueChange={chooseLeague} />
    : <NflApp onLeagueChange={chooseLeague} />;
}
