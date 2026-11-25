import React, { useEffect, useRef, useState } from 'react';

interface DateInputVnProps {
  value: string; // ISO yyyy-mm-dd or ''
  onChange: (isoValue: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}

function isoToDisplay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function displayToIso(text: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export const DateInputVn: React.FC<DateInputVnProps> = ({
  value,
  onChange,
  placeholder = 'dd/mm/yyyy',
  className = '',
  ariaLabel,
}) => {
  const [text, setText] = useState(() => isoToDisplay(value));
  const lastValueRef = useRef(value);

  useEffect(() => {
    if (value !== lastValueRef.current) {
      lastValueRef.current = value;
      setText(isoToDisplay(value));
    }
  }, [value]);

  const handleChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    let formatted = digits;
    if (digits.length >= 5) {
      formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
    } else if (digits.length >= 3) {
      formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    }
    setText(formatted);
    const iso = displayToIso(formatted);
    if (iso) {
      lastValueRef.current = iso;
      onChange(iso);
    } else if (formatted === '') {
      lastValueRef.current = '';
      onChange('');
    }
  };

  const handleBlur = () => {
    if (text && !displayToIso(text)) {
      const restored = isoToDisplay(value);
      if (restored) setText(restored);
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={text}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={handleBlur}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={className}
    />
  );
};
