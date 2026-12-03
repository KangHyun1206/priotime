import { useNotifications } from './use-notifications';
import { useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Mail,
  MessageSquare,
  CalendarCheck,
  ChevronDown,
} from 'lucide-react';
import { type NotificationItem } from '@priotime/shared';
import { useCurrentUser } from '../auth/use-auth';
import { socialWrite } from './api';
import { SocialError } from './SocialError';
import './workspace.css';

function useRefreshNotificationTarget() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ['projects', 'detail'] });
    void client.invalidateQueries({ queryKey: ['team'] });
    void client.invalidateQueries({ queryKey: ['social'] });
  };
}

function useReadNotifications() {
  const client = useQueryClient();
  return useMutation({
    meta: { pendingLabel: '알림을 정리하고 있어요' },
    mutationFn: (body: object) =>
      socialWrite('/api/social/notifications/read', body),
    onSuccess: () => client.invalidateQueries({ queryKey: ['inbox'] }),
  });
}
export function InvitationBadge() {
  const query = useNotifications();
  const count = query.data?.data.invitationUnread ?? 0;
  return count > 0 ? (
    <span className="notification-count" aria-hidden="true">
      {count > 99 ? '99+' : count}
    </span>
  ) : null;
}
export function NotificationHub() {
  const refreshTarget = useRefreshNotificationTarget();
  const location = useLocation();
  const user = useCurrentUser();
  const query = useNotifications();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const count = query.data?.data.unread ?? 0;
  const review = query.data?.data.items.find(
    (item) =>
      item.href.endsWith('#peer-reviews') &&
      !item.isRead &&
      !dismissed.includes(item.id),
  );
  if (!user.data) return null;
  return (
    <>
      {review && location.hash !== '#peer-reviews' && (
        <aside className="review-notice" role="status">
          <strong>프로젝트가 종료되었습니다</strong>
          <p>{review.detail}</p>
          <Link
            className="button primary"
            to={review.href}
            onClick={() => {
              refreshTarget();
              setDismissed((ids) => [...ids, review.id]);
            }}
          >
            동료 평가하러 가기
          </Link>
          <button
            className="button"
            onClick={() => setDismissed((ids) => [...ids, review.id])}
          >
            나중에
          </button>
        </aside>
      )}
      <button
        className="inbox-trigger icon-button"
        aria-expanded={open}
        aria-controls="notification-panel"
        aria-label={`알림 열기 · 읽지 않은 ${count}개`}
        onClick={() => setOpen((current) => !current)}
      >
        <Bell size={20} />
        {count > 0 && (
          <span className="notification-count" aria-hidden="true">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      {open && <NotificationWindow onClose={() => setOpen(false)} />}
    </>
  );
}
function NotificationWindow({ onClose }: { onClose: () => void }) {
  const query = useNotifications();
  const mark = useReadNotifications();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus();
  }, []);
  const [filter, setFilter] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const data = query.data?.data;
  const items = (data?.items ?? []).filter(
    (item) =>
      (!unreadOnly || !item.isRead) &&
      (filter === 'all' || filter === 'invitations'
        ? filter === 'all' ||
          item.kind === 'invitation' ||
          item.kind === 'colleague'
        : item.kind === filter),
  );
  return (
    <section
      ref={panel}
      id="notification-panel"
      className="notification-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="notification-panel-title"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="notification-panel-title">
        <h2 id="notification-panel-title">알림</h2>
        <button
          className="icon-button"
          aria-label="알림 접기"
          onClick={onClose}
        >
          <ChevronDown size={20} />
        </button>
      </div>
      <div className="inbox-heading">
        <p>읽지 않은 알림 {data?.unread ?? 0}개</p>
        <button
          className="button notification-small-button"
          disabled={mark.isPending || !data?.unread}
          onClick={() =>
            data && mark.mutate({ action: 'all', through: data.asOf })
          }
        >
          모두 읽음
        </button>
        <button
          className="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          새로고침
        </button>
      </div>
      <div className="inbox-filters" role="group" aria-label="알림 분류">
        {[
          ['all', '전체'],
          ['invitations', '초대·동료'],
          ['message', '메시지'],
          ['project', '프로젝트'],
        ].map(([value, label]) => (
          <button
            key={value}
            className="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value!)}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="ai-review-check">
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={(event) => setUnreadOnly(event.target.checked)}
        />
        <span>읽지 않은 알림만</span>
      </label>
      <p className="field-hint">
        최근 30일, 최신 200개를 표시하며 15초마다 확인합니다. 읽음 여부는 계정에
        저장됩니다.
      </p>
      <SocialError error={query.error} />
      <SocialError error={mark.error} />
      {query.isPending && <p role="status">알림을 불러오고 있습니다…</p>}
      {data && (
        <NotificationRows
          items={items}
          busy={mark.isPending}
          onRead={(id) => mark.mutate({ action: 'selected', ids: [id] })}
          onNavigate={onClose}
        />
      )}
    </section>
  );
}
function NotificationRows({
  items,
  busy,
  onRead,
  onNavigate,
}: {
  items: NotificationItem[];
  busy: boolean;
  onRead: (id: string) => void;
  onNavigate?: () => void;
}) {
  const refreshTarget = useRefreshNotificationTarget();
  return (
    <div className="notification-list">
      {!items.length && <p>표시할 알림이 없습니다.</p>}
      {items.map((item) => (
        <article
          className={`notification-row ${item.isRead ? '' : 'notification-unread'}`}
          aria-label={item.isRead ? '읽은 알림' : '읽지 않은 알림'}
          key={item.id}
        >
          {item.kind === 'message' ? (
            <MessageSquare size={20} aria-hidden="true" />
          ) : item.kind === 'project' ? (
            <CalendarCheck size={20} aria-hidden="true" />
          ) : (
            <Mail size={20} aria-hidden="true" />
          )}
          <div>
            <h3>
              {item.title}
              {!item.isRead && (
                <span className="unread-dot" aria-hidden="true" />
              )}
            </h3>
            <p>{item.detail}</p>
            <time dateTime={item.createdAt}>
              {new Date(item.createdAt).toLocaleString('ko-KR')}
            </time>
            <div className="row-actions">
              <Link
                className="text-link"
                to={item.href}
                onClick={() => {
                  refreshTarget();
                  if (!item.isRead) onRead(item.id);
                  onNavigate?.();
                }}
              >
                {item.href.endsWith('#peer-reviews')
                  ? '동료 평가하러 가기'
                  : '내용 확인'}
              </Link>
              {!item.isRead && (
                <button
                  className="button notification-read-button"
                  disabled={busy}
                  onClick={() => onRead(item.id)}
                >
                  읽음 처리
                </button>
              )}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
export function InvitationInbox() {
  const query = useNotifications();
  const mark = useReadNotifications();
  const items = (query.data?.data.items ?? []).filter(
    (item) =>
      !item.isRead && (item.kind === 'invitation' || item.kind === 'colleague'),
  );
  return (
    <section className="social-panel invitation-inbox">
      <h2>초대·동료 알림 {items.length}개</h2>
      <p className="field-hint">
        프로젝트 초대와 동료 요청을 먼저 확인하세요. 전체 알림은 우측 하단 종
        버튼에서 볼 수 있습니다.
      </p>
      <SocialError error={query.error} />
      <SocialError error={mark.error} />
      <NotificationRows
        items={items.slice(0, 5)}
        busy={mark.isPending}
        onRead={(id) => mark.mutate({ action: 'selected', ids: [id] })}
      />
      {items.length > 5 && (
        <p>외 {items.length - 5}개 · 전체 알림창에서 확인하세요.</p>
      )}
    </section>
  );
}
