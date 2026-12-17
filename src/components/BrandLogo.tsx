import React from 'react';
import { SITE } from '../config/site.ts';
import brandLogo from '../assets/images/brand-logo.png';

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
      <img
        src={brandLogo}
        alt=""
        aria-hidden="true"
        className={`${iconDim} shrink-0 rounded-lg object-cover`}
      />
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
