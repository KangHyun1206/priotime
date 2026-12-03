import { useState, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { messagesResponseSchema, type Person } from '@priotime/shared';
import { Modal } from '../projects/forms';
import { useCurrentUser } from '../auth/use-auth';
import { socialRead, socialWrite } from './api';
import { SocialError } from './SocialError';
import './teamwork.css';
import { PendingLabel } from '../../app/RequestFeedback';

type Message = (typeof messagesResponseSchema)['_output']['data'][number];
export function Messenger({
  colleague,
  onClose,
}: {
  colleague: Person;
  onClose: () => void;
}) {
  const user = useCurrentUser();
  const location = useLocation();
  const targetId = /^#message-[a-f0-9]{24}$/i.test(location.hash)
    ? location.hash.slice(9)
    : null;
  const client = useQueryClient();
  const lastRead = useRef('');
  const [text, setText] = useState('');
  const [older, setOlder] = useState<Message[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const path = `/api/social/messages/${colleague.id}`;
  const query = useQuery({
    queryKey: ['messages', colleague.id],
    queryFn: ({ signal }) => socialRead(path, messagesResponseSchema, signal),
    refetchInterval: 10000,
    retry: false,
  });
  const visibleIncoming = [
    ...new Set(
      [...older, ...(query.data?.data ?? [])]
        .filter((message) => message.senderId === colleague.id)
        .map((message) => message.id),
    ),
  ]
    .slice(-100)
    .join(',');
  const { mutate: markRead } = useMutation({
    meta: { quiet: true },
    mutationFn: (ids: string[]) => socialWrite(`${path}/read`, { ids }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['inbox'] }),
    onError: () => {
      lastRead.current = '';
    },
  });
  useEffect(() => {
    if (visibleIncoming && visibleIncoming !== lastRead.current) {
      lastRead.current = visibleIncoming;
      markRead(visibleIncoming.split(','));
    }
  }, [visibleIncoming, markRead, query.dataUpdatedAt]);
  const messages = [...older, ...(query.data?.data ?? [])]
    .filter(
      (message, index, all) =>
        all.findIndex((item) => item.id === message.id) === index,
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  const send = useMutation({
    meta: { pendingLabel: '메시지를 보내고 있어요' },
    mutationFn: () => socialWrite(path, { text }),
    onSuccess: async () => {
      setText('');
      await query.refetch();
    },
  });
  const history = useMutation({
    meta: { quiet: true },
    mutationFn: () =>
      socialRead(`${path}?before=${messages[0]!.id}`, messagesResponseSchema),
    onSuccess: (result) => {
      setOlder((current) => [...result.data, ...current]);
      setExhausted(result.data.length < 50);
    },
  });
  const {
    mutate: loadHistory,
    isPending: loadingHistory,
    isError: historyFailed,
  } = history;
  const oldestId = messages[0]?.id;
  const targetFound = messages.some((message) => message.id === targetId);
  useEffect(() => {
    if (
      targetId &&
      !targetFound &&
      oldestId &&
      query.isSuccess &&
      messages.length >= 50 &&
      !exhausted &&
      !loadingHistory &&
      !historyFailed
    )
      loadHistory();
  }, [
    targetId,
    targetFound,
    oldestId,
    query.isSuccess,
    messages.length,
    exhausted,
    loadingHistory,
    historyFailed,
    loadHistory,
  ]);
  return (
    <Modal
      title={`동료 메시지 · ${colleague.displayName}`}
      busy={send.isPending}
      onClose={onClose}
    >
      <p className="field-hint">
        수락한 동료와의 개인 대화입니다. 10초마다 새 메시지를 확인합니다. 한
        번에 최근 50개를 표시합니다.
      </p>
      <SocialError error={query.error} />
      {!exhausted && messages.length >= 50 && (
        <button
          className="button"
          disabled={history.isPending}
          onClick={() => history.mutate()}
        >
          <PendingLabel
            pending={history.isPending}
            pendingText="이전 메시지를 불러오는 중…"
          >
            이전 메시지 불러오기
          </PendingLabel>
        </button>
      )}
      <SocialError error={history.error} />
      <div
        className="message-list"
        role="log"
        aria-label={`${colleague.displayName}님과의 대화`}
        aria-live="polite"
      >
        {!query.isPending && !messages.length && <p>아직 메시지가 없습니다.</p>}
        {messages.map((message) => (
          <div
            id={`message-${message.id}`}
            key={message.id}
            className={`message-bubble ${message.senderId === user.data?.id ? 'message-mine' : ''}`}
          >
            <strong>
              {message.senderId === user.data?.id
                ? '나'
                : colleague.displayName}
            </strong>
            <p>{message.text}</p>
            <small>{new Date(message.createdAt).toLocaleString('ko-KR')}</small>
          </div>
        ))}
        {send.isPending && (
          <div
            className="message-bubble message-mine message-sending"
            role="status"
          >
            <PendingLabel pending>전송 중…</PendingLabel>
          </div>
        )}
      </div>
      <form
        className="message-form"
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <label htmlFor="colleague-message">메시지</label>
        <textarea
          id="colleague-message"
          rows={3}
          maxLength={1000}
          value={text}
          disabled={send.isPending}
          onChange={(event) => setText(event.target.value)}
          required
        />
        <button
          className="button primary"
          disabled={!text.trim() || send.isPending || query.isError}
        >
          <PendingLabel
            pending={send.isPending}
            pendingText="메시지 보내는 중…"
          >
            메시지 보내기
          </PendingLabel>
        </button>
      </form>
      <SocialError error={send.error} />
    </Modal>
  );
}
