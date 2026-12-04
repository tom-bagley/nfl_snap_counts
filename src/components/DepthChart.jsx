import { useCallback, useEffect, useMemo, useRef } from 'react';
import { formatPlayerName, normalizePlayerName, snapTotal } from '../lib/data';

const LAYOUT = {
  offense: {
    LWR: [8, 12], RWR: [92, 12], SWR: [24, 24], LT: [25, 52], LG: [35, 52], C: [50, 52], RG: [65, 52], RT: [75, 52],
    TE: [79, 37], QB: [50, 72], RB: [50, 90], FB: [66, 88],
  },
  defense: {
    LDE: [24, 18], DE: [24, 18], LDT: [39, 18], DT: [43, 18], NT: [50, 18], RDT: [61, 18], RDE: [76, 18],
    LOLB: [15, 42], WLB: [31, 42], LILB: [41, 42], MLB: [50, 42], RILB: [59, 42], ROLB: [85, 42],
    LCB: [10, 69], NB: [50, 63], SS: [36, 81], FS: [64, 81], RCB: [90, 69],
  },
};

function fallbackPosition(index, total) {
  const columns = Math.min(4, total);
  const column = index % columns;
  const row = Math.floor(index / columns);
  return [14 + column * 24, 18 + row * 25];
}

function matchByName(rowsByName, name, teamCode) {
  const matches = rowsByName.get(normalizePlayerName(name)) ?? [];
  if (matches.length === 1) return matches[0];
  const onTeam = matches.filter((row) => row.teams.includes(teamCode));
  return onTeam.length === 1 ? onTeam[0] : undefined;
}

function PlayerLine({ player, position, snapRow, historyRow, season, teamCode, category, starter, emptySeason, onSelect }) {
  const hasStats = Boolean(snapRow);
  const historicalSelection = !hasStats && historyRow ? {
    ...historyRow,
    id: `depth-${season}-${teamCode}-${historyRow.playerKey}`,
    playerName: formatPlayerName(player.name),
    normalizedName: normalizePlayerName(player.name),
    position,
    season,
    team: teamCode,
    offense: 0,
    defense: 0,
    specialTeams: 0,
  } : null;
  const selectedRow = snapRow ?? historicalSelection ?? {
    playerKey: player.playerId,
    playerName: formatPlayerName(player.name),
    position,
    season,
    team: teamCode,
    snapTotalsUnavailable: true,
  };
  const matchedTeamRow = [snapRow, historyRow].find((row) => row?.teams.includes(teamCode));
  const draftProfileKey = player.playerId ?? matchedTeamRow?.playerKey ?? null;
  const snapLabel = hasStats
    ? `${snapTotal(snapRow, category).toLocaleString()} snaps`
    : emptySeason ? '0 snaps' : 'Stats not matched';
  return (
    <button
      className={`depth-player ${starter ? 'is-starter' : ''}`}
      type="button"
      onClick={() => onSelect({ ...selectedRow, draftProfileKey, snapCategory: category })}
      title={hasStats
        ? `View ${formatPlayerName(player.name)} history`
        : historyRow ? `View ${formatPlayerName(player.name)} past seasons`
          : `View ${formatPlayerName(player.name)} profile`}
    >
      <span className="jersey-number">{player.num || '—'}</span>
      <span className="depth-player-copy">
        <strong>{formatPlayerName(player.name)}</strong>
        <small>{snapLabel}</small>
      </span>
    </button>
  );
}

export function useNflDepthRows(rows, historyRows) {
  const current = useMemo(() => {
    const grouped = new Map();
    rows.forEach((row) => {
      const matches = grouped.get(row.normalizedName) ?? [];
      matches.push(row);
      grouped.set(row.normalizedName, matches);
    });
    return { byName: grouped, byId: new Map(rows.map((row) => [row.playerKey, row])) };
  }, [rows]);
  const history = useMemo(() => {
    const byPlayer = new Map();
    historyRows?.forEach((row) => {
      const playerNameKey = `${row.playerKey}|${row.normalizedName}`;
      const existing = byPlayer.get(playerNameKey);
      if (!existing) byPlayer.set(playerNameKey, { ...row, teams: [row.team] });
      else {
        if (row.season > existing.season) Object.assign(existing, row);
        if (!existing.teams.includes(row.team)) existing.teams.push(row.team);
      }
    });
    const grouped = new Map();
    const byId = new Map();
    byPlayer.forEach((row) => {
      const matches = grouped.get(row.normalizedName) ?? [];
      matches.push(row);
      grouped.set(row.normalizedName, matches);
      if (!byId.has(row.playerKey) || byId.get(row.playerKey).season < row.season) byId.set(row.playerKey, row);
    });
    return { byName: grouped, byId };
  }, [historyRows]);
  return { current, history };
}

export function NflDepthPlayers({ players, position, playerRows, teamCode, ...props }) {
  return players.map((player, index) => (
    <PlayerLine
      key={`${player.num}-${player.name}`}
      player={player}
      position={position}
      snapRow={player.playerId ? playerRows.current.byId.get(player.playerId) : matchByName(playerRows.current.byName, player.name, teamCode)}
      historyRow={player.playerId ? playerRows.history.byId.get(player.playerId) : matchByName(playerRows.history.byName, player.name, teamCode)}
      teamCode={teamCode}
      starter={index === 0}
      {...props}
    />
  ));
}

export default function DepthChart({ chart, unit, customLayout, onPositionMove, ...playerProps }) {
  const fieldRef = useRef(null);
  const dragRef = useRef(null);
  const positions = Object.entries(chart ?? {});

  const finishDrag = useCallback((event) => {
    const drag = dragRef.current;
    if (!drag || (event?.pointerId !== undefined && drag.pointerId !== event.pointerId)) return;

    dragRef.current = null;
    drag.element?.classList.remove('is-dragging');
    document.body.classList.remove('is-position-dragging');
    if (drag.handle?.hasPointerCapture?.(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    if (drag.coordinates) onPositionMove(drag.position, drag.coordinates);
  }, [onPositionMove]);

  useEffect(() => {
    window.addEventListener('blur', finishDrag);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      window.removeEventListener('blur', finishDrag);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      finishDrag();
    };
  }, [finishDrag]);

  const moveDrag = (event) => {
    if (!dragRef.current || !fieldRef.current) return;
    if (event.pointerId !== dragRef.current.pointerId) return;
    event.preventDefault();
    const bounds = fieldRef.current.getBoundingClientRect();
    const left = Math.max(4, Math.min(96, ((event.clientX - bounds.left) / bounds.width) * 100));
    const top = Math.max(7, Math.min(93, ((event.clientY - bounds.top) / bounds.height) * 100));
    const coordinates = [Number(left.toFixed(2)), Number(top.toFixed(2))];
    dragRef.current.coordinates = coordinates;
    dragRef.current.element?.style.setProperty('--left', `${coordinates[0]}%`);
    dragRef.current.element?.style.setProperty('--top', `${coordinates[1]}%`);
  };

  const startDrag = (event, position) => {
    if (window.matchMedia('(max-width: 1100px)').matches) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    const element = event.currentTarget.closest('.position-group');
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic events and older browsers can reject capture; local handlers still provide cleanup.
    }
    dragRef.current = { position, element, handle: event.currentTarget, pointerId: event.pointerId, coordinates: null };
    element?.classList.add('is-dragging');
    document.body.classList.add('is-position-dragging');
  };

  const moveWithKeyboard = (event, position, currentPosition) => {
    const distance = event.shiftKey ? 5 : 1;
    const movement = {
      ArrowLeft: [-distance, 0], ArrowRight: [distance, 0], ArrowUp: [0, -distance], ArrowDown: [0, distance],
    }[event.key];
    if (!movement) return;
    event.preventDefault();
    onPositionMove(position, [
      Math.max(4, Math.min(96, currentPosition[0] + movement[0])),
      Math.max(7, Math.min(93, currentPosition[1] + movement[1])),
    ]);
  };

  return (
    <section className={`field field-${unit}`} aria-label={`${unit} depth chart`} ref={fieldRef}>
      <div className="field-markings" aria-hidden="true">
        <span>20</span><span>30</span><span>40</span><span>50</span><span>40</span><span>30</span><span>20</span>
      </div>
      <div className="formation">
        {positions.map(([position, players], index) => {
          const positionCoordinates = customLayout?.[position] ?? LAYOUT[unit]?.[position] ?? fallbackPosition(index, positions.length);
          const [left, top] = positionCoordinates;
          return (
            <article className="position-group" style={{ '--left': `${left}%`, '--top': `${top}%` }} key={position}>
              <button
                className="position-heading"
                type="button"
                aria-label={`Move ${position} position`}
                title="Drag to move · Arrow keys for fine adjustment"
                onPointerDown={(event) => startDrag(event, position)}
                onPointerMove={moveDrag}
                onPointerUp={finishDrag}
                onPointerCancel={finishDrag}
                onLostPointerCapture={finishDrag}
                onKeyDown={(event) => moveWithKeyboard(event, position, positionCoordinates)}
              >
                <span>{position}</span>
                <small><span className="drag-glyph" aria-hidden="true">✥</span>{players.length} deep</small>
              </button>
              <div className="depth-stack">
                <NflDepthPlayers players={players} position={position} category={unit} {...playerProps} />
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
