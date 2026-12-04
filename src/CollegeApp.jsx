import { useEffect, useMemo, useRef, useState } from 'react';
import CollegeDepthChart, { CollegeDepthPlayers } from './components/CollegeDepthChart';
import CollegeMultiview from './components/CollegeMultiview';
import CollegePlayerList from './components/CollegePlayerList';
import CollegePlayerPanel from './components/CollegePlayerPanel';
import MatchupField from './components/MatchupField';
import WeeklyGames from './components/WeeklyGames';
import { loadCollegeData } from './lib/college';
import { formatDate } from './lib/data';
import useCompactFormation from './hooks/useCompactFormation';
import useStoredState from './hooks/useStoredState';

const LAYOUT_STORAGE_KEY = 'snap-atlas-college-position-layouts';
const isTeamKey = (value) => typeof value === 'string';
const isMultiviewSelection = (value) => Array.isArray(value)
  && value.length === 8
  && value.every(isTeamKey)
  && new Set(value.filter(Boolean)).size === value.filter(Boolean).length;

function loadSavedLayouts() {
  try { return JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY)) ?? {}; } catch { return {}; }
}

function LoadingState() {
  return <main className="status-page"><div className="loader" aria-hidden="true"><span /><span /><span /></div><h1>Loading college football</h1><p>Preparing depth charts and recruiting profiles.</p></main>;
}

function ErrorState({ message }) {
  return <main className="status-page"><div className="error-mark">!</div><h1>We couldn’t load college data</h1><p>{message}</p><p className="status-hint">Run <code>npm run collect:college-data -- 2026</code> and refresh.</p></main>;
}

function playersOnChart(team, playersById) {
  if (!team) return [];
  const unique = new Map();
  ['offense', 'defense'].forEach((chartUnit) => Object.entries(team.depthCharts[chartUnit]).forEach(([position, depthPlayers]) => {
    depthPlayers.forEach((depthPlayer) => {
      const roster = playersById.get(depthPlayer.playerId);
      const key = roster?.id ?? depthPlayer.normalizedName;
      if (!unique.has(key)) unique.set(key, {
        ...(roster ?? {}),
        id: key,
        name: roster?.name ?? depthPlayer.name,
        position: roster?.position ?? position,
        jerseyNumber: depthPlayer.num || roster?.jerseyNumber,
        classRank: depthPlayer.classRank || roster?.classRank,
        isTransfer: depthPlayer.isTransfer,
        teamKey: team.key,
        teamName: team.name,
        teamPrimary: team.primary,
      });
      else if (depthPlayer.isTransfer) unique.get(key).isTransfer = true;
    });
  }));
  return [...unique.values()];
}

export default function CollegeApp({ onLeagueChange }) {
  const compactFormation = useCompactFormation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [teamKey, setTeamKey] = useStoredState('snap-atlas-college-team-a', 'alabama', isTeamKey);
  const [opponentKey, setOpponentKey] = useStoredState('snap-atlas-college-team-b', 'georgia', isTeamKey);
  const [matchupSwapped, setMatchupSwapped] = useStoredState('snap-atlas-college-swapped', false, (value) => typeof value === 'boolean');
  const [view, setView] = useStoredState('snap-atlas-college-view', 'depth', (value) => ['depth', 'list', 'multiview'].includes(value));
  const [talentScope, setTalentScope] = useStoredState('snap-atlas-college-talent-scope', 'a', (value) => ['a', 'b', 'both'].includes(value));
  const [multiviewTeamKeys, setMultiviewTeamKeys] = useStoredState('snap-atlas-college-multiview-teams', ['alabama', 'georgia', '', '', '', '', '', ''], isMultiviewSelection);
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [savedLayouts, setSavedLayouts] = useState(loadSavedLayouts);
  const matchupHeadingRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    loadCollegeData(controller.signal).then(setData).catch((caught) => {
      if (caught.name !== 'AbortError') setError(caught.message);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!data) return;
    const available = new Set(data.teams.map((item) => item.key));
    const firstTeam = available.has(teamKey) ? teamKey : data.teams[0]?.key;
    if (firstTeam !== teamKey) setTeamKey(firstTeam);
    if (!available.has(opponentKey) || opponentKey === firstTeam) {
      setOpponentKey(data.teams.find((item) => item.key !== firstTeam)?.key);
    }
    setMultiviewTeamKeys((current) => {
      const seen = new Set();
      const valid = current.map((key) => {
        if (!available.has(key) || seen.has(key)) return '';
        seen.add(key);
        return key;
      });
      return valid.every((key, index) => key === current[index]) ? current : valid;
    });
  }, [data, opponentKey, setMultiviewTeamKeys, setOpponentKey, setTeamKey, teamKey]);

  const team = data?.teams.find((item) => item.key === teamKey) ?? data?.teams[0];
  const opponent = data?.teams.find((item) => item.key === opponentKey) ?? data?.teams.find((item) => item.key !== team?.key);
  const playersById = useMemo(() => new Map((team?.players ?? []).map((player) => [player.id, player])), [team]);
  const opponentPlayersById = useMemo(() => new Map((opponent?.players ?? []).map((player) => [player.id, player])), [opponent]);
  const chartPlayers = useMemo(() => playersOnChart(team, playersById), [playersById, team]);
  const opponentChartPlayers = useMemo(() => playersOnChart(opponent, opponentPlayersById), [opponent, opponentPlayersById]);
  const talentPlayers = useMemo(() => talentScope === 'both'
    ? [...chartPlayers, ...opponentChartPlayers]
    : talentScope === 'b' ? opponentChartPlayers : chartPlayers,
  [chartPlayers, opponentChartPlayers, talentScope]);
  const multiviewTeams = useMemo(() => multiviewTeamKeys.map((key) => data?.teams.find((item) => item.key === key)).filter(Boolean), [data, multiviewTeamKeys]);
  const multiviewPlayerCount = useMemo(() => multiviewTeams.reduce((total, item) => total + item.players.length, 0), [multiviewTeams]);
  const multiviewPffCount = useMemo(() => multiviewTeams.reduce((total, item) => total + item.players.filter((player) => player.pffBigBoard).length, 0), [multiviewTeams]);

  if (error) return <ErrorState message={error} />;
  if (!data || !team || !opponent) return <LoadingState />;

  const rankedProspects = new Set([...chartPlayers, ...opponentChartPlayers].filter((player) => player.pffBigBoard).map((player) => `${player.pffBigBoard.rank}-${player.name}`)).size;
  const groupedTeams = data.conferences.map((conference) => [conference, data.teams.filter((item) => item.conference === conference)]);
  const offenseTeam = matchupSwapped ? opponent : team;
  const defenseTeam = matchupSwapped ? team : opponent;
  const offensePlayersById = matchupSwapped ? opponentPlayersById : playersById;
  const defensePlayersById = matchupSwapped ? playersById : opponentPlayersById;
  const offenseChartPlayers = matchupSwapped ? opponentChartPlayers : chartPlayers;
  const defenseChartPlayers = matchupSwapped ? chartPlayers : opponentChartPlayers;
  const offenseLayoutKey = `${offenseTeam.key}:offense`;
  const defenseLayoutKey = `${defenseTeam.key}:defense`;
  const offenseLayout = savedLayouts[offenseLayoutKey] ?? {};
  const defenseLayout = savedLayouts[defenseLayoutKey] ?? {};
  const talentTeamName = talentScope === 'both'
    ? `${team.name} & ${opponent.name}`
    : talentScope === 'b' ? `${opponent.name} ${opponent.mascot}` : `${team.name} ${team.mascot}`;
  const talentViewLabel = talentScope === 'both' ? 'A + B talent' : talentScope === 'b' ? 'Team B talent' : 'Team A talent';

  const updateMultiviewTeam = (slotIndex, nextKey) => {
    setMultiviewTeamKeys((current) => {
      if (nextKey && current.some((key, index) => key === nextKey && index !== slotIndex)) return current;
      return current.map((key, index) => index === slotIndex ? nextKey : key);
    });
    setSelectedPlayer(null);
  };

  const savePosition = (layoutKey, position, coordinates) => {
    setSavedLayouts((existing) => {
      const next = { ...existing, [layoutKey]: { ...(existing[layoutKey] ?? {}), [position]: coordinates } };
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

  const fieldSide = (sideTeam, side, roster, layoutKey) => ({
    name: sideTeam.name,
    color: sideTeam.primary,
    chart: sideTeam.depthCharts[side],
    layout: savedLayouts[layoutKey],
    onPositionMove: (position, coordinates) => savePosition(layoutKey, position, coordinates),
    renderPlayers: (position, players) => (
      <CollegeDepthPlayers players={players} position={position} playersById={roster} onSelect={setSelectedPlayer} />
    ),
  });

  const teamOptions = (excludedKey) => groupedTeams.map(([conference, teams]) => (
    <optgroup label={conference} key={conference}>
      {teams.map((item) => <option value={item.key} disabled={item.key === excludedKey} key={item.key}>{item.name} {item.mascot}</option>)}
    </optgroup>
  ));
  const chooseGame = ({ away, home }) => {
    setTeamKey(away.key);
    setOpponentKey(home.key);
    setMatchupSwapped(false);
    setSelectedPlayer(null);
    setView('depth');
  };

  return (
    <div className="app-shell college-shell matchup-shell" style={{ '--team-primary': offenseTeam.primary, '--team-secondary': offenseTeam.secondary }}>
      <header className="site-header">
        <a className="brand" href="#top" aria-label="Snap Atlas home"><span className="brand-mark">SA</span><span><strong>SNAP ATLAS</strong><small>Football personnel intelligence</small></span></a>
        <div className="header-tools">
          <div className="league-switch" role="group" aria-label="League">
            <button type="button" onClick={() => onLeagueChange('nfl')}>NFL</button>
            <button className="active" type="button">College</button>
          </div>
          <div className="data-stamp"><span className="live-dot" />{data.metadata.season} depth charts · On3 talent{data.metadata.pffBigBoardDraftYear ? ` · ${data.metadata.pffBigBoardDraftYear} PFF board` : ''}</div>
        </div>
      </header>

      <main id="top">
        <section className={`team-hero college-hero matchup-hero ${view === 'multiview' ? 'multiview-hero' : ''}`}>
          <div className="hero-glow" />
          <div className="team-monogram" aria-hidden="true">{view === 'multiview' ? '4×' : `${team.abbreviation}/${opponent.abbreviation}`}</div>
          {view === 'multiview' ? <>
            <div className="hero-copy"><p className="eyebrow">Four screens · Eight teams · {data.metadata.season}</p><h1>College talent multiview</h1><p>Build four two-team screens and rank every selected roster in one live board.</p></div>
            <div className="hero-metrics">
              <div><strong>{multiviewTeams.length}</strong><span>Teams selected</span></div>
              <div><strong>{multiviewPlayerCount.toLocaleString()}</strong><span>Players ranked</span></div>
              <div><strong>{multiviewPffCount}</strong><span>PFF prospects</span></div>
            </div>
          </> : <>
            <div className="hero-copy"><p className="eyebrow">{team.conference} vs {opponent.conference} · {data.metadata.season}</p><h1>{team.name} vs {opponent.name}</h1><p>Put either offense against the other defense, then swap sides with one click.</p></div>
            <div className="hero-metrics">
              <div><strong>{chartPlayers.length}</strong><span>{team.abbreviation} chart players</span></div>
              <div><strong>{opponentChartPlayers.length}</strong><span>{opponent.abbreviation} chart players</span></div>
              <div><strong>{rankedProspects}</strong><span>PFF prospects in matchup</span></div>
            </div>
          </>}
        </section>

        <WeeklyGames league="college" teams={data.teams} onSelectGame={chooseGame} matchupHeadingRef={matchupHeadingRef} />
        <section className={`control-deck college-controls matchup-controls ${view === 'multiview' ? 'is-multiview' : ''}`} aria-label="College view controls">
          {view !== 'multiview' && <>
            <label><span>Team A</span><select value={team.key} onChange={(event) => { setTeamKey(event.target.value); setMatchupSwapped(false); setSelectedPlayer(null); }}>{teamOptions(opponent.key)}</select></label>
            <label><span>Team B</span><select value={opponent.key} onChange={(event) => { setOpponentKey(event.target.value); setMatchupSwapped(false); setSelectedPlayer(null); }}>{teamOptions(team.key)}</select></label>
          </>}
          <div className="segmented-control college-view-control" aria-label="View"><span>View</span><div><button className={view === 'depth' ? 'active' : ''} type="button" onClick={() => setView('depth')}>Matchup</button><button className={view === 'list' ? 'active' : ''} type="button" onClick={() => setView('list')}>{talentViewLabel}</button><button className={view === 'multiview' ? 'active' : ''} type="button" onClick={() => setView('multiview')}>Multiview</button></div></div>
        </section>

        {view === 'depth' ? (
          <section className="depth-section matchup-depth-section">
            <div className="section-heading matchup-heading">
              <h2 ref={matchupHeadingRef} tabIndex={-1}>Matchup formations</h2>
              <button className="matchup-main-swap" type="button" onClick={() => {
                setMatchupSwapped((current) => !current);
                setSelectedPlayer(null);
              }}><span aria-hidden="true">⇄</span> Switch sides</button>
            </div>
            <MatchupField
              key={`${offenseTeam.key}:${defenseTeam.key}`}
              offense={fieldSide(offenseTeam, 'offense', offensePlayersById, `${offenseLayoutKey}:compact`)}
              defense={fieldSide(defenseTeam, 'defense', defensePlayersById, `${defenseLayoutKey}:compact`)}
              onResetPositions={() => resetPositions(`${offenseLayoutKey}:compact`, `${defenseLayoutKey}:compact`)}
            />
            {!compactFormation && (
              <details className="desktop-depth-details">
                <summary>Detailed depth charts</summary>
                <div className="matchup-unit" style={{ '--team-primary': offenseTeam.primary, '--team-secondary': offenseTeam.secondary }}>
                  <div className="matchup-unit-heading"><div><span>Offense</span><strong>{offenseTeam.name} {offenseTeam.mascot}</strong></div><button className="reset-layout" type="button" onClick={() => resetPositions(offenseLayoutKey)} disabled={!Object.keys(offenseLayout).length}>Reset positions</button></div>
                  <div className="chart-context"><span>{data.metadata.season} offense</span><span>{offenseChartPlayers.length} unique players mapped</span><span className="drag-instruction">Drag a position label to customize the formation</span></div>
                  <CollegeDepthChart chart={offenseTeam.depthCharts.offense} unit="offense" playersById={offensePlayersById} customLayout={offenseLayout} onPositionMove={(position, coordinates) => savePosition(offenseLayoutKey, position, coordinates)} onSelectPlayer={setSelectedPlayer} />
                </div>
                <div className="matchup-divider" aria-hidden="true"><span>{offenseTeam.abbreviation}</span><strong>OFFENSE / DEFENSE</strong><span>{defenseTeam.abbreviation}</span></div>
                <div className="matchup-unit" style={{ '--team-primary': defenseTeam.primary, '--team-secondary': defenseTeam.secondary }}>
                  <div className="matchup-unit-heading"><div><span>Defense</span><strong>{defenseTeam.name} {defenseTeam.mascot}</strong></div><button className="reset-layout" type="button" onClick={() => resetPositions(defenseLayoutKey)} disabled={!Object.keys(defenseLayout).length}>Reset positions</button></div>
                  <div className="chart-context"><span>{data.metadata.season} defense</span><span>{defenseChartPlayers.length} unique players mapped</span><span className="drag-instruction">Drag a position label to customize the formation</span></div>
                  <CollegeDepthChart chart={defenseTeam.depthCharts.defense} unit="defense" playersById={defensePlayersById} customLayout={defenseLayout} onPositionMove={(position, coordinates) => savePosition(defenseLayoutKey, position, coordinates)} onSelectPlayer={setSelectedPlayer} />
                </div>
              </details>
            )}
          </section>
        ) : view === 'list' ? <CollegePlayerList players={talentPlayers} teamName={talentTeamName} scope={talentScope} onScopeChange={setTalentScope} teamAName={team.name} teamBName={opponent.name} onSelectPlayer={setSelectedPlayer} />
          : <CollegeMultiview teams={data.teams} conferences={data.conferences} teamKeys={multiviewTeamKeys} onTeamChange={updateMultiviewTeam} onSelectPlayer={setSelectedPlayer} />}
      </main>

      <footer><span>Snap Atlas · College Football</span><span>{data.metadata.teamCount} teams · {data.metadata.rosterPlayerCount.toLocaleString()} roster players · Generated {formatDate(data.metadata.generatedAt)}</span><span>Sources: Ourlads, On3 &amp; PFF</span></footer>
      <CollegePlayerPanel player={selectedPlayer} onClose={() => setSelectedPlayer(null)} />
    </div>
  );
}
