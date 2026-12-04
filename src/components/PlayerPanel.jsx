import { useEffect, useId, useState } from 'react';
import { teamFor } from '../lib/teams';
import usePageScrollLock from '../hooks/usePageScrollLock';
import WeeklySnapCalendar from './WeeklySnapCalendar';

function DraftDetails({ profile }) {
  const draft = profile?.draft;
  return (
    <section className="player-draft" aria-labelledby="player-draft-title">
      <h3 id="player-draft-title">NFL draft</h3>
      {draft ? (
        <>
          <p className="player-draft-result">{draft.year} · Round {draft.round}{draft.pick ? ` · Pick ${draft.pick}` : ''}</p>
          <dl>
            <div><dt>{draft.from ? 'Drafted from' : 'College'}</dt><dd>{draft.from ?? profile.college ?? 'Unavailable'}</dd></div>
            {draft.team && <div><dt>Drafted by</dt><dd>{draft.team}</dd></div>}
          </dl>
        </>
      ) : (
        <>
          <p className="player-draft-result">{profile?.undrafted ? 'Undrafted' : 'Draft details unavailable'}</p>
          {profile?.college && <dl><div><dt>College</dt><dd>{profile.college}</dd></div></dl>}
        </>
      )}
    </section>
  );
}

function SeasonHistory({ rows, weeklySeasons, initialUnit }) {
  const [openRow, setOpenRow] = useState(null);
  const calendarId = useId();

  return (
    <div className="history-list">
      {rows.map((row) => {
        const team = teamFor(row.team);
        const open = openRow === row.id;
        return (
          <div key={row.id}>
            <button
              className="history-row"
              type="button"
              title="View weekly snap percentages"
              aria-expanded={open}
              aria-controls={open ? calendarId : undefined}
              onClick={() => setOpenRow(open ? null : row.id)}
            >
              <span className="history-season">{row.season}</span>
              <span className="history-team" style={{ '--team-color': team.primary }}>{team.short}</span>
              <span className="history-position">{row.position}</span>
              <span className="history-totals">
                <span><small>OFF</small><strong>{row.offense.toLocaleString()}</strong></span>
                <span><small>DEF</small><strong>{row.defense.toLocaleString()}</strong></span>
                <span><small>ST</small><strong>{row.specialTeams.toLocaleString()}</strong></span>
              </span>
              <span className="history-chevron" aria-hidden="true" />
            </button>
            {open && (
              <WeeklySnapCalendar
                id={calendarId}
                season={row.season}
                playerKey={row.playerKey}
                available={weeklySeasons.includes(row.season)}
                initialUnit={initialUnit}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function PlayerPanel({ player, history, draftProfile, weeklySeasons = [], initialUnit, onClose }) {
  usePageScrollLock(Boolean(player));

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  if (!player) return null;
  const sortedHistory = [...history].sort((left, right) => right.season - left.season || right.offense - left.offense);

  return (
    <div className="panel-layer" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="player-panel" role="dialog" aria-modal="true" aria-labelledby="player-panel-title">
        <button className="close-button" type="button" onClick={onClose} aria-label="Close player details">×</button>
        <p className="eyebrow">Player history</p>
        <div className="panel-title-row">
          <span className="panel-position">{player.position}</span>
          <div>
            <h2 id="player-panel-title">{player.playerName}</h2>
            <p>{sortedHistory.length ? `${sortedHistory.length} team-season record${sortedHistory.length === 1 ? '' : 's'}` : 'Snap history unavailable'}</p>
          </div>
        </div>

        <DraftDetails profile={draftProfile} />
        {!player.snapTotalsUnavailable && (
          <div className="panel-stats">
            <div><strong>{player.offense.toLocaleString()}</strong><span>Offense</span></div>
            <div><strong>{player.defense.toLocaleString()}</strong><span>Defense</span></div>
            <div><strong>{player.specialTeams.toLocaleString()}</strong><span>Special teams</span></div>
          </div>
        )}

        {sortedHistory.length > 0 && <SeasonHistory rows={sortedHistory} weeklySeasons={weeklySeasons} initialUnit={initialUnit} />}
      </aside>
    </div>
  );
}
