import { useState, useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notesResponseSchema, personalNoteSchema } from '@priotime/shared';
import { socialRead, socialWrite } from './api';
import { SocialError } from './SocialError';
import './teamwork.css';

export function ProjectNote({
  projectId,
  title,
}: {
  projectId: string;
  title: string;
}) {
  const id = useId();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const notes = useQuery({
    queryKey: ['personal-notes'],
    queryFn: ({ signal }) =>
      socialRead('/api/social/notes', notesResponseSchema, signal),
  });
  const mutation = useMutation({
    mutationFn: () =>
      socialWrite(
        `/api/social/notes/${projectId}`,
        { note: personalNoteSchema.parse(draft) },
        'PATCH',
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['personal-notes'] });
      setEditing(false);
    },
  });
  const note =
    notes.data?.data.find((note) => note.projectId === projectId)?.note ?? '';
  const count = Array.from(draft.normalize('NFC')).length;
  return (
    <div className="project-personal-note">
      <span className="field-hint">나만 보는 메모</span>
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            mutation.mutate();
          }}
        >
          <label className="sr-only" htmlFor={id}>
            {title} 개인 메모
          </label>
          <input
            id={id}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            disabled={mutation.isPending}
            aria-describedby={`${id}-count`}
            autoFocus
          />
          <span
            id={`${id}-count`}
            className={count > 20 ? 'field-error' : 'field-hint'}
          >
            {count}/20자 · 한글 한 글자=1자
          </span>
          <div className="row-actions">
            <button
              className="button"
              type="button"
              disabled={mutation.isPending}
              onClick={() => setEditing(false)}
            >
              취소
            </button>
            <button
              className="button"
              disabled={mutation.isPending || count > 20}
            >
              메모 저장
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>{note || '짧은 메모로 프로젝트를 구분하세요.'}</p>
          <button
            className="button"
            disabled={notes.isPending || notes.isError}
            onClick={() => {
              setDraft(note);
              setEditing(true);
              mutation.reset();
            }}
          >
            개인 메모 {note ? '수정' : '추가'}
          </button>
        </>
      )}
      <SocialError error={notes.error} />
      <SocialError error={mutation.error} />
    </div>
  );
}
