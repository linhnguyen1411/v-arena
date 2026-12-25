import React, { useMemo, useState } from 'react';
import { Radio, Trophy, WifiOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useLiveStream } from '../hooks/useLiveStream.ts';
import { getAuthHeaders } from '../services/api.ts';
import type { LiveSnapshot } from '../types/index.ts';

interface LiveScoresBannerProps {
  clubId: number;
  clubSlug: string;
  publicAccess?: boolean;
}

export const LiveScoresBanner: React.FC<LiveScoresBannerProps> = ({ clubId, publicAccess = false }) => {
  const { getAccessTokenForClub } = useAuth();
  const token = getAccessTokenForClub(clubId);
  const [liveMatches, setLiveMatches] = useState<Record<number, LiveSnapshot>>({});

  const stream = useLiveStream({
    url: `/api/clubs/${clubId}/live/stream`,
    headers: getAuthHeaders(token),
    enabled: Boolean(clubId && (token || publicAccess)),
    stopOnEvents: ['expired', 'access_revoked'],
    onEvent: (event, data) => {
      if (event === 'snapshot') {
        const list: LiveSnapshot[] = Array.isArray(data?.liveMatches) ? data.liveMatches : [];
        const next: Record<number, LiveSnapshot> = {};
        for (const item of list) {
          if (item && item.status === 'live') next[item.id] = item;
        }
        setLiveMatches(next);
        return;
      }
      if (event === 'live_update' && data && typeof data === 'object') {
        const item = data as LiveSnapshot;
        if (typeof item.id !== 'number') return;
        setLiveMatches(current => {
          if (item.status !== 'live') {
            if (!(item.id in current)) return current;
            const next = { ...current };
            delete next[item.id];
            return next;
          }
          const existing = current[item.id];
          if (existing && item.seq < existing.seq) return current;
          return { ...current, [item.id]: item };
        });
      }
    },
  });

  const items = useMemo(
    () =>
      Object.values(liveMatches).sort((a, b) => (b.id > a.id ? 1 : -1)),
    [liveMatches]
  );

  if (stream.fatal) return null;
  if (items.length === 0) return null;

  return (
    <section
      className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/5 p-3 space-y-2"
      data-testid="live-scores-banner"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-rose-300">
          <Radio className="w-4 h-4 animate-pulse" />
          Đang thi đấu trực tiếp ({items.length})
        </h2>
        {stream.status !== 'live' && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-300">
            <WifiOff className="w-3.5 h-3.5" />
            Đang nối lại kênh trực tiếp…
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map(item => {
          const current =
            item.state?.periods?.[item.state.currentPeriod] || [item.score.team1, item.score.team2];
          return (
            <a
              key={item.id}
              href={`/live/${item.id}?club=${clubId}`}
              className="rounded-xl border border-slate-800 bg-slate-950/70 hover:border-rose-500/40 px-3 py-2.5 flex items-center gap-3 transition"
              data-testid={`live-banner-card-${item.id}`}
            >
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1">
                  {item.kind === 'tournament' ? (
                    <>
                      <Trophy className="w-3 h-3" />
                      {item.tournamentName || 'Giải đấu'} · {item.title || 'Trận đấu'}
                    </>
                  ) : (
                    <>{item.title || 'Trận đấu CLB'}</>
                  )}
                </p>
                <div className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-2 text-xs">
                  <span className="truncate font-bold text-slate-100">{item.team1Name}</span>
                  <span className="font-display font-black text-white tabular-nums">
                    {current[0]}
                  </span>
                  <span className="truncate font-bold text-slate-100">{item.team2Name}</span>
                  <span className="font-display font-black text-white tabular-nums">
                    {current[1]}
                  </span>
                </div>
              </div>
              <span className="shrink-0 text-[10px] font-black uppercase text-rose-300 border border-rose-500/40 rounded-full px-2 py-0.5">
                Xem
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
};
