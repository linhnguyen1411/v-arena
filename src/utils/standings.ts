import type { TournamentMatch, TournamentTeam } from '../types/index.ts';

function scorePointDifference(score: string | null | undefined): number | null {
  if (!score) return null;
  let total = 0;
  let found = false;
  for (const setScore of score.split(',')) {
    const parts = setScore.trim().split('-');
    if (parts.length !== 2) continue;
    const left = Number(parts[0].trim());
    const right = Number(parts[1].trim());
    if (!Number.isFinite(left) || !Number.isFinite(right)) continue;
    total += Math.trunc(left) - Math.trunc(right);
    found = true;
  }
  return found ? total : null;
}

function orderTiedTeams(
  tied: TournamentTeam[],
  matches: TournamentMatch[]
): TournamentTeam[] {
  const tiedIds = new Set(tied.map((team) => team.id));
  const h2hPoints = new Map<number, number>();
  const h2hDiff = new Map<number, number>();
  tied.forEach((team) => {
    h2hPoints.set(team.id, 0);
    h2hDiff.set(team.id, 0);
  });
  for (const match of matches) {
    if (match.stage !== 'group' || match.status !== 'completed') continue;
    if (!match.team1Id || !match.team2Id || !match.winnerTeamId) continue;
    if (!tiedIds.has(match.team1Id) || !tiedIds.has(match.team2Id)) continue;
    if (match.winnerTeamId !== match.team1Id && match.winnerTeamId !== match.team2Id) continue;
    h2hPoints.set(match.winnerTeamId, (h2hPoints.get(match.winnerTeamId) ?? 0) + 3);
    const diff = scorePointDifference(match.score);
    if (diff !== null) {
      h2hDiff.set(match.team1Id, (h2hDiff.get(match.team1Id) ?? 0) + diff);
      h2hDiff.set(match.team2Id, (h2hDiff.get(match.team2Id) ?? 0) - diff);
    }
  }
  return tied.slice().sort((a, b) => {
    const pointsDiff = (h2hPoints.get(b.id) ?? 0) - (h2hPoints.get(a.id) ?? 0);
    if (pointsDiff !== 0) return pointsDiff;
    const diffDiff = (h2hDiff.get(b.id) ?? 0) - (h2hDiff.get(a.id) ?? 0);
    if (diffDiff !== 0) return diffDiff;
    return a.id - b.id;
  });
}

export function sortGroupStandings(
  teams: TournamentTeam[],
  matches: TournamentMatch[]
): TournamentTeam[] {
  const ordered = teams
    .slice()
    .sort(
      (a, b) =>
        b.points - a.points || (b.pointDifference ?? 0) - (a.pointDifference ?? 0)
    );
  const result: TournamentTeam[] = [];
  let index = 0;
  while (index < ordered.length) {
    let end = index + 1;
    while (
      end < ordered.length &&
      ordered[end].points === ordered[index].points &&
      (ordered[end].pointDifference ?? 0) === (ordered[index].pointDifference ?? 0)
    ) {
      end += 1;
    }
    const cluster = ordered.slice(index, end);
    result.push(...(cluster.length > 1 ? orderTiedTeams(cluster, matches) : cluster));
    index = end;
  }
  return result;
}
