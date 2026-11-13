import React from 'react';
import { Club } from '../types/index.ts';
import { BrandLogo } from './BrandLogo.tsx';

interface FooterProps {
  activeClub?: Club | null;
  onGoHome?: () => void;
}

export const Footer: React.FC<FooterProps> = ({ activeClub, onGoHome }) => {
  return (
    <footer className="bg-slate-900/70 border-t border-slate-800/80 pt-8 pb-8 mb-14 md:mb-0 text-xs text-slate-400">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          {/* Brand & Active Club Context */}
          <div className="space-y-2 text-center md:text-left">
            <div className="flex items-center justify-center md:justify-start gap-3 flex-wrap">
              {onGoHome ? (
                <button
                  type="button"
                  onClick={onGoHome}
                  className="cursor-pointer hover:opacity-90 transition"
                >
                  <BrandLogo size="sm" />
                </button>
              ) : (
                <BrandLogo size="sm" />
              )}
              {activeClub && (
                <span className="text-slate-400 border-l border-slate-700 pl-3">
                  CLB: <strong className="text-slate-200">{activeClub.name}</strong>{' '}
                  <span className="font-mono text-emerald-400 text-[11px]">/{activeClub.slug}</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              <strong className="text-slate-200">ZUKATEK</strong> — Đội ngũ phát triển sản phẩm số cho cá nhân, nhóm và doanh nghiệp.{' '}
              <span className="text-emerald-400/90 italic">Build Simple. Grow Beyond.</span>
            </p>
          </div>

          {/* ZUKATEK Official Links */}
          <div className="flex flex-wrap items-center justify-center md:justify-end gap-x-5 gap-y-2 text-[11px] font-medium">
            <a
              href="https://zukatek.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 hover:text-emerald-400 transition whitespace-nowrap"
            >
              Về ZUKATEK
            </a>
            <a
              href="https://zukatek.com/products"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 hover:text-emerald-400 transition whitespace-nowrap"
            >
              Sản phẩm
            </a>
            <a
              href="https://zukatek.com/#team"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 hover:text-emerald-400 transition whitespace-nowrap"
            >
              Đội ngũ
            </a>
            <a
              href="https://zukatek.com/blog"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 hover:text-emerald-400 transition whitespace-nowrap"
            >
              Blog
            </a>
            <a
              href="https://zukatek.com/#contact"
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-400 hover:text-emerald-300 font-semibold transition whitespace-nowrap"
            >
              Liên hệ tư vấn
            </a>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            © 2026{' '}
            <a
              href="https://zukatek.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-400 hover:text-emerald-300 font-bold transition"
            >
              ZUKATEK
            </a>
            . Bản quyền thuộc ZUKATEK (
            <a
              href="https://zukatek.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-400 hover:text-emerald-300 underline underline-offset-2 transition"
            >
              https://zukatek.com/
            </a>
            )
          </span>
          <span className="text-slate-500">
            V-ARENA — Giữ Lửa Đam Mê · Chuẩn Hóa Mọi Sân Chơi
          </span>
        </div>
      </div>
    </footer>
  );
};
