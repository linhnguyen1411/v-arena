import React, { useState, useEffect } from 'react';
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
import { api } from './services/api.ts';
import { trackEvent, trackPageView } from './services/analytics.ts';
import { Home, Lock, PlusCircle } from 'lucide-react';
import { SITE } from './config/site.ts';

function AppContent() {
  const { activeClub, notFoundSlug, loading, goHome } = useClub();
  const {
    hasViewAccessToClub,
    setClubViewSession,
    isAdminOfClub,
    clubAccessErrors,
    clearClubAccessError,
  } = useAuth();
  const [currentTab, setCurrentTab] = useState<string>('leaderboard');
  const [isNewClubModalOpen, setIsNewClubModalOpen] = useState(false);
  const [isAdminLoginModalOpen, setIsAdminLoginModalOpen] = useState(false);
  const [dismissedGateClubId, setDismissedGateClubId] = useState<number | null>(null);
  const [qrJoinError, setQrJoinError] = useState<string | null>(null);
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);

  const isSuperAdminRoute = pathname.replace(/\/+$/, '') === '/super-admin';

  useEffect(() => {
    const handlePathChange = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', handlePathChange);
    window.addEventListener('varena:pathchange', handlePathChange);
    return () => {
      window.removeEventListener('popstate', handlePathChange);
      window.removeEventListener('varena:pathchange', handlePathChange);
    };
  }, []);

  const isClubUnlocked = !activeClub || hasViewAccessToClub(activeClub.id);
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;
  const showViewGateModal = Boolean(
    !loading &&
    activeClub &&
    !isClubUnlocked &&
    dismissedGateClubId !== activeClub.id &&
    !isNewClubModalOpen &&
    !isAdminLoginModalOpen
  );

  useEffect(() => {
    // When switching to another /ten-clb, always show the password popup if not unlocked yet
    if (activeClub && dismissedGateClubId !== null && dismissedGateClubId !== activeClub.id) {
      setDismissedGateClubId(null);
    }
    setQrJoinError(null);
  }, [activeClub?.id]);

  useEffect(() => {
    if (activeClub && isClubUnlocked) {
      clearClubAccessError(activeClub.id);
      setDismissedGateClubId(null);
    }
  }, [activeClub?.id, isClubUnlocked]);

  useEffect(() => {
    if (currentTab === 'admin' && !isClubAdmin) {
      setCurrentTab('leaderboard');
    }
  }, [currentTab, isClubAdmin]);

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
              </div>
            </div>
          </div>

          <ClubViewGateModal
            club={activeClub}
            isOpen={showViewGateModal}
            onClose={() => setDismissedGateClubId(activeClub.id)}
            onOpenAdminLogin={() => setIsAdminLoginModalOpen(true)}
            initialError={
              qrJoinError || (activeClub ? clubAccessErrors[activeClub.id] : null) || null
            }
          />
        </div>
      ) : (
        /* /{slug} renders the unlocked Club Workspace */
        <>
          <Header
            currentTab={currentTab}
            setCurrentTab={setCurrentTab}
            onOpenNewClubModal={() => setIsNewClubModalOpen(true)}
            onOpenAdminLoginModal={() => setIsAdminLoginModalOpen(true)}
          />

          <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 pb-24 md:pb-8">
            <BirthdayBanner />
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
