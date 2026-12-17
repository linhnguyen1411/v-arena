import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { SITE } from '../config/site.ts';
import { getPlacement, type PlacementItem, type PlacementResult } from '../services/satellite.ts';

interface AffiliateSlotProps {
  placement: string;
  page?: string;
  className?: string;
}

const DEFAULT_DISCLOSURE = `Liên kết tiếp thị — ${SITE.brandName} có thể nhận hoa hồng khi bạn mua qua liên kết đối tác. Nội dung này không ảnh hưởng đến tính năng chính.`;

function formatTime(value?: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(parsed);
}

function priceText(item: PlacementItem): string | null {
  if (item.priceLabel) return item.priceLabel;
  if (item.price === null || item.price === undefined || item.price === '') return null;
  if (typeof item.price === 'number') {
    const currency = item.currency || 'VND';
    try {
      return new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
      }).format(item.price);
    } catch {
      return `${item.price.toLocaleString('vi-VN')} ${currency}`;
    }
  }
  return String(item.price);
}

function ItemCard({ item, demo }: { item: PlacementItem; demo: boolean }) {
  const price = priceText(item);
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-extrabold text-slate-100 line-clamp-2">{item.name}</div>
          {item.provider && (
            <div className="text-[11px] text-slate-400 mt-0.5 truncate">{item.provider}</div>
          )}
        </div>
        {demo ? (
          <span className="shrink-0 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-[10px] font-black uppercase tracking-wide text-amber-300">
            Demo
          </span>
        ) : (
          <ExternalLink className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
        )}
      </div>
      <div className="flex items-center justify-between gap-2 pt-2 mt-auto border-t border-slate-800/80">
        <span className="text-xs font-mono font-bold text-emerald-400">
          {price || 'Xem giá tại đối tác'}
        </span>
        {item.updatedAt && (
          <span className="text-[10px] text-slate-500">Cập nhật: {formatTime(item.updatedAt)}</span>
        )}
      </div>
    </>
  );

  const cardClass =
    'rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 flex flex-col gap-2 min-h-[96px]';

  if (demo || !item.href) {
    return (
      <div className={cardClass} data-demo-item="true">
        {body}
      </div>
    );
  }

  return (
    <a
      href={item.href}
      target="_blank"
      rel="sponsored nofollow noopener noreferrer"
      className={`${cardClass} hover:border-emerald-500/50 transition`}
      data-affiliate-link="true"
      data-cart-id={item.cartId}
      data-product-id={item.productId}
    >
      {body}
    </a>
  );
}

export const AffiliateSlot: React.FC<AffiliateSlotProps> = ({ placement, page = '', className = '' }) => {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<PlacementResult | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getPlacement(placement, page)
      .then((res) => {
        if (active) {
          setResult(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setResult(null);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [placement, page]);

  const state = loading ? 'loading' : result?.state || 'not_connected';

  // Hide the entire partner region when CMS is not connected, disabled, empty or still loading.
  if (state !== 'connected' && state !== 'demo') return null;
  if (!result || !result.items || result.items.length === 0) return null;

  const sourceLabel = result?.source?.name || 'CMS';
  const sourceTime = formatTime(result?.source?.updatedAt || result?.source?.fetchedAt || result?.fetchedAt);
  const disclosure = result?.disclosure || DEFAULT_DISCLOSURE;

  return (
    <section
      data-affiliate-slot={placement}
      data-state={state}
      aria-label="Nội dung từ đối tác"
      className={`w-full ${className}`}
    >
      {(state === 'connected' || state === 'demo') && result && (
        <div
          className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
            state === 'demo'
              ? 'border-amber-500/40 bg-amber-500/5'
              : 'border-slate-800 bg-slate-900/40'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-black uppercase tracking-[0.18em] text-slate-300">
                Gợi ý từ đối tác
              </h3>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide border ${
                  state === 'demo'
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {state === 'demo' ? 'Dữ liệu demo' : 'Dữ liệu thật'}
              </span>
            </div>
            <span className="text-[10px] text-slate-500">
              Nguồn: {sourceLabel}
              {sourceTime ? ` · Cập nhật: ${sourceTime}` : ''}
            </span>
          </div>

          {state === 'demo' && (
            <p className="text-[11px] font-semibold text-amber-300/90">
              Đây là dữ liệu demo để minh họa, không phải ưu đãi thật và không thể bấm mua.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {result.items.map((item) => (
              <ItemCard
                key={`${item.cartId}::${item.productId}`}
                item={item}
                demo={state === 'demo' || Boolean(item.demo)}
              />
            ))}
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed border-t border-slate-800/70 pt-2.5">
            {disclosure}
          </p>
        </div>
      )}
    </section>
  );
};
