import React, { useEffect, useMemo, useState } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { api } from '../services/api.ts';
import { Club, PublicStats, PublicUpcomingTournament } from '../types/index.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { TournamentBackgroundImage } from './TournamentBackgroundImage.tsx';
import { Footer } from './Footer.tsx';
import { AffiliateSlot } from './AffiliateSlot.tsx';
import { SITE } from '../config/site.ts';
import { trackEvent } from '../services/analytics.ts';
import {
  ArrowRight,
  Award,
  CalendarCheck2,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  Handshake,
  Lock,
  LogIn,
  MapPin,
  Menu,
  Phone,
  PlusCircle,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Trophy,
  User,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';

import heroArenaImg from '../assets/images/hero_multi_sport_arena_1794577191848.jpg';
import racketActionImg from '../assets/images/sport_racket_action_1794577192240.jpg';
import outdoorHubImg from '../assets/images/sport_outdoor_hub_1794577192602.jpg';
import communityCelebrationImg from '../assets/images/community_club_celebration_1794577192849.jpg';

interface HomepageProps {
  onOpenNewClubModal: () => void;
}

const NAV_LINKS = [
  { id: 'upcoming', label: 'Giải Đấu' },
  { id: 'sports', label: 'Môn Thể Thao' },
  { id: 'features', label: 'Tính Năng CLB' },
  { id: 'pricing', label: 'Bảng Giá' },
  { id: 'proposals', label: 'Đề Xuất Nâng Cao' },
  { id: 'regions', label: 'CLB Khu Vực' },
] as const;

const REGION_OPTIONS = [
  { id: 'all', label: 'Tất cả khu vực', keywords: [] as string[] },
  { id: 'hcm', label: 'TP. Hồ Chí Minh', keywords: ['hcm', 'hồ chí minh', 'sài gòn', 'quận', 'thủ đức', 'bình thạnh', 'tân bình', 'gò vấp', 'phú nhuận', 'kỳ hòa'] },
  { id: 'hn', label: 'Hà Nội', keywords: ['hà nội', 'cầu giấy', 'đống đa', 'hoàn kiếm', 'thanh xuân', 'hà đông', 'tây hồ'] },
  { id: 'dn', label: 'Đà Nẵng', keywords: ['đà nẵng', 'hải châu', 'sơn trà', 'ngũ hành sơn'] },
  { id: 'southeast', label: 'Bình Dương · Đồng Nai', keywords: ['bình dương', 'đồng nai', 'biên hòa', 'thủ dầu một', 'dĩ an'] },
];

const SPORT_FILTERS = [
  { id: 'all', label: 'Mọi bộ môn' },
  { id: 'badminton', label: 'Cầu lông' },
  { id: 'pickleball', label: 'Pickleball' },
  { id: 'tennis', label: 'Tennis' },
  { id: 'football', label: 'Bóng đá' },
];

const SETUP_STEPS = [
  {
    num: '01',
    icon: PlusCircle,
    accent: 'text-emerald-400',
    title: 'Tạo Không Gian CLB',
    desc: 'Nhập tên CLB, chọn đường dẫn riêng /ten-clb, thiết lập mật khẩu Admin và mật khẩu xem CLB cho thành viên.',
  },
  {
    num: '02',
    icon: Users,
    accent: 'text-orange-400',
    title: 'Thêm Thành Viên',
    desc: 'Lưu danh sách tay vợt, cầu thủ tham gia sinh hoạt để sẵn sàng ghép cặp đánh đơn 1-1, đánh đôi 2-2 và theo dõi bảng vinh danh.',
  },
  {
    num: '03',
    icon: Zap,
    accent: 'text-emerald-400',
    title: 'Ghi Trận Đấu Đầu Tiên',
    desc: 'Chọn đội hình lên sân và nhập tỉ số ngay khi kết thúc trận. Tiền quỹ thua trận và bảng thống kê thành tích tự động cập nhật ngay lập tức.',
  },
];

const CORE_FEATURES = [
  {
    num: '01.',
    icon: Zap,
    iconColor: 'text-emerald-400',
    wide: true,
    title: 'Ghi Nhanh Trận Đấu & Chốt Quỹ Thua',
    desc: 'Chọn đội hình 1-1 hoặc 2-2, nhập thẳng tỉ số ngay tại sân. Hệ thống tự động xác định đội thắng thua, tính tiền đóng góp vào quỹ hội và lưu trọn vẹn lịch sử đối đầu.',
    note: 'Thao tác nhanh gọn, dễ dàng lưu lại mọi trận cầu.',
  },
  {
    num: '02.',
    icon: Wallet,
    iconColor: 'text-orange-400',
    wide: false,
    title: 'Sổ Quỹ Thu Chi Minh Bạch',
    desc: 'Ghi chép đầy đủ tiền hội phí, tiền thua trận, tiền thuê sân và mua sắm dụng cụ. Dễ dàng xem báo cáo thu chi theo tuần, tháng, quý, năm.',
    note: 'Rạch ròi từng khoản thu chi, không còn lo sót sổ cuối tháng',
  },
  {
    num: '03.',
    icon: Award,
    iconColor: 'text-amber-400',
    wide: false,
    title: 'Bảng Vinh Danh Tuyển Thủ',
    desc: 'Xếp hạng tự động theo Tỉ lệ thắng cao nhất và Thành viên đóng góp quỹ nhiều nhất, tạo động lực thi đấu mỗi tuần.',
    note: 'Cập nhật tức thì ngay sau mỗi trận đấu',
  },
  {
    num: '04.',
    icon: Trophy,
    iconColor: 'text-emerald-400',
    wide: false,
    title: 'Giải Đấu & Chia Bảng Tự Động',
    desc: 'Khởi tạo giải đấu nội bộ hoặc giao lưu, chia bảng vòng tròn tính điểm và hiệu số bàn thắng/bại rõ ràng.',
    note: 'Phù hợp giải hội thao cuối tuần & giải quý',
  },
  {
    num: '05.',
    icon: ShieldCheck,
    iconColor: 'text-emerald-400',
    wide: false,
    title: 'Quản Lý Thành Viên & Sinh Hoạt CLB',
    desc: 'Lưu giữ hồ sơ tay vợt, cầu thủ, thông tin liên hệ và thành tích cá nhân trong ngôi nhà chung riêng tư của mỗi CLB.',
    note: 'Ban chủ nhiệm dễ quản lý, thành viên tra cứu mọi lúc',
  },
];

const PROPOSED_FEATURES = [
  {
    num: '01',
    icon: CalendarCheck2,
    title: 'Điểm Danh Buổi Tập & Chia Tiền Sân / Tiền Cầu Tự Động',
    desc: 'Thành viên bấm "Chốt lịch lên sân" trước giờ chơi. Cuối buổi, hệ thống tự lấy (Tiền sân + Tiền cầu - Quỹ phạt thua) chia đều đúng số người tham gia thực tế.',
  },
  {
    num: '02',
    icon: Shuffle,
    title: 'Bốc Thăm Chia Cặp Ngẫu Nhiên & Cân Bằng Trình Độ',
    desc: 'Chỉ với 1 nút bấm khi tới sân, tự động ghép cặp sao cho tổng điểm trình độ 2 bên cân nhau, hạn chế đụng lại cặp vừa đánh giúp kèo nào cũng kịch tính.',
  },
  {
    num: '03',
    icon: QrCode,
    title: 'Nhắc Nợ Quỹ Thông Minh & Tạo Mã VietQR 1 Chạm',
    desc: 'Tự động tổng hợp phần tiền thiếu cuối tháng của từng thành viên và sinh mã QR chuyển khoản đúng số tiền kèm nội dung tên thành viên.',
  },
  {
    num: '04',
    icon: Users,
    title: 'Hệ Thống Điểm Trình Độ Elo / Phân Hạng A - B - C Nội Bộ',
    desc: 'Thắng cặp mạnh cộng nhiều điểm, thua cặp yếu trừ điểm tương ứng — giúp ban chủ nhiệm phân chia bảng đấu công bằng tuyệt đối khi tổ chức giải.',
  },
  {
    num: '05',
    icon: Handshake,
    title: 'Cổng Mời Giao Lưu & Tổ Chức Giải Phong Trào Theo Khu Vực',
    desc: 'Các CLB cùng quận hoặc thành phố dễ dàng gửi lời mời đá/đánh giao lưu cuối tuần, hoặc mở cổng cho đơn vị tài trợ mời tham dự giải phong trào khu vực.',
  },
];

function getClubSport(club: Club): { id: string; label: string } {
  const label = (club.sport || '').trim() || 'Chưa phân loại';
  const hay = label.toLowerCase();
  if (hay.includes('pickle')) return { id: 'pickleball', label };
  if (hay.includes('tennis')) return { id: 'tennis', label };
  if (hay.includes('bóng đá') || hay.includes('bong da') || hay.includes('football') || hay.includes('futsal')) {
    return { id: 'football', label };
  }
  if (hay.includes('cầu lông') || hay.includes('badminton')) return { id: 'badminton', label };
  return { id: 'other', label };
}

function matchesRegion(club: Club, regionId: string): boolean {
  if (regionId === 'all') return true;
  const region = REGION_OPTIONS.find(r => r.id === regionId);
  if (!region) return true;
  const value = (club.region || '').toLowerCase();
  return region.keywords.some(kw => value.includes(kw));
}

function formatTournamentDay(value?: string | null): string {
  const raw = (value || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return raw;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export const Homepage: React.FC<HomepageProps> = ({ onOpenNewClubModal }) => {
  const { clubs, setActiveClub } = useClub();
  const { isAdminOfClub, hasViewAccessToClub, setClubAdminSession } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPass, setShowLoginPass] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [ownedMatches, setOwnedMatches] = useState<Array<{ club: Club; adminToken: string }>>([]);

  const [selectedRegion, setSelectedRegion] = useState('all');
  const [selectedSport, setSelectedSport] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [publicStats, setPublicStats] = useState<PublicStats | null>(null);
  const [upcomingTournaments, setUpcomingTournaments] = useState<PublicUpcomingTournament[]>([]);

  useEffect(() => {
    let active = true;
    api
      .getPublicStats()
      .then((stats) => {
        if (active) setPublicStats(stats);
      })
      .catch(() => {
        if (active) setPublicStats(null);
      });
    api
      .getPublicUpcomingTournaments()
      .then((list) => {
        if (active) setUpcomingTournaments(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (active) setUpcomingTournaments([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const sortedClubs = useMemo(() => {
    return [...clubs].sort((a, b) => {
      const aScore = isAdminOfClub(a.id) ? 2 : hasViewAccessToClub(a.id) ? 1 : 0;
      const bScore = isAdminOfClub(b.id) ? 2 : hasViewAccessToClub(b.id) ? 1 : 0;
      if (aScore !== bScore) return bScore - aScore;
      return b.id - a.id;
    });
  }, [clubs, isAdminOfClub, hasViewAccessToClub]);

  const filteredClubs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedClubs.filter(club => {
      if (!matchesRegion(club, selectedRegion)) return false;
      const sport = getClubSport(club);
      if (selectedSport !== 'all' && sport.id !== selectedSport) return false;
      if (q) {
        const hay = `${club.name} ${club.slug} ${club.location || ''} ${club.description || ''} ${club.phone || ''}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [sortedClubs, selectedRegion, selectedSport, searchQuery]);

  const openLoginModal = () => {
    setLoginError(null);
    setOwnedMatches([]);
    setLoginUsername('');
    setLoginPassword('');
    setShowLoginPass(false);
    setLoginModalOpen(true);
  };

  const closeLoginModal = () => {
    setLoginModalOpen(false);
    setLoginError(null);
    setOwnedMatches([]);
    setLoginUsername('');
    setLoginPassword('');
    setShowLoginPass(false);
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    if (!loginUsername.trim() || !loginPassword) {
      setLoginError('Vui lòng nhập ID đăng nhập và mật khẩu');
      return;
    }
    try {
      setLoginSubmitting(true);
      const res = await api.loginAnyClubAdmin(loginUsername.trim(), loginPassword);
      if (res.matches && res.matches.length > 0) {
        if (res.matches.length === 1) {
          const only = res.matches[0];
          setClubAdminSession(only.club.id, only.club.adminUsername || loginUsername.trim(), only.adminToken);
          closeLoginModal();
          setActiveClub(only.club, true);
          return;
        }
        setOwnedMatches(res.matches);
        return;
      }
      if (res.club && res.adminToken) {
        setClubAdminSession(res.club.id, res.club.adminUsername || loginUsername.trim(), res.adminToken);
        closeLoginModal();
        setActiveClub(res.club, true);
      }
    } catch (err: any) {
      setLoginError(err.message || 'ID đăng nhập hoặc mật khẩu Admin không đúng');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  const openCreate = (cta: string) => {
    trackEvent('cta_click', { screen: 'home', metadata: { cta_position: cta } });
    onOpenNewClubModal();
  };

  const openLogin = (cta: string) => {
    trackEvent('cta_click', { screen: 'home', metadata: { cta_position: cta } });
    openLoginModal();
  };

  const openPublicTournament = async (item: PublicUpcomingTournament) => {
    trackEvent('cta_click', { screen: 'home', metadata: { cta_position: 'upcoming_tournament' } });
    let club = clubs.find((c) => c.id === item.clubId) || clubs.find((c) => c.slug === item.clubSlug);
    if (!club) {
      try {
        club = await api.getClubBySlug(item.clubSlug);
      } catch {
        return;
      }
    }
    setActiveClub(club, true);
    try {
      window.history.replaceState(
        null,
        '',
        `/${club.slug}?tab=tournaments&tournament=${item.id}`
      );
    } catch {
      // Ignore history errors.
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-emerald-500 selection:text-slate-950">
      <header className="sticky top-0 z-40 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3 sm:gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="shrink-0 focus:outline-none"
          >
            <BrandLogo size="md" />
          </a>

          <nav className="hidden lg:flex items-center gap-8 text-sm font-semibold text-slate-300">
            {NAV_LINKS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="hover:text-emerald-400 transition whitespace-nowrap cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openLogin('header_login')}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-lg border border-slate-700 bg-slate-900 hover:border-emerald-500/60 hover:text-emerald-400 text-slate-100 text-xs sm:text-sm font-bold transition cursor-pointer whitespace-nowrap"
            >
              <LogIn className="w-4 h-4 shrink-0 text-emerald-400" />
              <span className="hidden sm:inline">Đăng Nhập CLB</span>
              <span className="sm:hidden">Đăng nhập</span>
            </button>

            <button
              type="button"
              onClick={() => openCreate('header_create_club')}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-4 py-2 sm:py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-extrabold tracking-tight transition cursor-pointer active:scale-95 whitespace-nowrap shadow-lg shadow-emerald-500/20"
            >
              <PlusCircle className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Tạo Nhanh CLB</span>
              <span className="sm:hidden">Tạo CLB</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(prev => !prev)}
              className="lg:hidden p-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-200 hover:text-white cursor-pointer"
              aria-label="Mở menu điều hướng"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-800 bg-slate-950 px-4 py-3 space-y-1.5">
            {NAV_LINKS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="w-full text-left px-3 py-2.5 rounded-lg text-sm font-semibold text-slate-200 hover:bg-slate-900 hover:text-emerald-400 transition cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      <main className="flex-1">
        <section className="relative overflow-hidden border-b border-slate-800/80">
          <div className="absolute inset-0">
            <img
              src={heroArenaImg}
              alt={`Không khí thi đấu cầu lông và pickleball tại nhà thi đấu đa môn ${SITE.brandName}`}
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-slate-950 via-slate-950/90 to-slate-950/55" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-transparent to-slate-950/40" />
          </div>

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-12 sm:pt-24 sm:pb-20 lg:pt-28 lg:pb-24">
            <div className="max-w-3xl space-y-5 sm:space-y-6">
              <p className="text-xs sm:text-sm font-bold uppercase tracking-[0.2em] text-emerald-400">
                Cầu Lông · Pickleball · Tennis · Bóng Đá Phong Trào
              </p>

              <h1
                className="font-display font-extrabold uppercase tracking-tight text-white leading-[0.95]"
                style={{ fontSize: 'clamp(2.35rem, 6vw, 4.75rem)' }}
              >
                Vào Sân Là Chiến.{' '}
                <span className="text-emerald-400">Quản Lý CLB</span>{' '}
                <span className="text-orange-400">Gọn Gàng.</span>
              </h1>

              <div className="space-y-2.5 max-w-2xl">
                <p className="text-base sm:text-lg font-bold text-slate-100">
                  “Giữ Lửa Đam Mê — Chuẩn Hóa Mọi Sân Chơi.”
                </p>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                  Từ buổi giao lưu hàng tuần đến những giải đấu phong trào cuối tháng, {SITE.brandName} giúp ban chủ nhiệm chốt kèo nhanh,
                  giữ sổ quỹ rạch ròi và gắn kết cộng đồng thể thao địa phương ngay trên điện thoại.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => openCreate('hero_create_club')}
                  className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black uppercase tracking-wide transition cursor-pointer shadow-xl shadow-emerald-500/25 active:scale-95"
                >
                  <Zap className="w-4 h-4 shrink-0" />
                  <span>Tạo Không Gian CLB Ngay</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => openLogin('hero_login')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-lg border border-slate-700 bg-slate-900/90 hover:border-emerald-500/60 text-slate-100 text-sm font-bold transition cursor-pointer"
                >
                  <LogIn className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Đăng Nhập CLB</span>
                </button>
              </div>
            </div>

            <div className="mt-10 sm:mt-16 pt-7 sm:pt-8 border-t border-slate-800/90 grid grid-cols-2 md:grid-cols-4 gap-5 sm:gap-8">
              <div>
                <div className="font-display text-3xl sm:text-4xl font-extrabold text-white tabular-nums">
                  {publicStats ? publicStats.clubCount.toLocaleString('vi-VN') : clubs.length}
                </div>
                <div className="text-xs font-semibold text-slate-400 mt-1">
                  Câu lạc bộ trong hệ thống
                </div>
              </div>
              <div>
                <div className="font-display text-3xl sm:text-4xl font-extrabold text-emerald-400 tabular-nums">
                  {publicStats ? publicStats.memberCount.toLocaleString('vi-VN') : '—'}
                </div>
                <div className="text-xs font-semibold text-slate-400 mt-1">
                  Thành viên đã đăng ký
                </div>
              </div>
              <div>
                <div className="font-display text-3xl sm:text-4xl font-extrabold text-orange-400 tabular-nums">
                  {publicStats ? publicStats.matchCount.toLocaleString('vi-VN') : '—'}
                </div>
                <div className="text-xs font-semibold text-slate-400 mt-1">
                  Trận đấu đã ghi nhận
                </div>
              </div>
              <div>
                <div className="font-display text-3xl sm:text-4xl font-extrabold text-white tabular-nums">
                  {publicStats ? publicStats.tournamentCount.toLocaleString('vi-VN') : '—'}
                </div>
                <div className="text-xs font-semibold text-slate-400 mt-1">
                  Giải đấu đã tạo
                </div>
              </div>
            </div>
            <p className="mt-4 text-[11px] text-slate-500">
              Số liệu tổng hợp trực tiếp từ cơ sở dữ liệu hệ thống
              {publicStats && publicStats.demoClubCount > 0
                ? `, trong đó có ${publicStats.demoClubCount} CLB dữ liệu mẫu.`
                : '.'}
            </p>
          </div>
        </section>

        {upcomingTournaments.length > 0 && (
          <section id="upcoming" className="py-12 sm:py-20 border-b border-slate-800/70 bg-slate-950">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8 sm:space-y-10">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div className="space-y-2 max-w-2xl">
                  <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-400">
                    Giải Đấu Công Khai
                  </p>
                  <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                    Giải Đấu Sắp &amp; Đang Diễn Ra
                  </h2>
                  <p className="text-sm text-slate-400">
                    Các giải đấu công khai đến từ câu lạc bộ trên hệ thống — bấm để xem bảng đấu, lịch thi đấu và kết quả trực tiếp.
                  </p>
                </div>
                <span className="inline-flex items-center gap-2 self-start md:self-auto px-3 py-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-[11px] font-bold text-amber-300 whitespace-nowrap">
                  <Trophy className="w-3.5 h-3.5" />
                  {upcomingTournaments.length} giải đang được ghim
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {upcomingTournaments.map((item) => {
                  const isOngoing = item.status === 'ongoing';
                  const dateText = item.startDate
                    ? `${formatTournamentDay(item.startDate)}${
                        item.endDate && item.endDate !== item.startDate
                          ? ` → ${formatTournamentDay(item.endDate)}`
                          : ''
                      }`
                    : 'Lịch sẽ cập nhật';
                  return (
                    <article
                      key={item.id}
                      data-testid={`home-upcoming-tournament-${item.id}`}
                      className="group relative overflow-hidden rounded-xl border border-slate-800 hover:border-emerald-500/50 transition bg-slate-900 flex flex-col"
                    >
                      <div className="relative h-36 sm:h-40 overflow-hidden bg-gradient-to-br from-amber-950/70 via-slate-900 to-emerald-950/60">
                        {item.backgroundUrl ? (
                          <TournamentBackgroundImage
                            src={item.backgroundUrl}
                            testId={`home-upcoming-background-${item.id}`}
                          />
                        ) : (
                          <Trophy className="absolute right-4 bottom-3 w-12 h-12 text-amber-400/25" />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-slate-950/10" />
                        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                              isOngoing
                                ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                                : 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                            }`}
                          >
                            {isOngoing && <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />}
                            {isOngoing ? 'Đang diễn ra' : 'Sắp diễn ra'}
                          </span>
                          {item.sport && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-950/70 border border-white/10 text-slate-200">
                              {item.sport}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="p-4 sm:p-5 flex flex-col gap-3 flex-1">
                        <div className="space-y-1.5">
                          <h3 className="text-base sm:text-lg font-extrabold text-white leading-snug line-clamp-2">
                            {item.name}
                          </h3>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <CalendarCheck2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span className="font-semibold">{dateText}</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <MapPin className="w-3.5 h-3.5 text-orange-400 shrink-0" />
                              <span className="truncate">
                                {item.clubName}
                                {item.clubRegion
                                  ? ` · ${item.clubRegion}`
                                  : item.clubLocation
                                    ? ` · ${item.clubLocation}`
                                    : ''}
                              </span>
                            </span>
                          </div>
                        </div>

                        {item.categories.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {item.categories.slice(0, 3).map((cat) => (
                              <span
                                key={cat}
                                className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-bold text-slate-300"
                              >
                                {cat}
                              </span>
                            ))}
                            {item.categories.length > 3 && (
                              <span className="px-2 py-0.5 text-[10px] font-bold text-slate-500">
                                +{item.categories.length - 3} hạng mục
                              </span>
                            )}
                          </div>
                        )}

                        {item.description && (
                          <p className="text-xs text-slate-400 line-clamp-2">{item.description}</p>
                        )}

                        <div className="mt-auto pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <Users className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="truncate">
                              {item.teamCount > 0 ? `${item.teamCount} đội` : 'Chưa có đội'}
                              {item.matchCount > 0 ? ` · ${item.completedMatchCount}/${item.matchCount} trận` : ''}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void openPublicTournament(item)}
                            data-testid={`home-upcoming-open-${item.id}`}
                            className="inline-flex items-center gap-1 text-emerald-400 font-bold hover:text-emerald-300 cursor-pointer whitespace-nowrap"
                          >
                            Xem giải
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-500">
                Danh sách lấy trực tiếp từ các giải đấu đang mở hoặc đang diễn ra của CLB công khai trên hệ thống.
              </p>
            </div>
          </section>
        )}

        <section id="quick-setup" className="py-12 sm:py-20 border-b border-slate-800/70 bg-slate-900/35">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8 sm:space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
                  Hướng Dẫn Khởi Tạo Nhanh
                </p>
                <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                  3 Bước Vận Hành CLB Cho Admin Mới
                </h2>
              </div>
              <button
                type="button"
                onClick={() => openCreate('quick_setup_create_club')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-black transition cursor-pointer self-start md:self-auto whitespace-nowrap"
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                <span>Bắt Đầu Tạo CLB Ngay</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {SETUP_STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <div
                    key={step.num}
                    className="rounded-xl border border-slate-800 bg-slate-950/90 p-5 sm:p-6 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className={`font-display text-2xl font-extrabold tabular-nums ${step.accent}`}>
                          Bước {step.num}
                        </span>
                        <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                          <Icon className={`w-4 h-4 ${step.accent}`} />
                        </div>
                      </div>
                      <h3 className="text-lg font-extrabold text-white">
                        {step.title}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                        {step.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section id="sports" className="py-14 sm:py-24 border-b border-slate-800/70 bg-slate-950">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-12">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-400">
                  Đa Bộ Môn Thể Thao
                </p>
                <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                  Một Nền Tảng — Phù Hợp Mọi Sân Đấu
                </h2>
              </div>
              <p className="text-sm text-slate-400 max-w-md">
                Thiết kế tối giản cho cả cô chú trung niên lẫn các bạn trẻ gen Z. Mở máy lên là ghi tỉ số và chốt quỹ trong vài giây.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden flex flex-col">
                <div className="aspect-[16/10] w-full overflow-hidden bg-slate-950">
                  <img
                    src={racketActionImg}
                    alt="Thi đấu Cầu lông và Pickleball tại CLB phong trào"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-6 flex-1">
                  <div className="space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                      01 · Cầu Lông (Badminton)
                    </div>
                    <h3 className="text-lg font-extrabold text-white">Đơn 1-1 &amp; Đôi 2-2</h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Ghi nhanh tỉ số từng trận đơn hay đôi, tự động tính tiền thua theo mức quy định và tổng kết tiền cầu cuối buổi chỉ trong tích tắc.
                    </p>
                  </div>
                  <div className="space-y-2 sm:border-l sm:border-slate-800 sm:pl-6">
                    <div className="text-xs font-bold uppercase tracking-wider text-orange-400">
                      02 · Pickleball
                    </div>
                    <h3 className="text-lg font-extrabold text-white">Xoay Vòng Cực Nhanh</h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Chạm 11 hoặc 15 điểm chỉ với 1 lần nhập, tự động cập nhật bảng vinh danh tỉ lệ thắng cho hội nhóm chơi sân mỗi tối.
                    </p>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden flex flex-col">
                <div className="aspect-[16/10] w-full overflow-hidden bg-slate-950">
                  <img
                    src={outdoorHubImg}
                    alt="Sân Tennis và sân Bóng đá mini ngoài trời vào buổi tối"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-6 flex-1">
                  <div className="space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                      03 · Tennis
                    </div>
                    <h3 className="text-lg font-extrabold text-white">Theo Dõi Quỹ Sân &amp; Kèo</h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Quản lý lịch đánh cố định, ghi kết quả set đấu ngắn (6-4, 7-5), công khai từng khoản thu hội phí tháng/quý.
                    </p>
                  </div>
                  <div className="space-y-2 sm:border-l sm:border-slate-800 sm:pl-6">
                    <div className="text-xs font-bold uppercase tracking-wider text-orange-400">
                      04 · Bóng Đá (5 · 7 · 11)
                    </div>
                    <h3 className="text-lg font-extrabold text-white">Chia Tiền Sân &amp; Tiền Nước</h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                      Ghi kết quả trận giao hữu, quản lý quỹ đội bóng minh bạch thu/chi từng trận, dễ dàng mời kèo các đội cùng quận.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="py-14 sm:py-24 border-b border-slate-800/70 bg-slate-900/30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-12">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
                Vận Hành CLB Tinh Gọn
              </p>
              <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                5 Công Cụ Thiết Yếu — Ai Cũng Dùng Được Ngay
              </h2>
              <p className="text-sm text-slate-400">
                Không cần cài app phức tạp, không cần biết Excel. Mọi thao tác được tối ưu cho điện thoại ngay tại sân.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {CORE_FEATURES.map((feat) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={feat.num}
                    className={`${feat.wide ? 'lg:col-span-2' : ''} rounded-xl border border-slate-800 bg-slate-950/90 p-5 sm:p-7 flex flex-col justify-between gap-4`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-4">
                        <span className="font-mono text-xs font-bold text-emerald-400">{feat.num}</span>
                        <Icon className={`w-5 h-5 shrink-0 ${feat.iconColor}`} />
                      </div>
                      <h3 className={`${feat.wide ? 'text-xl' : 'text-lg'} font-extrabold text-white`}>
                        {feat.title}
                      </h3>
                      <p className={`text-sm text-slate-400 leading-relaxed ${feat.wide ? 'max-w-2xl' : ''}`}>
                        {feat.desc}
                      </p>
                    </div>
                    <div className="text-xs text-slate-500 pt-3 border-t border-slate-800/80">
                      {feat.note}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <AffiliateSlot
          placement="varena:home"
          page="/"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 border-b border-slate-800/70 bg-slate-950"
        />

        <section id="pricing" className="py-14 sm:py-20 border-b border-slate-800/70 bg-slate-950">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
                Chi Phí Sử Dụng
              </p>
              <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                Chi Phí &amp; Điều Kiện Sử Dụng
              </h2>
              <p className="text-sm text-slate-400">
                Bảng giá công khai chưa được niêm yết. Bạn có thể tạo CLB để trải nghiệm, sau đó liên hệ chủ nền tảng để được thông báo điều kiện sử dụng chính thức.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="rounded-xl border-2 border-emerald-500/60 bg-slate-900/70 p-5 sm:p-7 flex flex-col gap-4 relative">
                <span className="absolute top-4 right-4 text-[10px] font-black uppercase tracking-wider bg-emerald-500 text-slate-950 px-2 py-1 rounded-full">
                  Dùng thử
                </span>
                <div className="space-y-1">
                  <h3 className="text-lg font-extrabold text-white">Gói CLB Phong Trào</h3>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-3xl sm:text-4xl font-extrabold text-emerald-400">Dùng thử</span>
                    <span className="text-xs font-semibold text-slate-400">/ điều kiện thông báo sau</span>
                  </div>
                  <p className="text-xs text-slate-400">Phù hợp hội nhóm chơi cố định, CLB nội bộ, giải hội thao cuối tuần.</p>
                </div>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-300">
                  {[
                    'Tạo không gian CLB riêng với mật khẩu xem cho thành viên',
                    'Ghi trận đơn 1-1 / đôi 2-2 và tự động chốt quỹ thua',
                    'Sổ quỹ thu chi, báo cáo tuần / tháng / quý / năm',
                    'Bảng vinh danh, quản lý thành viên và giải đấu chia bảng',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => openCreate('pricing_create_club')}
                  className="mt-auto w-full py-2.5 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-black transition cursor-pointer"
                >
                  Tạo CLB Ngay
                </button>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 sm:p-7 flex flex-col gap-4">
                <div className="space-y-1">
                  <h3 className="text-lg font-extrabold text-white">Gói Tổ Chức / Doanh Nghiệp</h3>
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-3xl sm:text-4xl font-extrabold text-orange-400">Liên hệ</span>
                    <span className="text-xs font-semibold text-slate-400">/ thỏa thuận riêng</span>
                  </div>
                  <p className="text-xs text-slate-400">Dành cho liên đoàn, trung tâm thể thao, chuỗi CLB hoặc đơn vị tổ chức giải.</p>
                </div>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-300">
                  {[
                    'Quản lý nhiều CLB dưới một tài khoản quản trị',
                    'Tên miền riêng và giao diện theo nhận diện thương hiệu',
                    'Hỗ trợ thiết lập dữ liệu ban đầu và đào tạo vận hành',
                    'Ưu tiên bổ sung tính năng theo quy trình tổ chức giải',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <a
                  href={SITE.ownerLinks.contact}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent('cta_click', { screen: 'home', metadata: { cta_position: 'pricing_contact' } })
                  }
                  className="mt-auto w-full py-2.5 px-4 rounded-lg border border-orange-500/60 text-orange-300 hover:bg-orange-500/10 text-xs sm:text-sm font-black text-center transition"
                >
                  Liên Hệ Tư Vấn
                </a>
              </div>
            </div>
          </div>
        </section>

        <section id="proposals" className="py-14 sm:py-24 border-b border-slate-800/70 bg-slate-950">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              <div className="lg:col-span-5 space-y-6">
                <div className="space-y-3">
                  <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-400">
                    Đề Xuất Mở Rộng Cho CLB
                  </p>
                  <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                    5 Tính Năng Nâng Tầm Vận Hành CLB
                  </h2>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Gợi ý 5 module mở rộng dành cho các hội nhóm Cầu lông, Pickleball, Tennis và Bóng đá phong trào,
                    giúp chủ CLB tiết kiệm thời gian quản lý.
                  </p>
                </div>

                <div className="rounded-xl overflow-hidden border border-slate-800 bg-slate-900">
                  <img
                    src={communityCelebrationImg}
                    alt="Thành viên CLB thể thao ăn mừng sau giải đấu giao lưu cộng đồng"
                    className="w-full aspect-[4/3] object-cover"
                  />
                </div>
              </div>

              <div className="lg:col-span-7 space-y-4">
                {PROPOSED_FEATURES.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.num}
                      className="rounded-xl border border-slate-800 bg-slate-900/60 hover:border-emerald-500/40 p-4 sm:p-5 transition flex items-start gap-3.5 sm:gap-4"
                    >
                      <div className="w-10 h-10 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-center shrink-0 text-emerald-400">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-xs font-bold text-orange-400 shrink-0">{item.num}</span>
                          <h3 className="text-sm sm:text-base font-extrabold text-white">{item.title}</h3>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">{item.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section id="regions" className="py-14 sm:py-24 bg-slate-900/40 border-b border-slate-800/70">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
                  Khoanh Vùng Địa Lý &amp; Giao Lưu Phong Trào
                </p>
                <h2 className="font-display text-3xl sm:text-5xl font-extrabold uppercase tracking-tight text-white">
                  Danh Bạ CLB Theo Khu Vực
                </h2>
                <p className="text-sm text-slate-400">
                  Phân nhóm CLB theo tỉnh thành và quận huyện để các đơn vị tổ chức giải đấu hoặc đội bạn dễ dàng tìm kiếm, mời gọi giao lưu cọ xát.
                </p>
              </div>

              <button
                type="button"
                onClick={() => openCreate('regions_create_club')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 text-xs sm:text-sm font-black transition cursor-pointer shrink-0 whitespace-nowrap"
              >
                <PlusCircle className="w-4 h-4 shrink-0" />
                <span>Đăng Ký CLB Vào Khu Vực</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-5 relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên CLB, đường dẫn /ten-clb hoặc tên sân..."
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="md:col-span-7 flex flex-wrap items-center gap-2">
                  {REGION_OPTIONS.map((region) => {
                    const active = selectedRegion === region.id;
                    return (
                      <button
                        key={region.id}
                        type="button"
                        onClick={() => setSelectedRegion(region.id)}
                        className={`px-3 py-2 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-slate-900 border border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {region.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="text-xs font-semibold text-slate-500 mr-1">Bộ môn:</span>
                  {SPORT_FILTERS.map((sport) => {
                    const active = selectedSport === sport.id;
                    return (
                      <button
                        key={sport.id}
                        type="button"
                        onClick={() => setSelectedSport(sport.id)}
                        className={`px-2.5 py-1.5 rounded-md text-xs font-bold transition cursor-pointer ${
                          active
                            ? 'bg-slate-800 text-emerald-400 border border-emerald-500/40'
                            : 'text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                      >
                        {sport.label}
                      </button>
                    );
                  })}
                </div>

                <span className="text-xs font-mono text-slate-400 tabular-nums">
                  Hiển thị {filteredClubs.length} / {clubs.length} CLB
                </span>
              </div>
            </div>

            {filteredClubs.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-8 sm:p-10 text-center space-y-3">
                <p className="text-sm font-bold text-slate-200">
                  Chưa có câu lạc bộ nào khớp bộ lọc khu vực hoặc bộ môn này.
                </p>
                <div className="pt-2 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRegion('all');
                      setSelectedSport('all');
                      setSearchQuery('');
                    }}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
                  >
                    Xem tất cả CLB
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreate('regions_empty_create_club')}
                    className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-black text-slate-950 transition cursor-pointer"
                  >
                    Tạo CLB Khu Vực Mới
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredClubs.map((club) => {
                  const sport = getClubSport(club);
                  return (
                    <div
                      key={club.id}
                      className="rounded-xl border border-slate-800 bg-slate-950 hover:border-emerald-500/50 transition p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex items-center gap-3">
                            {club.logoUrl && (
                              <img
                                src={club.logoUrl}
                                alt={`Logo ${club.name}`}
                                className="w-11 h-11 rounded-xl object-cover border border-slate-700 shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-orange-400">
                                {sport.label}
                              </div>
                              <h3 className="text-lg font-extrabold text-white truncate mt-0.5">
                                {club.name}
                              </h3>
                              <p className="text-xs font-mono text-emerald-400 truncate mt-0.5">
                                /{club.slug}
                              </p>
                            </div>
                          </div>
                          <span
                            title="Trang CLB được bảo vệ bằng mật khẩu riêng"
                            className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-amber-400 shrink-0"
                          >
                            <Lock className="w-4 h-4" />
                          </span>
                        </div>

                        {club.description && (
                          <p className="text-xs text-slate-400 line-clamp-2">
                            {club.description}
                          </p>
                        )}

                        <div className="space-y-1.5 text-xs text-slate-300 pt-2 border-t border-slate-800/80">
                          {club.location && (
                            <div className="flex items-center gap-2">
                              <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span className="truncate">{club.location}</span>
                            </div>
                          )}
                          {club.phone && (
                            <div className="flex items-center gap-2" data-testid={`home-club-phone-${club.id}`}>
                              <Phone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <a href={`tel:${club.phone}`} className="truncate hover:text-emerald-400 transition">
                                {club.phone}
                              </a>
                            </div>
                          )}
                          <div className="flex items-center justify-between text-xs pt-0.5">
                            <span className="text-slate-500">Quỹ thua mặc định:</span>
                            <span className="font-mono font-bold text-amber-400 tabular-nums">
                              {club.defaultLossFeePerPlayer.toLocaleString('vi-VN')}đ / người
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          trackEvent('cta_click', { screen: 'home', metadata: { cta_position: 'club_enter' } });
                          setActiveClub(club, true);
                        }}
                        className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-emerald-500 text-slate-100 hover:text-slate-950 border border-slate-700 hover:border-emerald-400 text-xs font-extrabold transition flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>Vào Không Gian CLB</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="py-14 sm:py-20 bg-slate-950">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-6">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
              Đồng Hành Cùng Cộng Đồng Thể Thao Phong Trào
            </p>
            <h2
              className="font-display font-extrabold uppercase tracking-tight text-white leading-none"
              style={{ fontSize: 'clamp(2rem, 4.5vw, 3.75rem)' }}
            >
              Sẵn Sàng Đưa Câu Lạc Bộ Của Bạn Lên Sân Số?
            </h2>
            <p className="text-sm sm:text-base text-slate-400 max-w-2xl mx-auto">
              Khởi tạo ngôi nhà chung cho câu lạc bộ của bạn ngay hôm nay — lưu giữ từng trận cầu, minh bạch từng đồng quỹ và sẵn sàng kết nối giao lưu cùng các đội bạn.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => openCreate('final_cta_create_club')}
                className="inline-flex items-center justify-center gap-2.5 px-7 py-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-black uppercase tracking-wide transition cursor-pointer shadow-xl shadow-emerald-500/25 active:scale-95"
              >
                <PlusCircle className="w-5 h-5" />
                <span>Tạo Nhanh CLB Ngay</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      <Footer />

      {loginModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <span>Đăng Nhập Admin CLB</span>
              </h3>
              <button
                type="button"
                onClick={closeLoginModal}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {ownedMatches.length > 1 ? (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-300 font-semibold">
                  Chọn câu lạc bộ thuộc quyền quản lý của bạn:
                </p>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {ownedMatches.map(({ club, adminToken }) => (
                    <button
                      key={club.id}
                      type="button"
                      onClick={() => {
                        setClubAdminSession(club.id, club.adminUsername || loginUsername.trim(), adminToken);
                        closeLoginModal();
                        setActiveClub(club, true);
                      }}
                      className="w-full text-left p-3.5 rounded-xl border border-slate-800 bg-slate-950 hover:border-emerald-500/60 transition flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold text-white truncate">{club.name}</div>
                        <div className="text-xs font-mono text-emerald-400 truncate">/{club.slug}</div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-emerald-400 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {loginError && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
                    <span>{loginError}</span>
                  </div>
                )}

                <form onSubmit={handleAdminLogin} noValidate autoComplete="off" className="space-y-3.5">
                  <div>
                    <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      <span>ID Đăng Nhập</span>
                    </label>
                    <input
                      type="text"
                      autoFocus
                      autoComplete="off"
                      name="varena-login-id"
                      value={loginUsername}
                      onChange={(e) => setLoginUsername(e.target.value)}
                      placeholder="Nhập ID quản trị CLB..."
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 mb-1.5">
                      <Lock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Mật Khẩu</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showLoginPass ? 'text' : 'password'}
                        autoComplete="new-password"
                        name="varena-login-pass"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Nhập mật khẩu..."
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPass(!showLoginPass)}
                        className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white p-0.5 cursor-pointer"
                        tabIndex={-1}
                      >
                        {showLoginPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={closeLoginModal}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                    >
                      Đóng
                    </button>
                    <button
                      type="submit"
                      disabled={loginSubmitting}
                      className="flex-1 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-black transition cursor-pointer disabled:opacity-50"
                    >
                      {loginSubmitting ? 'Đang kiểm tra...' : 'Đăng Nhập'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
