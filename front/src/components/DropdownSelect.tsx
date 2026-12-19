import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { reveal } from '../industrial/motion';

export interface DropdownOption {
  value: string;
  label: string;
}

interface DropdownSelectProps {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  variant?: 'neutral' | 'pill' | 'warn' | 'compact';
  className?: string;
  fullWidth?: boolean;
}

// A top-layer popover also works inside the scrollable contact dialog.
function positionList(trigger: HTMLElement, list: HTMLElement) {
  const anchor = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const left = viewport?.offsetLeft ?? 0;
  const right = left + (viewport?.width ?? document.documentElement.clientWidth);
  const dock = !trigger.closest('dialog') && document.querySelector('.dx-dock')?.getBoundingClientRect();
  const bottom = Math.min(
    top + (viewport?.height ?? window.innerHeight),
    dock && dock.height ? dock.top : Infinity,
  );
  if (anchor.bottom < top || anchor.top > bottom || !anchor.width) return false;
  const width = Math.min(Math.max(anchor.width, 264), right - left - 16);
  const below = bottom - anchor.bottom - 12;
  const above = anchor.top - top - 12;
  list.style.width = width + 'px';
  list.style.left = Math.max(left + 8, Math.min(anchor.left, right - width - 8)) + 'px';
  const flip = below < Math.min(292, list.scrollHeight + 2) && above > below;
  list.style.maxHeight = Math.max(0, Math.min(292, flip ? above : below)) + 'px';
  list.style.top = (flip ? anchor.top - 4 - list.offsetHeight : anchor.bottom + 4) + 'px';
  return true;
}

export function DropdownSelect({
  value,
  options,
  onChange,
  disabled,
  id,
  ariaLabel,
  placeholder = 'Seleccionar...',
  variant = 'neutral',
  className = '',
  fullWidth = false,
}: DropdownSelectProps) {
  const [expanded, setExpanded] = useState(false);
  const open = expanded && !disabled && options.length > 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const typing = useRef({ text: '', time: 0 });

  const selected = options.find((o) => o.value === value);
  const displayText = selected?.label || placeholder;

  useLayoutEffect(() => {
    const button = trigger.current;
    const menu = list.current;
    if (!open || !button || !menu) {
      setExpanded(false);
      return;
    }
    typing.current = { text: '', time: 0 };
    menu.showPopover?.();
    const reposition = (ev?: Event) => {
      if (ev?.target !== menu && !positionList(button, menu)) setExpanded(false);
    };
    const dismiss = (ev: Event) => {
      if (!rootRef.current?.contains(ev.target as Node)) setExpanded(false);
    };
    reposition();
    const current = menu.querySelector<HTMLElement>('[aria-selected="true"]') ?? menu.firstElementChild;
    if (current instanceof HTMLElement) current.focus({ preventScroll: true });
    current?.scrollIntoView({ block: 'nearest' });
    const resetMotion = reveal(menu, 'popup');
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    window.visualViewport?.addEventListener('resize', reposition);
    return () => {
      resetMotion();
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      window.visualViewport?.removeEventListener('resize', reposition);
    };
  }, [open]);

  function close() {
    setExpanded(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return;
    if (event.key === 'Tab') return close();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = options.length - 1;
    const index = Number((event.target as HTMLElement).dataset.index);
    let next = -1;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        return close();
      case 'ArrowDown':
        next = Math.min(last, index + 1);
        break;
      case 'ArrowUp':
        next = Math.max(0, index - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default: {
        if (event.key.length !== 1 || event.key === ' ') return;
        const key = event.key.toLocaleLowerCase('es');
        const previous = typing.current;
        const prefix = event.timeStamp - previous.time < 700 && previous.text !== key ? previous.text : '';
        const text = prefix + key;
        typing.current = { text, time: event.timeStamp };
        // Repeated letters cycle through matches, including past “Todas las obras”.
        const start = prefix ? index : index + 1;
        for (let offset = 0; offset < options.length; offset++) {
          const candidate = (start + offset) % options.length;
          const label = options[candidate].label.slice(0, text.length);
          if (label.localeCompare(text, 'es', { sensitivity: 'base' }) === 0) {
            next = candidate;
            break;
          }
        }
        if (next === -1) return;
      }
    }
    event.preventDefault();
    const option = list.current?.children[next];
    if (option instanceof HTMLElement) option.focus();
  }

  const triggerClasses =
    variant === 'pill'
      ? 'h-8 px-2.5 rounded-[6px] bg-[#EBF0FA] hover:bg-[#DCE6F9] border border-[#C5D4F2] text-[#1C3D8C] font-medium text-[13.5px]'
      : variant === 'warn'
        ? 'h-8 px-2.5 rounded-[6px] bg-[#FDF3EC] hover:bg-[#FCE6D6] border border-[#F5CBB0] text-[#B84A0E] font-medium text-[13.5px]'
        : variant === 'compact'
          ? 'h-8 px-2.5 rounded-[6px] bg-white hover:border-[#1C3D8C] border border-[#C8C5BA] text-[#17191C] font-medium text-[12.5px]'
          : 'h-10 px-3 rounded-[6px] bg-white hover:border-[#1C3D8C] border border-[#C8C5BA] text-[#17191C] text-[14px]';

  const iconColor =
    variant === 'pill' ? 'text-[#1C3D8C]' : variant === 'warn' ? 'text-[#B84A0E]' : 'text-[#6B7280]';

  return (
    <div
      ref={rootRef}
      className={`min-w-0 max-w-full ${fullWidth ? 'w-full block' : 'inline-block align-middle'} ${className}`}
    >
      <button
        type="button"
        ref={trigger}
        id={id}
        disabled={disabled || options.length === 0}
        aria-label={ariaLabel}
        aria-describedby={listId + '-value'}
        aria-controls={open ? listId : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setExpanded(true);
          }
        }}
        className={`${fullWidth ? 'w-full' : ''} max-w-full max-lg:min-h-11 inline-flex items-center justify-between gap-2 text-left leading-none transition-colors disabled:opacity-55 ${triggerClasses}`}
      >
        <span id={listId + '-value'} className="truncate">
          {displayText}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${iconColor} ${open ? 'rotate-180' : ''}`}
          strokeWidth={2}
        />
      </button>

      {open && (
        <div
          id={listId}
          ref={list}
          popover="manual"
          onKeyDown={navigate}
          role="listbox"
          aria-label={ariaLabel}
          className="fixed inset-auto m-0 z-50 overflow-y-auto overscroll-contain rounded-lg bg-white border border-[#C8C5BA] shadow-[0_8px_24px_rgba(19,35,71,0.14)] py-1"
        >
          {options.map((opt, index) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                data-index={index}
                tabIndex={-1}
                aria-selected={isSelected}
                onClick={() => {
                  close();
                  onChange(opt.value);
                }}
                className={`w-full min-h-11 scroll-m-0 px-3 py-2 text-left text-sm flex items-center justify-between gap-2.5 focus-visible:-outline-offset-3 ${
                  isSelected
                    ? 'bg-[#EBF0FA] text-[#1C3D8C] font-semibold'
                    : 'text-[#17191C] hover:bg-[#F6F5F1]'
                }`}
              >
                <span className="leading-snug">{opt.label}</span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-[#1C3D8C]" strokeWidth={2.25} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
