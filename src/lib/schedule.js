const SCOREBOARD = 'https://cdn.espn.com/core/';
const COLLEGE_ALIASES = {
  appstate: 'appalacian-state',
  miamioh: 'miami-university',
  miamiohio: 'miami-university',
  ucf: 'central-florida',
  ulmonroe: 'louisiana-monroe',
  uconn: 'connecticut',
};

function normalize(value) {
  return String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function teamLookup(league, teams) {
  const byName = new Map(teams.map((team) => [normalize(team.name), team]));
  if (league === 'nfl') {
    const byAbbreviation = new Map(teams.map((team) => [team.short, team]));
    return (team) => byName.get(normalize(team.displayName)) ?? byAbbreviation.get(team.abbreviation);
  }

  const byKey = new Map(teams.map((team) => [normalize(team.key), team]));
  return (team) => {
    const location = normalize(team.location);
    // Other ESPN programs share these city names.
    if (location === 'charlotte' || location === 'troy') {
      const mascot = location === 'charlotte' ? '49ers' : 'trojans';
      return normalize(team.name) === mascot ? byName.get(location) : undefined;
    }
    return byName.get(location) ?? byKey.get(normalize(COLLEGE_ALIASES[location] ?? location));
  };
}

export function weeklyGames(payload, league, teams) {
  if (!Array.isArray(payload?.events)) throw new Error('The scoreboard did not return a schedule.');

  const findTeam = teamLookup(league, teams);
  const games = payload.events.flatMap((event) => {
    const competition = event.competitions?.[0];
    const status = competition?.status?.type ?? event.status?.type;
    const live = status?.state === 'in';
    if (!live && (status?.state !== 'pre' || /CANCEL|POSTPON/i.test(status.name ?? ''))) return [];

    const away = competition?.competitors?.find((entry) => entry.homeAway === 'away');
    const home = competition?.competitors?.find((entry) => entry.homeAway === 'home');
    const awayTeam = away?.team && findTeam(away.team);
    const homeTeam = home?.team && findTeam(home.team);
    if (!event.id || !awayTeam || !homeTeam || awayTeam.key === homeTeam.key) return [];

    const kickoff = Date.parse(competition.date ?? event.date);
    return [{
      id: event.id,
      away: awayTeam,
      home: homeTeam,
      awayScore: away.score,
      homeScore: home.score,
      neutral: competition.neutralSite,
      live,
      status: status.shortDetail ?? status.detail,
      kickoff: Number.isFinite(kickoff) ? kickoff : null,
      timeKnown: competition.timeValid !== false,
    }];
  });

  return games.sort((a, b) => Number(b.live) - Number(a.live) || (a.kickoff ?? Infinity) - (b.kickoff ?? Infinity));
}

export async function loadWeeklyGames(league, signal) {
  const route = league === 'nfl'
    ? 'nfl/scoreboard?xhr=1'
    : 'college-football/scoreboard?xhr=1&group=80&limit=200';
  const response = await fetch(SCOREBOARD + route, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('The scoreboard is unavailable.');
  const { content } = await response.json();
  return content?.sbData;
}
