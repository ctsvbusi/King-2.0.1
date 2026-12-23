import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

interface OtpCodeInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  onComplete?: (code: string) => void;
}

/**
 * Accessible 6-digit numeric OTP input with paste support, SMS/email autofill
 * (`autoComplete="one-time-code"`), and arrow/backspace keyboard navigation.
 */
export function OtpCodeInput({
  value,
  onChange,
  length = 6,
  disabled = false,
  autoFocus = true,
  invalid = false,
  onComplete,
}: OtpCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, idx) => value[idx] ?? '');

  const focusIndex = (idx: number) => {
    const clamped = Math.max(0, Math.min(length - 1, idx));
    const el = inputRefs.current[clamped];
    if (el) {
      el.focus();
      el.select();
    }
  };

  const applyValue = (raw: string, startIndex: number) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) return;

    const chars = Array.from({ length }, (_, i) => value[i] ?? '');
    if (clean.length >= length) {
      const next = clean.slice(0, length);
      onChange(next);
      focusIndex(length - 1);
      if (next.length === length) onComplete?.(next);
      return;
    }

    let cursor = startIndex;
    for (let i = 0; i < clean.length && cursor < length; i++) {
      chars[cursor] = clean[i];
      cursor++;
    }
    const next = chars.join('').slice(0, length);
    onChange(next);
    if (next.length === length && !next.includes(' ')) {
      focusIndex(length - 1);
      onComplete?.(next);
    } else {
      focusIndex(Math.min(cursor, length - 1));
    }
  };

  const handleDigitChange = (index: number, raw: string) => {
    if (disabled) return;
    const onlyDigits = raw.replace(/\D/g, '');
    if (!onlyDigits) {
      const chars = digits.slice();
      chars[index] = '';
      onChange(chars.join(''));
      return;
    }
    applyValue(onlyDigits, index);
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const chars = digits.slice();
      if (chars[index]) {
        chars[index] = '';
        onChange(chars.join(''));
      } else if (index > 0) {
        chars[index - 1] = '';
        onChange(chars.join(''));
        focusIndex(index - 1);
      }
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusIndex(index - 1);
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusIndex(index + 1);
      return;
    }
    if (e.key === 'Home') {
      e.preventDefault();
      focusIndex(0);
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      focusIndex(length - 1);
    }
  };

  const handlePaste = (index: number, e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (disabled) return;
    const pasted = e.clipboardData.getData('text');
    if (pasted) {
      applyValue(pasted, pasted.replace(/\D/g, '').length >= length ? 0 : index);
    }
  };

  return (
    <div
      className="grid grid-cols-6 gap-2 sm:gap-2.5"
      role="group"
      aria-label={`Code de vérification à ${length} chiffres`}
    >
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={length}
          value={digit}
          disabled={disabled}
          autoFocus={autoFocus && index === 0}
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          aria-label={`Chiffre ${index + 1} sur ${length}`}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => handleDigitChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={(e) => handlePaste(index, e)}
          className={`w-full min-h-[54px] sm:min-h-[58px] rounded-[16px] text-center font-display font-bold text-xl sm:text-2xl text-white tabular-nums transition-all focus:outline-none focus:ring-2 disabled:opacity-55 ${
            invalid
              ? 'bg-[#2A1414]/92 border border-[#7A3232] focus:border-[#F87171] focus:ring-[#F87171]/35'
              : digit
                ? 'bg-[#122618]/92 border border-[#24F56A]/75 focus:border-[#24F56A] focus:ring-[#24F56A]/45'
                : 'bg-[#161D19]/88 border border-white/16 focus:border-[#24F56A] focus:bg-[#142018]/92 focus:ring-[#24F56A]/45'
          }`}
        />
      ))}
    </div>
  );
}
