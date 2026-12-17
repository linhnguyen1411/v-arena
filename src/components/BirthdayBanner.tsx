import React, { useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { Member } from '../types/index.ts';
import { api } from '../services/api.ts';
import { Cake, PartyPopper, Sparkles } from 'lucide-react';

const PETALS = [
  { emoji: '🌸', left: '3%', delay: '0s', duration: '6.4s', size: 13 },
  { emoji: '🌼', left: '12%', delay: '1.6s', duration: '7.8s', size: 11 },
  { emoji: '✨', left: '21%', delay: '3.1s', duration: '5.6s', size: 12 },
  { emoji: '🌺', left: '32%', delay: '0.8s', duration: '8.2s', size: 13 },
  { emoji: '🌸', left: '43%', delay: '2.4s', duration: '7.1s', size: 10 },
  { emoji: '🎉', left: '53%', delay: '4.2s', duration: '6.8s', size: 11 },
  { emoji: '🌼', left: '63%', delay: '1.2s', duration: '8.6s', size: 12 },
  { emoji: '✨', left: '72%', delay: '3.8s', duration: '5.9s', size: 10 },
  { emoji: '🌺', left: '81%', delay: '0.4s', duration: '7.4s', size: 12 },
  { emoji: '🌸', left: '90%', delay: '2.9s', duration: '6.1s', size: 11 },
  { emoji: '💛', left: '96%', delay: '5.2s', duration: '7.9s', size: 10 },
];

const CONFETTI_COLORS = ['#f472b6', '#fbbf24', '#fb7185', '#a78bfa', '#34d399', '#38bdf8'];

function getVietnamMonthDay(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return parts.slice(5);
}

function celebrate() {
  confetti({
    particleCount: 130,
    spread: 100,
    startVelocity: 44,
    origin: { y: 0.28 },
    colors: CONFETTI_COLORS,
  });
  window.setTimeout(() => {
    confetti({
      particleCount: 50,
      angle: 60,
      spread: 65,
      origin: { x: 0, y: 0.5 },
      colors: CONFETTI_COLORS,
    });
    confetti({
      particleCount: 50,
      angle: 120,
      spread: 65,
      origin: { x: 1, y: 0.5 },
      colors: CONFETTI_COLORS,
    });
  }, 130);
}

export const BirthdayBanner: React.FC = () => {
  const { activeClub } = useClub();
  const { getAccessTokenForClub, handleClubAccessError } = useAuth();
  const accessToken = activeClub ? getAccessTokenForClub(activeClub.id) : undefined;
  const [members, setMembers] = useState<Member[]>([]);

  useEffect(() => {
    let cancelled = false;
    setMembers([]);

    if (!activeClub) return;

    api
      .getMembers(activeClub.id, accessToken)
      .then((data) => {
        if (!cancelled) setMembers(data);
      })
      .catch((err) => {
        if (!cancelled) {
          handleClubAccessError(activeClub.id, err);
          setMembers([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeClub?.id, accessToken]);

  const birthdayMembers = useMemo(() => {
    const today = getVietnamMonthDay();
    return members.filter(
      (member) =>
        member.isActive &&
        Boolean(member.dateOfBirth) &&
        member.dateOfBirth!.slice(5, 10) === today
    );
  }, [members]);

  if (!activeClub || birthdayMembers.length === 0) return null;

  const names = birthdayMembers.map((member) =>
    member.nickname ? `${member.name} (“${member.nickname}”)` : member.name
  );

  const handleCheer = () => {
    celebrate();
  };

  return (
    <div className="birthday-glow relative mb-4 overflow-hidden rounded-2xl border border-pink-400/40 bg-gradient-to-r from-fuchsia-950/85 via-rose-950/60 to-amber-950/50 px-3.5 py-3 sm:px-5 sm:py-3.5">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        {PETALS.map((petal, index) => (
          <span
            key={index}
            className="birthday-petal"
            style={{
              left: petal.left,
              animationDelay: petal.delay,
              animationDuration: petal.duration,
              fontSize: `${petal.size}px`,
              lineHeight: 1,
            }}
          >
            {petal.emoji}
          </span>
        ))}
      </div>

      <div className="relative z-10 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-pink-500 via-rose-500 to-amber-400 text-slate-950 shadow-lg shadow-pink-500/30">
            <Cake className="h-5 w-5" />
            <PartyPopper className="absolute -right-1.5 -top-1.5 h-4 w-4 text-amber-300" />
          </div>
          <div className="min-w-0">
            <p className="flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.16em] text-amber-300">
              <Sparkles className="h-3 w-3" />
              Chúc mừng sinh nhật nội bộ CLB
              {birthdayMembers.length > 1 && (
                <span className="rounded-full bg-pink-500/20 px-1.5 py-0.5 text-[9px] tracking-normal text-pink-200">
                  {birthdayMembers.length} thành viên
                </span>
              )}
            </p>
            <p className="break-words text-sm font-extrabold leading-snug text-white sm:text-base">
              {names.join(' • ')}
            </p>
            <p className="mt-0.5 text-[10px] text-pink-200/80">
              Gửi một bó hoa chúc mừng thành viên hôm nay!
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCheer}
          className="flex w-full shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 px-4 py-2 text-xs font-black text-slate-950 shadow-md shadow-amber-500/25 transition cursor-pointer hover:from-amber-400 hover:to-yellow-400 active:scale-95 sm:w-auto"
        >
          <Sparkles className="h-4 w-4 fill-slate-950" />
          <span>Tung Hoa Chúc Mừng 🎉</span>
        </button>
      </div>
    </div>
  );
};
