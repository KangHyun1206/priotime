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
    const closeOther = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== id) setOpen(false);
    };
    document.addEventListener('priotime:help-open', closeOther);
    return () => {
      document.removeEventListener('keydown', close);
      document.removeEventListener('priotime:help-open', closeOther);
    };
  }, [open, id]);
  const show = () => {
    document.dispatchEvent(
      new CustomEvent('priotime:help-open', { detail: id }),
    );
    setOpen(true);
  };
  return (
    <span
      className="help-tip"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') show();
      }}
      onPointerLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="help-trigger"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={show}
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
