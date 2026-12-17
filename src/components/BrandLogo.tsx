import React from 'react';
import { SITE } from '../config/site.ts';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  wordmarkClassName?: string;
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showWordmark = true,
  wordmarkClassName = '',
  className = '',
}) => {
  const iconDim = size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-11 h-11' : 'w-9 h-9';
  const textSize = size === 'sm' ? 'text-xl' : size === 'lg' ? 'text-3xl' : 'text-2xl';
  const [firstPart, ...restParts] = SITE.brandName.split('-');
  const hasSplit = restParts.length > 0 && firstPart.length > 0;
  const accentPart = restParts.join('-');

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${iconDim} shrink-0`}
        aria-hidden="true"
      >
        <rect
          x="2"
          y="2"
          width="36"
          height="36"
          rx="9"
          fill="#0F172A"
          stroke="#10B981"
          strokeWidth="2"
        />
        {/* Dynamic court-line V chevron + high-velocity orange apex slash */}
        <path
          d="M9 11.5L17.6 29.5H22.2L31 11.5H25.7L19.9 24.3L14.2 11.5H9Z"
          fill="#10B981"
        />
        <path
          d="M22.5 8.5L32.5 8.5L26.2 21.5L22.5 18.2L26.8 11.8H21.2L22.5 8.5Z"
          fill="#F97316"
        />
      </svg>
      {showWordmark && (
        <span
          className={`font-display font-extrabold tracking-wide uppercase leading-none text-white whitespace-nowrap ${textSize} ${wordmarkClassName}`}
        >
          {hasSplit ? (
            <>
              {firstPart}-<span className="text-emerald-400">{accentPart}</span>
            </>
          ) : (
            SITE.brandName
          )}
        </span>
      )}
    </span>
  );
};
