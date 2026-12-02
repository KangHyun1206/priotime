import { useEffect, useId, useState, type ReactNode } from 'react';
import { CircleHelp } from 'lucide-react';

export function HelpTip({
  label,
  children,
  icon,
}: {
  label: string;
  children: string;
  icon?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  return (
    <span
      className="help-tip"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="help-trigger"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
      >
        {icon ?? <CircleHelp size={16} />}
      </button>
      {open && (
        <span id={id} className="help-content" role="tooltip">
          {children}
        </span>
      )}
    </span>
  );
}
