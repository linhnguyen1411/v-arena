import React, { useState, useEffect, useMemo } from 'react';
import { useClub } from '../context/ClubContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { FundReport, Transaction } from '../types/index.ts';
import { api } from '../services/api.ts';
import { 
  CircleDollarSign, TrendingUp, TrendingDown, Wallet, Calendar, 
  Plus, Trash2, Award, ShieldAlert, Coins, Filter, ChevronLeft, ChevronRight,
  Loader2, AlertCircle, CheckCircle2, Pencil
} from 'lucide-react';
import { DateInputVn } from './DateInputVn.tsx';

type PeriodMode = 'all' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
type CategoryFilter = 'all' | 'income' | 'expense';

const TX_PAGE_SIZE = 20;

const INCOME_TYPE_OPTIONS = [
  { value: 'income_match_loss', label: 'Thu tiền phạt thua trận' },
  { value: 'income_membership', label: 'Thu quỹ hội phí định kỳ' },
  { value: 'income_sponsor', label: 'Tiền tài trợ / Ủng hộ' },
];

const EXPENSE_TYPE_OPTIONS = [
  { value: 'expense_court', label: 'Tiền thuê sân cầu lông' },
  { value: 'expense_shuttlecock', label: 'Mua ống cầu Yonex / Ba Sao' },
  { value: 'expense_drinks', label: 'Tiền nước uống / Nước ngọt' },
  { value: 'expense_prize', label: 'Giải thưởng / Cúp / Huy chương' },
  { value: 'expense_other', label: 'Chi khác (Ăn uống, giao lưu)' },
];

function getVietnamTodayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getPeriodKeys(dateStr: string) {
  const parts = dateStr.split('-').map(Number);
  const date =
    parts.length === 3 && !parts.some(Number.isNaN)
      ? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0))
      : new Date(dateStr);

  if (Number.isNaN(date.getTime())) {
    return {
      weekly: 'Không rõ',
      monthly: 'Không rõ',
      quarterly: 'Không rõ',
      yearly: 'Không rõ',
    };
  }
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const oneJan = new Date(Date.UTC(year, 0, 1));
  const numberOfDays = Math.floor((date.getTime() - oneJan.getTime()) / (24 * 60 * 60 * 1000));
  const weekNum = Math.ceil((oneJan.getUTCDay() + 1 + numberOfDays) / 7);
  return {
    weekly: `Tuần ${weekNum}/${year}`,
    monthly: `T${month + 1}/${year}`,
    quarterly: `Quý ${Math.floor(month / 3) + 1}/${year}`,
    yearly: `Năm ${year}`,
  };
}

function formatVietnamDateTime(dateStr: string, createdAtStr?: string): { dateLabel: string; timeLabel: string } {
  const parts = dateStr.split('-');
  const formattedDateFromStr =
    parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateStr;

  if (!createdAtStr) {
    return { dateLabel: formattedDateFromStr, timeLabel: '' };
  }

  const created = new Date(createdAtStr);
  if (Number.isNaN(created.getTime())) {
    return { dateLabel: formattedDateFromStr, timeLabel: '' };
  }

  const vnYmd = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(created);

  const vnDate = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(created);

  const vnTime = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(created);

  if (vnYmd === dateStr) {
    return { dateLabel: vnDate, timeLabel: vnTime };
  }

  return { dateLabel: formattedDateFromStr, timeLabel: vnTime };
}

export const FundReportView: React.FC = () => {
  const { activeClub } = useClub();
  const { isAdminOfClub, getAuthTokenForClub, getAccessTokenForClub, handleClubAccessError } = useAuth();
  const accessToken = activeClub ? getAccessTokenForClub(activeClub.id) : undefined;
  const isClubAdmin = activeClub ? isAdminOfClub(activeClub.id) : false;

  const [report, setReport] = useState<FundReport | null>(null);
  const [loading, setLoading] = useState(false);

  // Filter State: Tuần / Tháng / Quý / Năm + kỳ cụ thể + loại Thu/Chi
  const [periodMode, setPeriodMode] = useState<PeriodMode>('all');
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [txPage, setTxPage] = useState(1);
  const [showAddTxModal, setShowAddTxModal] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);

  // New Transaction Form State
  const [txCategory, setTxCategory] = useState<'income' | 'expense' | ''>('');
  const [txType, setTxType] = useState('');
  const [txAmount, setTxAmount] = useState<number | ''>('');
  const [txDesc, setTxDesc] = useState('');
  const [txDate, setTxDate] = useState(getVietnamTodayString());
  const [txFormError, setTxFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const openAddTxModal = () => {
    setEditingTx(null);
    setTxCategory('');
    setTxType('');
    setTxAmount('');
    setTxDesc('');
    setTxDate(getVietnamTodayString());
    setTxFormError(null);
    setShowAddTxModal(true);
  };

  const openEditTxModal = (tx: Transaction) => {
    setEditingTx(tx);
    setTxCategory(tx.category);
    setTxType(tx.type);
    setTxAmount(tx.amount);
    setTxDesc(tx.description);
    setTxDate(tx.date);
    setTxFormError(null);
    setShowAddTxModal(true);
  };

  const closeTxModal = () => {
    if (submitting) return;
    setShowAddTxModal(false);
    setEditingTx(null);
  };

  useEffect(() => {
    if (activeClub) {
      loadReport(activeClub.id);
    }
  }, [activeClub?.id, accessToken]);

  const loadReport = async (clubId: number) => {
    try {
      setLoading(true);
      const data = await api.getFundReport(clubId, accessToken);
      setReport(data);
    } catch (err: any) {
      console.error('Failed to load fund report:', err);
      handleClubAccessError(clubId, err);
      showToast('error', err?.message || 'Không thể tải báo cáo quỹ.');
    } finally {
      setLoading(false);
    }
  };

  const handleChangePeriodMode = (mode: PeriodMode) => {
    setPeriodMode(mode);
    setSelectedPeriodKey('all');
  };

  const handleAddTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClub || submitting) return;
    if (!isClubAdmin) {
      setTxFormError('Chỉ Admin CLB mới có quyền thêm bút toán quỹ. Vui lòng đăng nhập Admin.');
      return;
    }
    if (!txCategory) {
      setTxFormError('Vui lòng chọn loại Thu hoặc Chi.');
      return;
    }
    if (!txType) {
      setTxFormError('Vui lòng chọn nhóm thu/chi.');
      return;
    }
    const amount = txAmount === '' ? Number.NaN : Number(txAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setTxFormError('Số tiền phải lớn hơn 0.');
      return;
    }
    if (!txDesc.trim()) {
      setTxFormError('Vui lòng nhập mô tả chi tiết.');
      return;
    }
    if (!txDate) {
      setTxFormError('Vui lòng nhập ngày giao dịch hợp lệ theo dạng dd/mm/yyyy.');
      return;
    }

    setSubmitting(true);
    setTxFormError(null);
    try {
      if (editingTx) {
        await api.updateTransaction(activeClub.id, editingTx.id, {
          category: txCategory,
          type: txType,
          amount,
          description: txDesc.trim(),
          date: txDate,
        }, getAuthTokenForClub(activeClub.id));
        setShowAddTxModal(false);
        setEditingTx(null);
        showToast('success', 'Đã cập nhật bút toán trong sổ quỹ.');
      } else {
        await api.createTransaction(activeClub.id, {
          category: txCategory,
          type: txType,
          amount,
          description: txDesc.trim(),
          date: txDate,
          recordedBy: activeClub.adminUsername || 'Admin CLB',
        }, getAuthTokenForClub(activeClub.id));
        setShowAddTxModal(false);
        showToast('success', 'Đã lưu bút toán vào sổ quỹ.');
      }
      await loadReport(activeClub.id);
    } catch (err: any) {
      console.error('Failed to save transaction:', err);
      setTxFormError(err.message || 'Không thể lưu giao dịch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTx = async (tx: Transaction) => {
    if (!activeClub || !isClubAdmin) return;
    const label = `${tx.description} (${tx.amount.toLocaleString('vi-VN')}đ)`;
    if (!confirm(`Bạn có chắc muốn xóa bút toán "${label}" khỏi sổ quỹ?`)) return;

    try {
      await api.deleteTransaction(activeClub.id, tx.id, getAuthTokenForClub(activeClub.id));
      showToast('success', 'Đã xóa bút toán.');
      await loadReport(activeClub.id);
    } catch (err: any) {
      console.error('Failed to delete transaction:', err);
      showToast('error', err.message || 'Không thể xóa giao dịch.');
    }
  };

  const periodStatsMap = useMemo(() => {
    if (!report || periodMode === 'all') return {};
    if (periodMode === 'weekly') return report.weeklyStats || {};
    if (periodMode === 'monthly') return report.monthlyStats || {};
    if (periodMode === 'quarterly') return report.quarterlyStats || {};
    return report.yearlyStats || {};
  }, [report, periodMode]);

  // Mỗi kỳ là một dòng, sinh đủ và đúng thứ tự từ kỳ sớm nhất đến kỳ muộn nhất.
  // Kỳ không phát sinh thu/chi vẫn hiển thị với giá trị 0.
  const periodRows = useMemo(() => {
    if (!report || periodMode === 'all') return [];

    const dated = report.transactions
      .map((tx) => tx.date)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (dated.length === 0) return [];

    const countMap = new Map<string, number>();
    for (const dateStr of dated) {
      const key = getPeriodKeys(dateStr)[periodMode];
      countMap.set(key, (countMap.get(key) ?? 0) + 1);
    }

    const rows: { key: string; income: number; expense: number; count: number }[] = [];
    const seen = new Set<string>();
    const cursor = new Date(`${dated[0]}T12:00:00Z`);
    const end = new Date(`${dated[dated.length - 1]}T12:00:00Z`);

    while (cursor <= end) {
      const key = getPeriodKeys(cursor.toISOString().slice(0, 10))[periodMode];
      if (!seen.has(key)) {
        seen.add(key);
        const stat = periodStatsMap[key];
        rows.push({
          key,
          income: stat?.income ?? 0,
          expense: stat?.expense ?? 0,
          count: countMap.get(key) ?? 0,
        });
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    return rows;
  }, [report, periodMode, periodStatsMap]);

  const orderedPeriodOptions = useMemo(() => periodRows.map((row) => row.key), [periodRows]);

  const periodTotals = useMemo(
    () =>
      periodRows.reduce(
        (acc, row) => ({
          count: acc.count + row.count,
          income: acc.income + row.income,
          expense: acc.expense + row.expense,
        }),
        { count: 0, income: 0, expense: 0 }
      ),
    [periodRows]
  );

  const filteredTransactions = useMemo(() => {
    if (!report) return [];
    return report.transactions.filter((tx) => {
      if (categoryFilter !== 'all' && tx.category !== categoryFilter) {
        return false;
      }
      if (periodMode !== 'all' && selectedPeriodKey !== 'all') {
        const keys = getPeriodKeys(tx.date);
        if (keys[periodMode] !== selectedPeriodKey) {
          return false;
        }
      }
      return true;
    });
  }, [report, periodMode, selectedPeriodKey, categoryFilter]);

  const filteredTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const tx of filteredTransactions) {
      if (tx.category === 'income') income += tx.amount;
      else expense += tx.amount;
    }
    return {
      income,
      expense,
      diff: income - expense,
    };
  }, [filteredTransactions]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / TX_PAGE_SIZE));
  const pageStart = (txPage - 1) * TX_PAGE_SIZE;
  const pagedTransactions = useMemo(
    () => filteredTransactions.slice(pageStart, pageStart + TX_PAGE_SIZE),
    [filteredTransactions, pageStart]
  );

  const pageNumbers = useMemo(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages = new Set([1, totalPages, txPage - 1, txPage, txPage + 1]);
    return [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  }, [totalPages, txPage]);

  useEffect(() => {
    setTxPage(1);
  }, [periodMode, selectedPeriodKey, categoryFilter]);

  useEffect(() => {
    if (txPage > totalPages) setTxPage(totalPages);
  }, [txPage, totalPages]);

  if (loading) {
    return <div className="p-12 text-center text-slate-400">Đang tải báo cáo tài chính sổ quỹ...</div>;
  }

  if (!report) {
    return <div className="p-12 text-center text-slate-400">Không có dữ liệu tài chính.</div>;
  }

  const { summary, topFundContributors } = report;

  const periodLabel =
    periodMode === 'weekly' ? 'tuần'
      : periodMode === 'monthly' ? 'tháng'
        : periodMode === 'quarterly' ? 'quý'
          : 'năm';

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed top-20 right-4 z-[60] max-w-xs p-3.5 rounded-xl border shadow-2xl flex items-start gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-2 ${
            toast.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="break-words">{toast.text}</span>
        </div>
      )}

      {/* Top Banner & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 p-4 sm:p-6 rounded-2xl border border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <CircleDollarSign className="w-6 h-6 text-emerald-400 shrink-0" />
            <h1 className="text-xl sm:text-2xl font-extrabold text-white">
              Sổ Quỹ & Báo Cáo Thu Chi
            </h1>
          </div>
          <p className="text-xs text-slate-400">
            {isClubAdmin
              ? 'Ghi nhận toàn bộ các khoản thu và chi của quỹ hội, hỗ trợ lọc báo cáo theo tuần, tháng, quý, năm'
              : 'Theo dõi các khoản thu và chi của quỹ hội, lọc báo cáo theo tuần, tháng, quý, năm. Chỉ Admin CLB mới có quyền ghi sổ quỹ.'}
          </p>
        </div>

        {isClubAdmin && (
          <button
            type="button"
            onClick={openAddTxModal}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm shadow-md shadow-emerald-600/20 transition cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            + Thêm Bút Toán Thu / Chi
          </button>
        )}
      </div>

      {/* Metric Highlights */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Current Balance */}
        <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-emerald-950/60 to-slate-900 border border-emerald-500/40 shadow-xl space-y-1.5">
          <div className="flex items-center justify-between text-slate-400 text-[10px] sm:text-xs font-semibold">
            <span>SỐ DƯ QUỸ</span>
            <Wallet className="w-4 h-4 text-emerald-400 shrink-0" />
          </div>
          <div className="text-lg sm:text-2xl font-black text-emerald-400 font-mono">
            {summary.currentBalance.toLocaleString('vi-VN')} <span className="text-xs font-semibold text-slate-400">đ</span>
          </div>
          <p className="text-[10px] sm:text-[11px] text-slate-400 hidden sm:block">
            Số dư khả dụng phục vụ sân & cầu
          </p>
        </div>

        {/* Total Income */}
        <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-xl space-y-1.5">
          <div className="flex items-center justify-between text-slate-400 text-[10px] sm:text-xs font-semibold">
            <span>TỔNG THU QUỸ</span>
            <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
          </div>
          <div className="text-lg sm:text-2xl font-extrabold text-white font-mono">
            +{summary.totalIncome.toLocaleString('vi-VN')} <span className="text-xs font-semibold text-slate-400">đ</span>
          </div>
          <div className="text-[10px] sm:text-[11px] text-emerald-400 flex items-center gap-1 truncate">
            <Coins className="w-3 h-3 shrink-0" />
            <span className="truncate">Phạt trận: {summary.matchLossFundIncome.toLocaleString('vi-VN')}đ</span>
          </div>
        </div>

        {/* Total Expense */}
        <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-xl space-y-1.5">
          <div className="flex items-center justify-between text-slate-400 text-[10px] sm:text-xs font-semibold">
            <span>TỔNG CHI QUỸ</span>
            <TrendingDown className="w-4 h-4 text-rose-400 shrink-0" />
          </div>
          <div className="text-lg sm:text-2xl font-extrabold text-rose-400 font-mono">
            -{summary.totalExpense.toLocaleString('vi-VN')} <span className="text-xs font-semibold text-slate-400">đ</span>
          </div>
          <p className="text-[10px] sm:text-[11px] text-slate-400 truncate">
            Sân {summary.courtExpense.toLocaleString('vi-VN')}đ · Cầu {summary.shuttleExpense.toLocaleString('vi-VN')}đ
          </p>
        </div>

        {/* Match Loss Fund Highlights */}
        <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 border border-slate-800 shadow-xl space-y-1.5">
          <div className="flex items-center justify-between text-slate-400 text-[10px] sm:text-xs font-semibold">
            <span>TIỀN PHẠT THUA</span>
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          </div>
          <div className="text-lg sm:text-2xl font-extrabold text-amber-400 font-mono">
            {summary.matchLossFundIncome.toLocaleString('vi-VN')} <span className="text-xs font-semibold text-slate-400">đ</span>
          </div>
          <p className="text-[10px] sm:text-[11px] text-slate-400 hidden sm:block">
            Thu tự động sau các trận thua
          </p>
        </div>
      </div>

      {/* MAIN UNIFIED TABLE: Toàn Bộ Thu Chi Quỹ Hội + Lọc Báo Cáo Tuần / Tháng / Quý / Năm */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-4 sm:p-6 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
              <Calendar className="w-5 h-5 text-emerald-400 shrink-0" />
              Bảng Ghi Thu Chi Quỹ Hội{' '}
              {periodMode === 'all'
                ? `(${filteredTransactions.length} khoản)`
                : `(Tổng hợp theo ${periodLabel} — ${periodRows.length} kỳ)`}
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {periodMode === 'all'
                ? 'Toàn bộ số tiền thu và chi của quỹ hội — lọc nhanh theo tuần, tháng, quý hoặc năm'
                : `Mỗi dòng là một ${periodLabel} theo thứ tự thời gian — kỳ không phát sinh thu chi hiển thị 0`}
            </p>
          </div>

          {/* Filter theo Chu Kỳ: Tất cả / Tuần / Tháng / Quý / Năm */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'weekly', label: 'Tuần' },
                { id: 'monthly', label: 'Tháng' },
                { id: 'quarterly', label: 'Quý' },
                { id: 'yearly', label: 'Năm' },
              ] as { id: PeriodMode; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleChangePeriodMode(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  periodMode === tab.id
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Sub-filters: Chọn kỳ cụ thể + Lọc Thu / Chi */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-950/70 p-3 rounded-xl border border-slate-800/90">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1">
              <Filter className="w-3.5 h-3.5 text-emerald-400" />
              Bộ lọc:
            </span>

            {periodMode !== 'all' && (
              <select
                value={selectedPeriodKey}
                onChange={(e) => setSelectedPeriodKey(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">
                  Tất cả các {periodMode === 'weekly' ? 'tuần' : periodMode === 'monthly' ? 'tháng' : periodMode === 'quarterly' ? 'quý' : 'năm'}
                </option>
                {orderedPeriodOptions.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800 text-[11px]">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                  categoryFilter === 'all' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Thu & Chi
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('income')}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                  categoryFilter === 'income' ? 'bg-emerald-500/20 text-emerald-400' : 'text-slate-400 hover:text-white'
                }`}
              >
                Chỉ Thu (+)
              </button>
              <button
                type="button"
                onClick={() => setCategoryFilter('expense')}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                  categoryFilter === 'expense' ? 'bg-rose-500/20 text-rose-400' : 'text-slate-400 hover:text-white'
                }`}
              >
                Chỉ Chi (-)
              </button>
            </div>
          </div>

          {/* Tổng hợp kết quả theo bộ lọc đang chọn */}
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
            <span className="text-emerald-400 font-bold">
              Thu: +{filteredTotals.income.toLocaleString('vi-VN')}đ
            </span>
            <span className="text-rose-400 font-bold">
              Chi: {filteredTotals.expense === 0 ? '0đ' : `-${filteredTotals.expense.toLocaleString('vi-VN')}đ`}
            </span>
            <span className={`font-black ${filteredTotals.diff >= 0 ? 'text-amber-400' : 'text-rose-400'}`}>
              Cân đối: {filteredTotals.diff >= 0 ? '+' : ''}{filteredTotals.diff.toLocaleString('vi-VN')}đ
            </span>
          </div>
        </div>

        {/* Bảng tổng hợp: mỗi kỳ một dòng, đúng thứ tự thời gian, kỳ trống = 0 */}
        {periodMode !== 'all' && (
          <div className="space-y-3">
            {/* Mobile: mỗi kỳ một card gọn, không tràn ngang */}
            <div className="sm:hidden space-y-2">
              {periodRows.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-950 rounded-xl border border-slate-800">
                  Chưa có dữ liệu thu chi
                </div>
              ) : (
                <>
                  {periodRows.map((row) => {
                    const diff = row.income - row.expense;
                    const isSelected = selectedPeriodKey === row.key;
                    return (
                      <button
                        key={row.key}
                        type="button"
                        onClick={() => setSelectedPeriodKey(isSelected ? 'all' : row.key)}
                        className={`w-full text-left px-3 py-2.5 rounded-xl border transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/10 border-emerald-500/50'
                            : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isSelected ? 'bg-emerald-400' : 'bg-slate-700'
                                }`}
                              />
                              <span className="truncate">{row.key}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5">
                              {row.count} khoản
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-[11px] text-emerald-400">
                              +{row.income.toLocaleString('vi-VN')}đ
                            </div>
                            <div className="font-mono text-[11px] text-rose-400">
                              {row.expense === 0 ? '0đ' : `-${row.expense.toLocaleString('vi-VN')}đ`}
                            </div>
                            <div
                              className={`font-mono text-xs font-bold ${
                                diff >= 0 ? 'text-amber-400' : 'text-rose-400'
                              }`}
                            >
                              {diff >= 0 ? '+' : ''}
                              {diff.toLocaleString('vi-VN')}đ
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })}

                  <div className="rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2.5 space-y-1.5">
                    <div className="text-[10px] font-bold uppercase text-slate-300">
                      Tổng {periodRows.length} kỳ · {periodTotals.count} khoản
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono text-center">
                      <div>
                        <div className="text-[9px] text-slate-500 uppercase font-sans font-bold">Thu</div>
                        <div className="text-emerald-400">+{periodTotals.income.toLocaleString('vi-VN')}đ</div>
                      </div>
                      <div>
                        <div className="text-[9px] text-slate-500 uppercase font-sans font-bold">Chi</div>
                        <div className="text-rose-400">{periodTotals.expense === 0 ? '0đ' : `-${periodTotals.expense.toLocaleString('vi-VN')}đ`}</div>
                      </div>
                      <div>
                        <div className="text-[9px] text-slate-500 uppercase font-sans font-bold">Cân đối</div>
                        <div
                          className={`font-bold ${
                            periodTotals.income - periodTotals.expense >= 0
                              ? 'text-amber-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {periodTotals.income - periodTotals.expense >= 0 ? '+' : ''}
                          {(periodTotals.income - periodTotals.expense).toLocaleString('vi-VN')}đ
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Desktop: bảng đầy đủ */}
            <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 font-bold uppercase text-[10px] border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Kỳ {periodLabel}</th>
                  <th className="py-2.5 px-3 text-center">Số khoản</th>
                  <th className="py-2.5 px-3 text-right">Tổng thu</th>
                  <th className="py-2.5 px-3 text-right">Tổng chi</th>
                  <th className="py-2.5 px-3 text-right">Cân đối</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {periodRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      Chưa có dữ liệu thu chi
                    </td>
                  </tr>
                ) : (
                  periodRows.map((row) => {
                    const diff = row.income - row.expense;
                    const isSelected = selectedPeriodKey === row.key;
                    return (
                      <tr
                        key={row.key}
                        onClick={() => setSelectedPeriodKey(isSelected ? 'all' : row.key)}
                        className={`cursor-pointer transition ${
                          isSelected ? 'bg-emerald-500/10' : 'hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-bold text-slate-100 whitespace-nowrap">
                          <span className="flex items-center gap-1.5">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                isSelected ? 'bg-emerald-400' : 'bg-slate-700'
                              }`}
                            />
                            {row.key}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-slate-400">
                          {row.count}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-emerald-400 whitespace-nowrap">
                          +{row.income.toLocaleString('vi-VN')}đ
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-rose-400 whitespace-nowrap">
                          {row.expense === 0 ? '0đ' : `-${row.expense.toLocaleString('vi-VN')}đ`}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-bold whitespace-nowrap ${
                            diff >= 0 ? 'text-amber-400' : 'text-rose-400'
                          }`}
                        >
                          {diff >= 0 ? '+' : ''}
                          {diff.toLocaleString('vi-VN')}đ
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {periodRows.length > 0 && (
                <tfoot className="border-t border-slate-700 bg-slate-950/70">
                  <tr className="font-bold">
                    <td className="py-2.5 px-3 text-slate-200 uppercase text-[10px]">
                      Tổng {periodRows.length} kỳ
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono text-slate-300">
                      {periodTotals.count}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-400 whitespace-nowrap">
                      +{periodTotals.income.toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-rose-400 whitespace-nowrap">
                      {periodTotals.expense === 0 ? '0đ' : `-${periodTotals.expense.toLocaleString('vi-VN')}đ`}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono whitespace-nowrap ${
                        periodTotals.income - periodTotals.expense >= 0
                          ? 'text-amber-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {periodTotals.income - periodTotals.expense >= 0 ? '+' : ''}
                      {(periodTotals.income - periodTotals.expense).toLocaleString('vi-VN')}đ
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
            </div>
          </div>
        )}

        {/* Chỉ hiển thị danh sách từng bút toán ở chế độ "Tất cả" */}
        {periodMode === 'all' && (
          <>
            {/* Mobile Cards (<md) - Không bao giờ tràn ngang */}
            <div className="md:hidden space-y-2.5">
              {filteredTransactions.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-950 rounded-xl border border-slate-800">
                  Không có khoản thu chi nào trong kỳ đã chọn
                </div>
              ) : (
                pagedTransactions.map((tx) => {
              const isIncome = tx.category === 'income';
              const { dateLabel, timeLabel } = formatVietnamDateTime(tx.date, tx.createdAt);
              return (
                <div
                  key={tx.id}
                  className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                        isIncome
                          ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                      }`}>
                        {isIncome ? 'Thu' : 'Chi'}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 truncate">
                        {dateLabel}{timeLabel ? ` · ${timeLabel}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`font-mono font-black text-sm ${
                        isIncome ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {isIncome ? '+' : '-'}{tx.amount.toLocaleString('vi-VN')}đ
                      </span>
                      {isClubAdmin && (
                        <>
                          {tx.relatedMatchId == null && (
                            <button
                              type="button"
                              onClick={() => openEditTxModal(tx)}
                              className="p-1 text-slate-500 hover:text-emerald-400 transition cursor-pointer"
                              title="Sửa bút toán"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteTx(tx)}
                            className="p-1 text-slate-500 hover:text-rose-400 transition cursor-pointer"
                            title="Xóa bút toán"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-slate-200 font-medium break-words">
                    {tx.description}
                  </p>
                  {tx.recordedBy && (
                    <div className="text-[10px] text-slate-500">
                      Người ghi: {tx.recordedBy}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950 text-slate-400 font-bold uppercase text-[11px] border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-3">Ngày giờ (VN)</th>
                <th className="py-2.5 px-3">Loại</th>
                <th className="py-2.5 px-3">Nội Dung Thu / Chi</th>
                <th className="py-2.5 px-3">Người Ghi</th>
                <th className="py-2.5 px-3 text-right">Số Tiền (VNĐ)</th>
                {isClubAdmin && <th className="py-2.5 px-2 text-center">Sửa / Xóa</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={isClubAdmin ? 6 : 5} className="py-8 text-center text-slate-500">
                    Không có khoản thu chi nào trong kỳ đã chọn
                  </td>
                </tr>
              ) : (
                pagedTransactions.map((tx) => {
                  const isIncome = tx.category === 'income';
                  const { dateLabel, timeLabel } = formatVietnamDateTime(tx.date, tx.createdAt);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-800/40 transition">
                      <td className="py-3 px-3 font-mono text-slate-300 whitespace-nowrap">
                        <span>{dateLabel}</span>
                        {timeLabel && (
                          <span className="text-slate-500 ml-1.5">{timeLabel}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          isIncome ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                        }`}>
                          {isIncome ? 'Thu' : 'Chi'}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-200">
                        {tx.description}
                      </td>
                      <td className="py-3 px-3 text-slate-400 text-[11px]">
                        {tx.recordedBy || 'Hệ thống'}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono font-bold text-sm whitespace-nowrap ${
                        isIncome ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {isIncome ? '+' : '-'}{tx.amount.toLocaleString('vi-VN')} đ
                      </td>
                      {isClubAdmin && (
                        <td className="py-3 px-2 text-center whitespace-nowrap">
                          {tx.relatedMatchId == null && (
                            <button
                              type="button"
                              onClick={() => openEditTxModal(tx)}
                              className="p-1 text-slate-500 hover:text-emerald-400 transition cursor-pointer"
                              title="Sửa bút toán"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteTx(tx)}
                            className="p-1 text-slate-500 hover:text-rose-400 transition cursor-pointer"
                            title="Xóa bút toán"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

            {filteredTransactions.length > 0 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                <div className="text-[11px] text-slate-400 font-mono">
                  Hiển thị {pageStart + 1}–{Math.min(pageStart + TX_PAGE_SIZE, filteredTransactions.length)} / {filteredTransactions.length} khoản
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                    disabled={txPage <= 1}
                    className="flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-700 text-[11px] font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Trước
                  </button>

                  {pageNumbers.map((pageNum, idx) => (
                    <React.Fragment key={pageNum}>
                      {idx > 0 && pageNum - pageNumbers[idx - 1] > 1 && (
                        <span className="px-1 text-slate-500 text-xs">…</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setTxPage(pageNum)}
                        className={`min-w-[28px] px-2 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                          pageNum === txPage
                            ? 'bg-emerald-500 text-slate-950'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                      >
                        {pageNum}
                      </button>
                    </React.Fragment>
                  ))}

                  <button
                    type="button"
                    onClick={() => setTxPage((p) => Math.min(totalPages, p + 1))}
                    disabled={txPage >= totalPages}
                    className="flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg border border-slate-700 text-[11px] font-bold text-slate-300 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
                  >
                    Sau
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom: Top "Nhà Tài Trợ Bất Đắc Dĩ" (Top Loser Contributors) */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 p-4 sm:p-6 shadow-xl space-y-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Award className="w-5 h-5 text-amber-400 shrink-0" />
            <h3 className="text-base sm:text-lg font-bold text-white">
              Vinh Danh: "Nhà Tài Trợ Bất Đắc Dĩ"
            </h3>
          </div>
          <p className="text-xs text-slate-400">
            Top thành viên đóng góp tiền quỹ nhiều nhất qua các trận thua
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {topFundContributors.map((m, idx) => (
            <div
              key={m.id}
              className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 hover:border-amber-500/30 transition"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className={`w-7 h-7 rounded-full flex items-center justify-center font-black text-xs shrink-0 ${
                  idx === 0 ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20' :
                  idx === 1 ? 'bg-slate-300 text-slate-950' :
                  idx === 2 ? 'bg-amber-700 text-white' : 'bg-slate-800 text-slate-400'
                }`}>
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-100 truncate">
                    {m.name}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {m.nickname ? `"${m.nickname}" • ` : ''}Thua {m.totalLosses} trận
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="font-mono font-black text-amber-400 text-sm">
                  {m.totalFundContributed.toLocaleString('vi-VN')} đ
                </div>
                <div className="text-[10px] text-slate-500 font-medium">Đã nộp quỹ</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* MODAL: Add Manual Transaction */}
      {showAddTxModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-2xl w-full max-w-md p-5 sm:p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              {editingTx ? <Pencil className="w-5 h-5 text-emerald-400" /> : <Plus className="w-5 h-5 text-emerald-400" />}
              {editingTx ? 'Sửa Bút Toán Quỹ' : 'Thêm Khoản Thu / Chi Mới'}
            </h3>

            <form onSubmit={handleAddTransaction} noValidate className="space-y-4">
              <fieldset disabled={submitting} className="space-y-4">
              {txFormError && (
                <p className="text-xs font-semibold text-rose-400 flex items-start gap-1.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{txFormError}</span>
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setTxCategory('income');
                    setTxType('income_membership');
                    setTxFormError(null);
                  }}
                  className={`py-2 px-3 rounded-xl font-bold text-xs border transition cursor-pointer ${
                    txCategory === 'income'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Khoản Thu (+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTxCategory('expense');
                    setTxType('expense_court');
                    setTxFormError(null);
                  }}
                  className={`py-2 px-3 rounded-xl font-bold text-xs border transition cursor-pointer ${
                    txCategory === 'expense'
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  Khoản Chi (-)
                </button>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Loại Thu/Chi</label>
                <select
                  value={txType}
                  onChange={(e) => { setTxType(e.target.value); setTxFormError(null); }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  {txCategory === '' && <option value="">-- Chọn loại Thu hoặc Chi --</option>}
                  {txType &&
                    !(txCategory === 'income' ? INCOME_TYPE_OPTIONS : txCategory === 'expense' ? EXPENSE_TYPE_OPTIONS : []).some(
                      (option) => option.value === txType
                    ) && <option value={txType}>{txType}</option>}
                  {(txCategory === 'income' ? INCOME_TYPE_OPTIONS : txCategory === 'expense' ? EXPENSE_TYPE_OPTIONS : []).map(
                    (option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Số Tiền (VNĐ)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={txAmount}
                  placeholder="VD: 300000"
                  onChange={(e) => {
                    const raw = e.target.value;
                    setTxAmount(raw === '' ? '' : Number(raw));
                    setTxFormError(null);
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 font-mono text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Mô tả chi tiết</label>
                <input
                  type="text"
                  value={txDesc}
                  onChange={(e) => { setTxDesc(e.target.value); setTxFormError(null); }}
                  placeholder="VD: Tiền thuê sân Kỳ Hòa 3 giờ x 150k"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Ngày giao dịch (dd/mm/yyyy)</label>
                <DateInputVn
                  value={txDate}
                  onChange={(iso) => { setTxDate(iso); setTxFormError(null); }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeTxModal}
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Đang lưu...
                    </>
                  ) : editingTx ? (
                    'Lưu Thay Đổi'
                  ) : (
                    'Lưu Bút Toán'
                  )}
                </button>
              </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
