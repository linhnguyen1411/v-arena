import React, { useState } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { BrandLogo } from './BrandLogo.tsx';
import { ClubQrShareModal } from './ClubQrShareModal.tsx';
import { 
  Zap, Trophy, CircleDollarSign, Crown, Users, 
  Settings, ChevronDown, PlusCircle, Building2, MapPin, X, Check, Lock, ShieldCheck, LogOut, Home, QrCode
} from 'lucide-react';

interface HeaderProps {
  currentTab: string;
  setCurrentTab: (tab: string) => void;
  onOpenNewClubModal: () => void;
  onOpenAdminLoginModal: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentTab,
  setCurrentTab,
  onOpenNewClubModal,
  onOpenAdminLoginModal,
}) => {
  const { clubs, activeClub, setActiveClub, goHome } = useClub();
  const {
    isAdminOfClub,
    clearClubAdminSession,
    clearClubViewSession,
    clubSessions,
    clubViewSessions,
  } = useAuth();
  const [clubModalOpen, setClubModalOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;
  const adminUsername = activeClub ? clubSessions[activeClub.id]?.username : undefined;
  const hasViewSession = activeClub && !isClubAdmin ? Boolean(clubViewSessions[activeClub.id]) : false;

  const handleLogout = () => {
    if (!activeClub) return;
    clearClubAdminSession(activeClub.id);
    clearClubViewSession(activeClub.id);
    setAccountMenuOpen(false);
  };

  const navItems = [
    { id: 'leaderboard', label: 'Vinh Danh', icon: Crown, shortLabel: 'Vinh Danh' },
    { id: 'funds', label: 'Sổ Quỹ', icon: CircleDollarSign, shortLabel: 'Sổ Quỹ' },
    { id: 'members', label: 'Vợt Thủ', icon: Users, shortLabel: 'Vợt Thủ' },
    { id: 'quick-match', label: 'Ghi Trận', icon: Zap, shortLabel: 'Ghi Trận' },
    { id: 'tournaments', label: 'Giải Đấu', icon: Trophy, shortLabel: 'Giải Đấu' },
    ...(isClubAdmin
      ? [{ id: 'admin', label: 'Quản Trị', icon: Settings, shortLabel: 'Quản Trị' }]
      : []),
  ];

  const handleSelectTab = (tabId: string) => {
    setCurrentTab(tabId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <>
      {/* Top Header - Mobile First */}
      <header className="sticky top-0 z-40 bg-slate-950/95 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-14 sm:h-16 gap-2">
            
            {/* Brand Logo (Back to Homepage) & Active Club Switcher */}
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={goHome}
                className="shrink-0 hover:opacity-90 transition cursor-pointer flex items-center gap-1"
                title="Về Trang Chủ V-ARENA"
              >
                <BrandLogo size="sm" showWordmark={false} />
              </button>

              <button
                type="button"
                onClick={() => setClubModalOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-emerald-500/50 text-slate-200 text-xs font-medium transition cursor-pointer min-w-0 max-w-[180px] sm:max-w-xs"
              >
                <div className="min-w-0 text-left">
                  <span className="font-extrabold text-slate-100 truncate block text-xs sm:text-sm leading-tight">
                    {activeClub ? activeClub.name : 'Chọn CLB...'}
                  </span>
                  {activeClub && (
                    <span className="text-[10px] font-mono text-emerald-400 truncate block leading-tight">
                      /{activeClub.slug}
                    </span>
                  )}
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={goHome}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-400 hover:text-emerald-400 hover:bg-slate-900 transition cursor-pointer whitespace-nowrap"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Trang chủ</span>
              </button>
            </div>

            {/* Right Actions: QR & Share + Admin Status + Tạo Nhanh CLB */}
            <div className="flex items-center gap-1.5 shrink-0">
              {activeClub && (
                <button
                  type="button"
                  onClick={() => setQrModalOpen(true)}
                  className="p-2 sm:px-2.5 sm:py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer flex items-center gap-1"
                  title="Mã QR & chia sẻ CLB cho thành viên quét"
                >
                  <QrCode className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="hidden sm:inline text-[11px]">QR</span>
                </button>
              )}

              {activeClub && (
                (isClubAdmin || hasViewSession) ? (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((open) => !open)}
                      className={`flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                        isClubAdmin
                          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                      title={isClubAdmin ? 'Tài khoản Admin CLB' : 'Tài khoản (chế độ xem)'}
                      aria-haspopup="menu"
                      aria-expanded={accountMenuOpen}
                    >
                      {isClubAdmin ? (
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                      )}
                      <span className="hidden sm:inline">{isClubAdmin ? 'Admin' : 'Khách'}</span>
                      <ChevronDown className={`w-3 h-3 opacity-70 transition-transform ${accountMenuOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {accountMenuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-40"
                          onClick={() => setAccountMenuOpen(false)}
                        />
                        <div
                          role="menu"
                          className="absolute right-0 top-full mt-2 z-50 w-56 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden"
                        >
                          <div className="px-3.5 py-3 border-b border-slate-800">
                            <p className="text-[11px] text-slate-400">
                              {isClubAdmin ? 'Đang đăng nhập Admin' : 'Đang xem với mật khẩu CLB'}
                            </p>
                            <p className="text-sm font-bold text-slate-100 truncate">
                              {isClubAdmin ? (adminUsername || 'Admin CLB') : activeClub.name}
                            </p>
                          </div>
                          {!isClubAdmin && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setAccountMenuOpen(false);
                                onOpenAdminLoginModal();
                              }}
                              className="w-full flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition cursor-pointer"
                            >
                              <Lock className="w-3.5 h-3.5 text-amber-400" />
                              Đăng nhập Admin
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={handleLogout}
                            className="w-full flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            Đăng xuất
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenAdminLoginModal}
                    className="p-2 sm:px-2.5 sm:py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer flex items-center gap-1"
                    title="Đăng nhập Admin CLB"
                  >
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                    <span className="hidden md:inline text-[11px]">Đăng nhập</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={onOpenNewClubModal}
                className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black shadow-md shadow-emerald-500/20 transition cursor-pointer active:scale-95"
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Tạo nhanh CLB</span>
              </button>
            </div>
          </div>

          {/* Desktop Tab Bar */}
          <nav className="hidden md:flex space-x-1 py-1.5 border-t border-slate-800/80">
            {navItems.map((tab) => {
              const Icon = tab.icon;
              const isActive = currentTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectTab(tab.id)}
                  className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-slate-950' : 'text-slate-400'}`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-slate-950/95 backdrop-blur-lg border-t border-slate-800/90 pb-safe pt-1">
        <div
          className="grid h-14"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 transition active:scale-95 cursor-pointer px-0.5 ${
                  isActive ? 'text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className={`p-1 rounded-xl transition ${isActive ? 'bg-emerald-500/15 text-emerald-400' : ''}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <span className="text-[9.5px] tracking-tight leading-none truncate max-w-full">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* QR & Share Modal */}
      {activeClub && (
        <ClubQrShareModal
          club={activeClub}
          isOpen={qrModalOpen}
          onClose={() => setQrModalOpen(false)}
        />
      )}

      {/* Club Switcher Modal / Bottom Sheet */}
      {clubModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl animate-in slide-in-from-bottom sm:zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-extrabold text-white">
                  Danh Sách Câu Lạc Bộ
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setClubModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {clubs.map((c) => {
                const isSelected = activeClub?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setActiveClub(c, true);
                      setClubModalOpen(false);
                    }}
                    className={`w-full text-left p-3.5 rounded-xl border flex items-center justify-between transition cursor-pointer gap-2 ${
                      isSelected
                        ? 'bg-emerald-950/40 border-emerald-500 text-white shadow-lg shadow-emerald-500/10'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-sm text-slate-100 flex items-center gap-1.5">
                        <span className="truncate">{c.name}</span>
                        {isSelected && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                      </div>
                      <div className="text-[11px] font-mono text-emerald-400 mt-0.5 truncate">
                        /{c.slug}
                      </div>
                      {c.location && (
                        <div className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="truncate">{c.location}</span>
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[11px] font-mono text-amber-400 font-bold block">
                        {c.defaultLossFeePerPlayer.toLocaleString('vi-VN')}đ
                      </span>
                      <span className="text-[10px] text-slate-500">phạt/người</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setClubModalOpen(false);
                  onOpenNewClubModal();
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Tạo Nhanh Câu Lạc Bộ Mới
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
