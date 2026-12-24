import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

export interface SearchableSelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface SearchableSelectProps {
  value: string;
  options: SearchableSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
  emptyText?: string;
}

function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '-- Chọn --',
  disabled = false,
  testId,
  ariaLabel,
  emptyText = 'Không tìm thấy đội phù hợp',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filterActive, setFilterActive] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const selected = useMemo(
    () => options.find((option) => option.value === value) || null,
    [options, value]
  );

  const filtered = useMemo(() => {
    if (!filterActive) return options;
    const needle = normalizeSearch(query);
    if (!needle) return options;
    return options.filter((option) => {
      const haystack = `${option.label} ${option.hint || ''}`;
      return normalizeSearch(haystack).includes(needle);
    });
  }, [filterActive, options, query]);

  const safeActiveIndex = filtered.length
    ? Math.min(activeIndex, filtered.length - 1)
    : -1;

  useEffect(() => {
    if (!open) return;
    const onOutsidePointer = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setFilterActive(false);
      }
    };
    document.addEventListener('mousedown', onOutsidePointer);
    document.addEventListener('touchstart', onOutsidePointer);
    return () => {
      document.removeEventListener('mousedown', onOutsidePointer);
      document.removeEventListener('touchstart', onOutsidePointer);
    };
  }, [open]);

  const openDropdown = () => {
    if (disabled) return;
    setQuery(selected?.label || '');
    setFilterActive(false);
    setActiveIndex(0);
    setOpen(true);
  };

  const selectOption = (option: SearchableSelectOption) => {
    onChange(option.value);
    setQuery(option.label);
    setFilterActive(false);
    setOpen(false);
  };

  const clearSelection = () => {
    onChange('');
    setQuery('');
    setFilterActive(false);
    setActiveIndex(0);
    setOpen(true);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const displayValue = open ? query : selected?.label || '';

  return (
    <div ref={rootRef} className="relative w-full">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        aria-activedescendant={
          open && safeActiveIndex >= 0
            ? `${listboxId}-option-${filtered[safeActiveIndex]?.value}`
            : undefined
        }
        autoComplete="off"
        value={displayValue}
        placeholder={placeholder}
        disabled={disabled}
        data-testid={testId}
        onFocus={openDropdown}
        onClick={() => {
          if (!open) openDropdown();
        }}
        onChange={(e) => {
          const next = e.target.value;
          setQuery(next);
          setFilterActive(true);
          setOpen(true);
          setActiveIndex(0);
          if (value && next !== (selected?.label || '')) {
            onChange('');
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) {
              openDropdown();
            } else {
              setActiveIndex((index) =>
                filtered.length ? Math.min(index + 1, filtered.length - 1) : 0
              );
            }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (open) {
              setActiveIndex((index) => Math.max(index - 1, 0));
            }
          } else if (e.key === 'Enter' && open) {
            if (safeActiveIndex >= 0 && filtered[safeActiveIndex]) {
              e.preventDefault();
              selectOption(filtered[safeActiveIndex]);
            }
          } else if (e.key === 'Escape' && open) {
            e.preventDefault();
            setOpen(false);
            setFilterActive(false);
          }
        }}
        className="w-full bg-slate-800 border border-slate-700 rounded-lg pl-2.5 pr-14 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed"
      />

      <div className="absolute inset-y-0 right-1 flex items-center gap-0.5">
        {value && !disabled && (
          <button
            type="button"
            aria-label="Bỏ chọn đội"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={clearSelection}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700/70 transition cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          aria-label="Mở danh sách đội"
          tabIndex={-1}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) {
              setOpen(false);
              setFilterActive(false);
            } else {
              openDropdown();
              inputRef.current?.focus();
            }
          }}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700/70 transition disabled:opacity-40 cursor-pointer"
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {open && !disabled && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-50 left-0 right-0 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-2xl p-1"
        >
          {filtered.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-slate-400">{emptyText}</div>
          ) : (
            filtered.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === safeActiveIndex;
              return (
                <button
                  key={option.value}
                  id={`${listboxId}-option-${option.value}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={testId ? `${testId}-option-${option.value}` : undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectOption(option)}
                  className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-200'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{option.label}</span>
                    {option.hint && (
                      <span className="block truncate text-[10px] text-slate-400">
                        {option.hint}
                      </span>
                    )}
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
