import React from 'react';
import { Club } from '../types/index.ts';
import {
  Check,
  Copy,
  Download,
  QrCode,
  Smartphone,
  X,
} from 'lucide-react';
import { ClubJoinTokenControls, useClubQrShare } from './ClubQrShare.tsx';

interface ClubQrShareModalProps {
  club: Club;
  isOpen: boolean;
  onClose: () => void;
}

export const ClubQrShareModal: React.FC<ClubQrShareModalProps> = ({ club, isOpen, onClose }) => {
  const qr = useClubQrShare(club, isOpen);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <QrCode className="w-5 h-5 text-emerald-400 shrink-0" />
              <span className="truncate">QR Vào CLB</span>
            </h3>
            <span className="text-xs font-mono text-emerald-400 block truncate">/{club.slug}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer shrink-0"
            title="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="bg-white rounded-2xl p-3.5 mx-auto w-fit shadow-xl border-2 border-emerald-500/30 text-center">
          {qr.qrDataUrl ? (
            <img src={qr.qrDataUrl} alt={`Mã QR tham gia ${club.name}`} className="w-48 h-48 block mx-auto" />
          ) : (
            <div className="w-48 h-48 flex items-center justify-center text-slate-500 text-xs">
              Đang tạo mã QR...
            </div>
          )}
          <div className="mt-1.5 text-[11px] font-mono font-bold text-slate-900">/{club.slug}</div>
          <div className="text-[10px] font-bold text-slate-600 mt-0.5">
            {qr.activeJoinToken ? 'QR vào nhanh — có thời hạn' : 'QR thường — cần mật khẩu xem CLB'}
          </div>
        </div>

        <div className="flex items-start gap-2 text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2">
          <Smartphone className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>
            In hoặc dán mã này tại sân. Thành viên quét bằng camera điện thoại để mở trang CLB
            {qr.activeJoinToken
              ? ' và vào xem ngay trong thời gian mã còn hiệu lực.'
              : ' (nhập mật khẩu xem CLB).'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={qr.copyLink}
            className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            {qr.copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">Đã sao chép</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Sao chép link</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={qr.downloadQr}
            disabled={!qr.qrDataUrl}
            className="py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Tải ảnh QR</span>
          </button>
        </div>

        <ClubJoinTokenControls club={club} qr={qr} />
      </div>
    </div>
  );
};
