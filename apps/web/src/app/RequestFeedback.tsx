import { useEffect, useState, type ReactNode } from 'react';
import { useMutationState } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import './request-feedback.css';

export function PendingLabel({
  pending,
  children,
  pendingText,
}: {
  pending: boolean;
  children: ReactNode;
  pendingText?: string;
}) {
  return (
    <span className="pending-label">
      {pending && (
        <LoaderCircle
          className="request-spinner"
          size={16}
          aria-hidden="true"
        />
      )}
      {pending && pendingText ? pendingText : children}
    </span>
  );
}

export function WaitingPanel({
  title,
  detail = '완료되면 결과를 바로 보여드릴게요.',
  compact = false,
  children,
}: {
  title: string;
  detail?: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      className={`request-waiting ${compact ? 'request-waiting-compact' : ''}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <LoaderCircle
        className="request-spinner"
        size={compact ? 18 : 24}
        aria-hidden="true"
      />
      <div>
        <strong>{title}</strong>
        <p>
          {slow
            ? '조금 더 시간이 걸리고 있어요. 요청을 기다리는 중이니 잠시만 기다려주세요.'
            : detail}
        </p>
      </div>
      <span className="waiting-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {children}
    </div>
  );
}

export function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="page-skeleton">
      <p role="status">
        <PendingLabel pending>{label}</PendingLabel>
      </p>
      <div className="skeleton-grid" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div className="skeleton-card" key={index}>
            <div className="skeleton-line skeleton-short" />
            <div className="skeleton-line" />
            <div className="skeleton-line skeleton-medium" />
            <div className="skeleton-block" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Background polling and automatic read receipts deliberately stay quiet. */
export function RequestFeedback() {
  const pending = useMutationState({
    filters: {
      status: 'pending',
      predicate: (mutation) => mutation.options.meta?.quiet !== true,
    },
    select: (mutation) => ({
      at: mutation.state.submittedAt,
      label:
        typeof mutation.options.meta?.pendingLabel === 'string'
          ? mutation.options.meta.pendingLabel
          : '요청을 처리하고 있어요',
    }),
  });
  const active = pending[0];
  const [now, setNow] = useState(() => Date.now());
  const started = active?.at;
  useEffect(() => {
    if (started === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [started]);
  if (!active) return null;
  const elapsed = Math.max(0, now - active.at);
  return (
    <>
      <div className="request-progress" aria-hidden="true">
        <span />
      </div>
      {elapsed >= 300 && (
        <div
          className="request-feedback"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <LoaderCircle
            className="request-spinner"
            size={18}
            aria-hidden="true"
          />
          <span>
            {active.label}
            {elapsed >= 6000 && (
              <small>
                조금 더 시간이 걸리고 있어요. 처리 결과를 기다리는 중입니다.
              </small>
            )}
          </span>
        </div>
      )}
    </>
  );
}
