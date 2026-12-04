import { useEffect, useId, useRef, useState } from 'react';
import { formatPlayerName } from '../lib/data';

const OFFENSIVE_LINE = ['QT', 'LT', 'QG', 'LG', 'C', 'RG', 'SG', 'RT', 'ST', 'TE', 'TE-Y', 'TE-H'];
const DEFENSIVE_LINE = ['LDE', 'DE', 'LDT', 'DT', 'NT', 'RDT', 'RDE'];
const BACKFIELD = ['QB', 'RB', 'FB'];
const LEFT_RECEIVERS = ['LWR', 'WR-X'];
const RIGHT_RECEIVERS = ['RWR', 'WR-Z'];
const WIDE_POSITIONS = [...LEFT_RECEIVERS, ...RIGHT_RECEIVERS, 'LCB', 'RCB', 'FCB', 'BCB'];
const ARROW_VECTORS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

function positionsIn(chart, order) {
  return order.filter((position) => chart[position]?.length);
}

function formationRows(chart, unit) {
  const positions = Object.keys(chart).filter((position) => chart[position]?.length);
  if (unit === 'offense') {
    const slotReceivers = positions.filter((position) => (
      !OFFENSIVE_LINE.includes(position) && !BACKFIELD.includes(position)
      && !LEFT_RECEIVERS.includes(position) && !RIGHT_RECEIVERS.includes(position)
    ));
    return [
      positionsIn(chart, OFFENSIVE_LINE),
      [...positionsIn(chart, LEFT_RECEIVERS), ...slotReceivers, ...positionsIn(chart, RIGHT_RECEIVERS)],
      positionsIn(chart, ['QB']),
      positionsIn(chart, ['RB', 'FB']),
    ];
  }

  const safeties = positionsIn(chart, ['SS', 'BS', 'FS']);
  const corners = positionsIn(chart, ['LCB', 'FCB', 'CB', 'NB', 'HUSKY', 'STAR', 'RCB', 'BCB']);
  const secondLevel = positions.filter((position) => !DEFENSIVE_LINE.includes(position) && !safeties.includes(position) && !corners.includes(position));
  return [safeties, corners, secondLevel, positionsIn(chart, DEFENSIVE_LINE)];
}

function fieldCoordinates(marker, x, y) {
  const bounds = marker.closest('.compact-formation').getBoundingClientRect();
  const percent = (offset, length) => Math.max(0, Math.min(100, offset / length * 100));
  return [percent(x - bounds.left, bounds.width), percent(y - bounds.top, bounds.height)];
}

export default function MatchupField({ offense, defense, onResetPositions }) {
  const [selection, setSelection] = useState(null);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(null);
  const dragRef = useRef(null);
  const fieldRef = useRef(null);
  const detailsRef = useRef(null);
  const detailsId = useId();
  const instructionsId = useId();
  const selectedSide = selection?.unit === 'offense' ? offense : defense;
  const selectedPlayers = selectedSide.chart[selection?.position];
  const hasMovedPositions = [offense, defense].some((side) => Object.keys(side.layout ?? {}).length > 0);

  useEffect(() => {
    if (selection) detailsRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selection]);

  useEffect(() => {
    if (!selection || editing) return undefined;

    const clearOutsideSelection = ({ target }) => {
      if (!(target instanceof Element) || detailsRef.current?.contains(target)) return;
      const marker = target.closest('.formation-marker');
      if (marker && fieldRef.current?.contains(marker)) return;
      setSelection(null);
    };

    document.addEventListener('click', clearOutsideSelection, true);
    return () => document.removeEventListener('click', clearOutsideSelection, true);
  }, [editing, selection]);

  const startDrag = (event, unit, position) => {
    if (!editing || dragRef.current || !event.isPrimary || event.button !== 0) return;
    const marker = event.currentTarget;
    const bounds = marker.getBoundingClientRect();
    marker.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      unit,
      position,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - (bounds.left + bounds.width / 2),
      offsetY: event.clientY - (bounds.top + bounds.height / 2),
      coordinates: null,
    };
  };

  const moveDrag = (event) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    if (!drag.coordinates && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    drag.coordinates = fieldCoordinates(event.currentTarget, event.clientX - drag.offsetX, event.clientY - drag.offsetY);
    setPreview({ unit: drag.unit, position: drag.position, coordinates: drag.coordinates });
  };

  const finishDrag = (event, save) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setPreview(null);
    if (save && drag.coordinates) {
      const side = drag.unit === 'offense' ? offense : defense;
      side.onPositionMove(drag.position, drag.coordinates);
    }
  };

  const moveWithKeyboard = (event, side, position) => {
    const direction = ARROW_VECTORS[event.key];
    if (!editing || !direction) return;
    event.preventDefault();
    const step = event.shiftKey ? 16 : 4;
    const marker = event.currentTarget;
    const bounds = marker.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2 + step * direction[0];
    const y = bounds.top + bounds.height / 2 + step * direction[1];
    side.onPositionMove(position, fieldCoordinates(marker, x, y));
  };

  const renderSide = (side, unit) => (
    <div className={`compact-unit compact-unit-${unit}`} style={{ '--unit-color': side.color }} role="group" aria-label={`${side.name} ${unit}`}>
      <div className="compact-endzone" aria-hidden="true">
        <span>{unit}</span>
        <strong>{side.name}</strong>
      </div>
      <div className="compact-formation">
        {formationRows(side.chart, unit).filter((row) => row.length > 0).map((row) => (
          <div
            className={`compact-formation-row${row.some((position) => WIDE_POSITIONS.includes(position)) ? ' compact-formation-wide' : ''}`}
            style={{ '--row-size': row.length }}
            key={row[0]}
          >
            {row.map((position) => {
              const starter = side.chart[position][0];
              const name = formatPlayerName(starter.name);
              const selected = selection?.position === position && selection.unit === unit;
              const moving = preview?.position === position && preview.unit === unit;
              const coordinates = moving ? preview.coordinates : side.layout?.[position];
              return (
                <div className="formation-slot" key={position}>
                  <button
                    type="button"
                    className={`formation-marker${coordinates ? ' is-positioned' : ''}${moving ? ' is-moving' : ''}`}
                    style={coordinates ? { '--marker-left': `${coordinates[0]}%`, '--marker-top': `${coordinates[1]}%` } : undefined}
                    aria-label={`${editing ? 'Move ' : ''}${unit} ${position}, ${name}`}
                    aria-pressed={editing ? undefined : selected}
                    aria-controls={editing ? undefined : detailsId}
                    onClick={() => { if (!editing) setSelection({ unit, position }); }}
                    onPointerDown={(event) => startDrag(event, unit, position)}
                    onPointerMove={moveDrag}
                    onPointerUp={(event) => finishDrag(event, true)}
                    onPointerCancel={(event) => finishDrag(event, false)}
                    onLostPointerCapture={(event) => finishDrag(event, false)}
                    onKeyDown={(event) => moveWithKeyboard(event, side, position)}
                  >
                    <span className="marker-number">{starter.num ? `#${starter.num}` : '–'}</span>
                    <strong>{position}</strong>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <>
      <div className="compact-field-tools">
        <button type="button" className="compact-edit-button" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'Done editing' : 'Edit positions'}
        </button>
        {editing && <button type="button" disabled={!hasMovedPositions} onClick={onResetPositions}>Reset positions</button>}
        {editing && <p id={instructionsId}>Drag any position, or use the arrow keys, to move it on its side of the field.</p>}
      </div>
      <div
        className={`compact-field${editing ? ' is-editing' : ''}`}
        ref={fieldRef}
        role="group"
        aria-label="Offense and defense on the same field"
        aria-describedby={editing ? instructionsId : undefined}
      >
        {renderSide(defense, 'defense')}
        <div className="compact-scrimmage"><span>Line of scrimmage</span></div>
        {renderSide(offense, 'offense')}
      </div>
      <div className="compact-depth" id={detailsId} ref={detailsRef} aria-live="polite" hidden={editing}>
        {selectedPlayers ? (
          <>
            <h3>{selection.position} <span>{selectedSide.name} · {selection.unit}</span></h3>
            {selectedSide.renderPlayers(selection.position, selectedPlayers)}
          </>
        ) : <p>Tap a position to see its depth chart.</p>}
      </div>
    </>
  );
}
