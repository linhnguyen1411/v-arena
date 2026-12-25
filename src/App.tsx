import React, { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ClubProvider, useClub } from './context/ClubContext.tsx';
import { Header } from './components/Header.tsx';
import { Footer } from './components/Footer.tsx';
import { Homepage } from './components/Homepage.tsx';
import { QuickMatchEntry } from './components/QuickMatchEntry.tsx';
import { TournamentsView } from './components/TournamentsView.tsx';
import { FundReportView } from './components/FundReportView.tsx';
import { LeaderboardView } from './components/LeaderboardView.tsx';
import { MembersView } from './components/MembersView.tsx';
import { AdminCMSView } from './components/AdminCMSView.tsx';
import { BirthdayBanner } from './components/BirthdayBanner.tsx';
import { NewClubModal } from './components/NewClubModal.tsx';
import { ClubAdminLoginModal } from './components/ClubAdminLoginModal.tsx';
import { ClubViewGateModal } from './components/ClubViewGateModal.tsx';
import { SuperAdminView } from './components/SuperAdminView.tsx';
import { AffiliateSlot } from './components/AffiliateSlot.tsx';
import { RefereeConsole } from './components/RefereeConsole.tsx';
import { RefereeInvitePage } from './components/RefereeInvitePage.tsx';
import { RefereePortal } from './components/RefereePortal.tsx';
import { RefereeTournamentPage } from './components/RefereeTournamentPage.tsx';
import { LiveMatchPage } from './components/LiveMatchPage.tsx';
import { LiveScoresBanner } from './components/LiveScoresBanner.tsx';
import { api } from './services/api.ts';
import { getRefereeSession, navigateApp, saveRefereeLastClubPath } from './utils/refereeSession.ts';
import { trackEvent, trackPageView } from './services/analytics.ts';
import { ArrowLeft, Home, Lock, PlusCircle, ShieldCheck } from 'lucide-react';
import { SITE } from './config/site.ts';

const CLUB_TABS = ['leaderboard', 'funds', 'members', 'quick-match', 'tournaments', 'admin'] as const;

function isAllowedClubTab(tab: string | null, isClubAdmin: boolean): tab is string {
  return Boolean(tab && (CLUB_TABS as readonly string[]).includes(tab) && (tab !== 'admin' || isClubAdmin));
}

function resolveClubTab(clubId: number, isClubAdmin: boolean): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlTab = params.get('tab');
    if (isAllowedClubTab(urlTab, isClubAdmin)) return urlTab;
    if (params.get('tournament')) return 'tournaments';
    if (window.localStorage.getItem(`varena:startedTournament:${clubId}`)) return 'tournaments';
    const stored = window.localStorage.getItem(`varena:lastTab:${clubId}`);
    if (isAllowedClubTab(stored, isClubAdmin)) return stored;
  } catch {
    // Ignore storage/URL access errors and fall back to the default tab.
  }
  return 'leaderboard';
}

function persistClubTab(clubId: number, slug: string, tab: string) {
  try {
    window.localStorage.setItem(`varena:lastTab:${clubId}`, tab);
  } catch {
    // Ignore storage errors.
  }
  const params = new URLSearchParams(window.location.search);
  params.delete('join');
  params.set('tab', tab);
  if (tab !== 'tournaments') {
    params.delete('tournament');
    params.delete('step');
  }
  const query = params.toString();
  const targetUrl = `/${slug}${query ? `?${query}` : ''}`;
  if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
    window.history.replaceState(null, '', targetUrl);
  }
}

function AppContent() {
  const { activeClub, notFoundSlug, loading, goHome } = useClub();
  const {
    hasViewAccessToClub,
    setClubViewSession,
    isAdminOfClub,
    getAccessTokenForClub,
    clubAccessErrors,
    clearClubAccessError,
  } = useAuth();
  const [currentTab, setCurrentTab] = useState<string>('leaderboard');
  const [resolvingClubTab, setResolvingClubTab] = useState(false);
  const [isNewClubModalOpen, setIsNewClubModalOpen] = useState(false);
  const [isAdminLoginModalOpen, setIsAdminLoginModalOpen] = useState(false);
  const [dismissedGateClubId, setDismissedGateClubId] = useState<number | null>(null);
  const [qrJoinError, setQrJoinError] = useState<string | null>(null);
  const [refereeBypassError, setRefereeBypassError] = useState<{ clubId: number; message: string } | null>(null);
  const [refereeBypassChecking, setRefereeBypassChecking] = useState(false);
  const refereeBypassAttemptedRef = useRef<Set<number>>(new Set());
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

  const isSuperAdminRoute = pathname.replace(/\/+$/, '') === '/super-admin';
  const normalizedPath = pathname.replace(/\/+$/, '');
  const adminRefereeMatch = normalizedPath.match(/^\/referee\/admin\/(\d+)\/(\d+)$/);
  const refereeInviteRoute = normalizedPath.match(/^\/referee\/invite\/([A-Za-z0-9_.-]+)$/);
  const refereeTournamentRoute = normalizedPath.match(/^\/referee\/tournament\/(\d+)$/);
  const refereeMatchRoute = normalizedPath.match(/^\/referee\/match\/(\d+)$/);
  const refereePortalRoute = normalizedPath === '/referee';
  const liveMatchRoute = normalizedPath.match(/^\/live\/(\d+)$/);

  useEffect(() => {
    const handlePathChange = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePathChange);
    window.addEventListener('varena:pathchange', handlePathChange);
    return () => {
      window.removeEventListener('popstate', handlePathChange);
      window.removeEventListener('varena:pathchange', handlePathChange);
    };
  }, []);

  const hasRefereeSession = Boolean(getRefereeSession());
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;
  const hasClubViewAccess = activeClub ? hasViewAccessToClub(activeClub.id) : false;
  const isPublicPreview = Boolean(activeClub?.isPublic) && !hasClubViewAccess && !isClubAdmin;
  const isClubUnlocked = !activeClub || hasClubViewAccess || isClubAdmin || isPublicPreview;
  const activeRefereeBypassError =
    activeClub && refereeBypassError?.clubId === activeClub.id
      ? refereeBypassError.message
      : null;
  const refereeBypassPending =
    refereeBypassChecking ||
    Boolean(
      !loading &&
        activeClub &&
        !isSuperAdminRoute &&
        !isClubUnlocked &&
        getRefereeSession() &&
        !refereeBypassAttemptedRef.current.has(activeClub.id) &&
        !activeRefereeBypassError
    );
  const showViewGateModal = Boolean(
    !loading &&
    activeClub &&
    !isClubUnlocked &&
    !refereeBypassPending &&
    dismissedGateClubId !== activeClub.id &&
    !isNewClubModalOpen &&
    !isAdminLoginModalOpen
  );

  useEffect(() => {
    if (loading || isSuperAdminRoute || !activeClub || !isClubUnlocked) return;
    const clubId = activeClub.id;
    const slug = activeClub.slug;
    const applyTab = (nextTab: string) => {
      setCurrentTab(nextTab);
      try {
        window.localStorage.setItem(`varena:lastTab:${clubId}`, nextTab);
      } catch {
        // Ignore storage errors.
      }
    };

    let explicitTab: string | null = null;
    let hasTournamentParam = false;
    try {
      const params = new URLSearchParams(window.location.search);
      const urlTab = params.get('tab');
      if (isAllowedClubTab(urlTab, isClubAdmin)) explicitTab = urlTab;
      hasTournamentParam = Boolean(params.get('tournament'));
    } catch {
      // Ignore URL access errors.
    }

    if (isPublicPreview) {
      setResolvingClubTab(false);
      applyTab('tournaments');
      return;
    }

    if (explicitTab && explicitTab !== 'tournaments') {
      setResolvingClubTab(false);
      applyTab(explicitTab);
      return;
    }
    if (explicitTab === 'tournaments' || hasTournamentParam) {
      setResolvingClubTab(false);
      applyTab('tournaments');
      return;
    }

    let cancelled = false;
    setResolvingClubTab(true);
    api
      .getTournaments(clubId, getAccessTokenForClub(clubId))
      .then((list) => {
        if (cancelled) return;
        const focus =
          list.find((t) => t.status === 'ongoing') ||
          list.find((t) => t.status === 'completed') ||
          null;
        if (focus) {
          try {
            window.localStorage.setItem(`varena:startedTournament:${clubId}`, String(focus.id));
            const params = new URLSearchParams(window.location.search);
            params.delete('join');
            params.set('tab', 'tournaments');
            params.set('tournament', String(focus.id));
            params.set('step', '3');
            const target = `/${slug}?${params.toString()}`;
            if (`${window.location.pathname}${window.location.search}` !== target) {
              window.history.replaceState(null, '', target);
            }
          } catch {
            // Ignore storage/history errors.
          }
          applyTab('tournaments');
        } else if (list.length > 0) {
          applyTab('tournaments');
        } else {
          const fallback = resolveClubTab(clubId, isClubAdmin);
          applyTab(fallback === 'tournaments' ? 'leaderboard' : fallback);
        }
      })
      .catch(() => {
        if (cancelled) return;
        applyTab(resolveClubTab(clubId, isClubAdmin));
      })
      .finally(() => {
        if (!cancelled) setResolvingClubTab(false);
      });

    return () => {
      cancelled = true;
    };
  }, [loading, isSuperAdminRoute, activeClub?.id, activeClub?.slug, isClubUnlocked, isClubAdmin, isPublicPreview]);

  useEffect(() => {
    // When switching to another /ten-clb, always show the password popup if not unlocked yet
    if (activeClub && dismissedGateClubId !== null && dismissedGateClubId !== activeClub.id) {
      setDismissedGateClubId(null);
    }
    setQrJoinError(null);
    setRefereeBypassError(null);
    setRefereeBypassChecking(false);
  }, [activeClub?.id]);

  useEffect(() => {
    if (activeClub && isClubUnlocked) {
      clearClubAccessError(activeClub.id);
      setDismissedGateClubId(null);
      setQrJoinError(null);
      setRefereeBypassError(null);
      setRefereeBypassChecking(false);
    }
  }, [activeClub?.id, isClubUnlocked]);

  useEffect(() => {
    if (currentTab === 'admin' && !isClubAdmin) {
      setCurrentTab('leaderboard');
      if (activeClub) persistClubTab(activeClub.id, activeClub.slug, 'leaderboard');
    }
  }, [currentTab, isClubAdmin, activeClub?.id, activeClub?.slug]);

  const handleSelectTab = (tab: string) => {
    if (activeClub && tab === 'admin' && !isClubAdmin) return;
    setCurrentTab(tab);
    if (activeClub) persistClubTab(activeClub.id, activeClub.slug, tab);
  };

  const goToRefereePortal = () => {
    if (activeClub) {
      try {
        const params = new URLSearchParams(window.location.search);
        params.delete('join');
        const query = params.toString();
        saveRefereeLastClubPath(`/${activeClub.slug}${query ? `?${query}` : ''}`);
      } catch {
        saveRefereeLastClubPath(`/${activeClub.slug}`);
      }
    }
    navigateApp('/referee');
  };

  const currentScreen = isSuperAdminRoute
    ? 'super-admin'
    : activeClub
      ? `club:${currentTab}`
      : 'home';

  useEffect(() => {
    if (loading) return;
    trackPageView(currentScreen);
  }, [loading, currentScreen, pathname]);

  useEffect(() => {
    if (loading || isSuperAdminRoute || !activeClub || !isClubUnlocked) return;
    trackEvent('tool_use', {
      screen: `club:${currentTab}`,
      metadata: { tool_name: currentTab },
    });
  }, [loading, isSuperAdminRoute, activeClub?.id, isClubUnlocked, currentTab]);

  // Auto-unlock when a member scans an expiring/revocable join QR (?join=...)
  useEffect(() => {
    if (loading || !activeClub || isSuperAdminRoute) return;
    const params = new URLSearchParams(window.location.search);
    const joinToken = params.get('join');
    if (!joinToken) return;

    const clubId = activeClub.id;
    const cleanUrl = `/${activeClub.slug}`;
    window.history.replaceState(null, '', cleanUrl);

    if (hasViewAccessToClub(clubId)) return;

    api
      .verifyJoinToken(clubId, joinToken)
      .then(({ viewToken }) => {
        setClubViewSession(clubId, viewToken);
        setQrJoinError(null);
        setRefereeBypassError(null);
        setDismissedGateClubId(null);
      })
      .catch((err: any) => {
        setQrJoinError(
          err?.message ||
            'Mã QR đã hết hạn hoặc đã bị thu hồi. Vui lòng nhập mật khẩu CLB hoặc xin mã mới.'
        );
        setDismissedGateClubId(null);
      });
  }, [loading, activeClub?.id, isSuperAdminRoute]);

  // A logged-in referee can view the club without the view password while they
  // still belong to a running tournament in this club; the server re-checks
  // this on every request so the bypass ends as soon as the tournament does.
  useEffect(() => {
    if (loading || !activeClub || isSuperAdminRoute || isClubUnlocked) return;
    const clubId = activeClub.id;
    if (refereeBypassAttemptedRef.current.has(clubId)) return;
    const refereeSession = getRefereeSession();
    if (!refereeSession) return;

    refereeBypassAttemptedRef.current.add(clubId);
    let cancelled = false;
    setRefereeBypassChecking(true);
    setRefereeBypassError(null);

    api
      .verifyRefereeClubView(clubId, refereeSession)
      .then(({ viewToken }) => {
        if (cancelled) return;
        setRefereeBypassChecking(false);
        setClubViewSession(clubId, viewToken);
        setQrJoinError(null);
        setDismissedGateClubId(null);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setRefereeBypassChecking(false);
        setRefereeBypassError({
          clubId,
          message:
            err?.message ||
            'Không thể xác thực quyền trọng tài. Vui lòng nhập mật khẩu CLB để tiếp tục xem.',
        });
        setDismissedGateClubId(null);
      });

    return () => {
      cancelled = true;
    };
  }, [loading, activeClub?.id, isSuperAdminRoute, isClubUnlocked]);

  if (adminRefereeMatch) {
    return (
      <RefereeConsole
        mode="admin"
        clubId={Number(adminRefereeMatch[1])}
        liveId={Number(adminRefereeMatch[2])}
      />
    );
  }

  if (refereeInviteRoute) {
    return <RefereeInvitePage token={refereeInviteRoute[1]} />;
  }

  if (refereeTournamentRoute) {
    return <RefereeTournamentPage tournamentId={Number(refereeTournamentRoute[1])} />;
  }

  if (refereeMatchRoute) {
    return (
      <RefereeConsole
        mode="account"
        liveId={Number(refereeMatchRoute[1])}
        token={getRefereeSession()}
      />
    );
  }

  if (refereePortalRoute) {
    return <RefereePortal />;
  }

  if (liveMatchRoute) {
    return <LiveMatchPage liveId={Number(liveMatchRoute[1])} />;
  }

  if (isSuperAdminRoute) {
    return <SuperAdminView />;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-slate-950 relative">
      {loading ? (
        <div className="min-h-screen flex flex-col items-center justify-center space-y-4">
          <div className="w-12 h-12 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          <p className="text-sm font-medium text-slate-400">
            Đang tải dữ liệu {SITE.brandName}...
          </p>
        </div>
      ) : notFoundSlug ? (
        <div className="min-h-screen flex flex-col">
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-7 text-center space-y-4 shadow-2xl">
              <div className="text-xs font-bold uppercase tracking-[0.2em] text-orange-400">
                Không Tìm Thấy CLB
              </div>
              <h1 className="font-display text-3xl font-extrabold uppercase text-white">
                /{notFoundSlug} Chưa Được Tạo
              </h1>
              <p className="text-sm text-slate-400">
                Đường dẫn câu lạc bộ này chưa tồn tại trên hệ thống {SITE.brandName}. Bạn có thể quay về trang chủ hoặc tạo ngay câu lạc bộ mới.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={goHome}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Home className="w-4 h-4" />
                  Về Trang Chủ
                </button>
                <button
                  type="button"
                  onClick={() => setIsNewClubModalOpen(true)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  Tạo Nhanh CLB
                </button>
              </div>
            </div>
          </div>
          <Footer onGoHome={goHome} />
        </div>
      ) : !activeClub ? (
        /* Root / renders the energetic Multi-Sport Homepage */
        <Homepage onOpenNewClubModal={() => setIsNewClubModalOpen(true)} />
      ) : !isClubUnlocked ? (
        refereeBypassPending ? (
          <div
            className="min-h-screen flex flex-col items-center justify-center space-y-4"
            data-testid="referee-club-access-checking"
          >
            <div className="w-10 h-10 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
            <p className="text-sm font-medium text-slate-400">
              Đang kiểm tra quyền trọng tài...
            </p>
          </div>
        ) : (
        /* Locked club: no workspace, no sensitive data is fetched or rendered until unlocked */
        <div className="min-h-screen flex flex-col">
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-7 text-center space-y-4 shadow-2xl">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-extrabold text-white">{activeClub.name}</h1>
                <p className="text-xs font-mono text-emerald-400">/{activeClub.slug}</p>
              </div>
              <p className="text-xs text-slate-400">
                Khu vực câu lạc bộ được bảo vệ. Vui lòng nhập mật khẩu xem CLB hoặc đăng nhập Admin để tiếp tục.
              </p>
              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDismissedGateClubId(null)}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition cursor-pointer shadow-lg shadow-emerald-500/20"
                >
                  Nhập Mật Khẩu Vào CLB
                </button>
                <button
                  type="button"
                  onClick={goHome}
                  className="w-full py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Home className="w-3.5 h-3.5 text-emerald-400" />
                  Về Trang Chủ
                </button>
                {hasRefereeSession && (
                  <button
                    type="button"
                    onClick={goToRefereePortal}
                    className="w-full py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                    data-testid="referee-return-button-locked"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Quay lại màn trọng tài
                  </button>
                )}
              </div>
            </div>
          </div>

          <ClubViewGateModal
            club={activeClub}
            isOpen={showViewGateModal}
            onClose={() => setDismissedGateClubId(activeClub.id)}
            onOpenAdminLogin={() => setIsAdminLoginModalOpen(true)}
            onReturnToReferee={hasRefereeSession ? goToRefereePortal : undefined}
            initialError={
              qrJoinError ||
              (activeClub ? clubAccessErrors[activeClub.id] : null) ||
              activeRefereeBypassError ||
              null
            }
          />
        </div>
        )
      ) : (
        /* /{slug} renders the unlocked Club Workspace */
        <>
          <Header
            currentTab={currentTab}
            setCurrentTab={handleSelectTab}
            onOpenNewClubModal={() => setIsNewClubModalOpen(true)}
            onOpenAdminLoginModal={() => setIsAdminLoginModalOpen(true)}
            publicPreview={isPublicPreview}
          />

          {hasRefereeSession && (
            <div
              className="bg-emerald-500/10 border-b border-emerald-500/30"
              data-testid="referee-return-bar"
            >
              <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] sm:text-xs font-semibold text-emerald-200 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  Bạn đang đăng nhập tài khoản trọng tài
                </p>
                <button
                  type="button"
                  onClick={goToRefereePortal}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] sm:text-xs font-black cursor-pointer"
                  data-testid="referee-return-button"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Quay lại màn trọng tài
                </button>
              </div>
            </div>
          )}

          <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 pb-24 md:pb-8">
            <LiveScoresBanner
              clubId={activeClub.id}
              clubSlug={activeClub.slug}
              publicAccess={Boolean(activeClub.isPublic)}
            />
            <BirthdayBanner />
            {resolvingClubTab ? (
              <div className="flex items-center justify-center py-20">
                <div className="w-8 h-8 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin" />
              </div>
            ) : (
              <>
                {currentTab === 'quick-match' && <QuickMatchEntry />}
                {currentTab === 'tournaments' && <TournamentsView />}
                {currentTab === 'funds' && <FundReportView />}
                {currentTab === 'leaderboard' && <LeaderboardView />}
                {currentTab === 'members' && <MembersView />}
                {currentTab === 'admin' && isClubAdmin && (
                  <AdminCMSView
                    onOpenNewClubModal={() => setIsNewClubModalOpen(true)}
                    onOpenAdminLoginModal={() => setIsAdminLoginModalOpen(true)}
                  />
                )}
              </>
            )}

            <AffiliateSlot
              placement="varena:tool-result"
              page={`/${activeClub.slug}`}
              className="mt-8 sm:mt-10"
            />
          </main>

          <Footer activeClub={activeClub} onGoHome={goHome} />
        </>
      )}

      {/* Global Modals (Work from Homepage / and inside any /{slug}) */}
      <NewClubModal
        isOpen={isNewClubModalOpen}
        onClose={() => setIsNewClubModalOpen(false)}
      />

      <ClubAdminLoginModal
        isOpen={isAdminLoginModalOpen}
        onClose={() => setIsAdminLoginModalOpen(false)}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ClubProvider>
        <AppContent />
      </ClubProvider>
    </AuthProvider>
  );
}
