import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { handleSchema } from '@priotime/shared';
import { useCurrentUser, currentUserKey } from '../auth/use-auth';
import { updateHandle } from './api';
import { SocialError } from './SocialError';
import { HelpTip } from '../../app/HelpTip';

export function HandleSettings() {
  const user = useCurrentUser();
  const client = useQueryClient();
  const [handle, setHandle] = useState('');
  const mutation = useMutation({
    mutationFn: updateHandle,
    onSuccess: async (next) => {
      await client.cancelQueries({ queryKey: currentUserKey });
      client.setQueryData(currentUserKey, next);
      await client.invalidateQueries({ queryKey: ['social'] });
      setHandle('');
    },
  });
  return (
    <section className="social-panel">
      <h2>
        내 아이디{' '}
        <HelpTip label="아이디 안내">
          동료와 프로젝트 초대에 사용하는 공개 아이디입니다. 이메일은 검색
          결과에 공개되지 않습니다. 변경 후에는 새 아이디를 알려주세요.
        </HelpTip>
      </h2>
      <p className="public-handle">
        @{user.data?.handle ?? (user.data ? `u_${user.data.id}` : '')}
      </p>
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = handleSchema.safeParse(handle);
          if (parsed.success) mutation.mutate(parsed.data);
        }}
      >
        <label htmlFor="new-handle">새 아이디</label>
        <input
          id="new-handle"
          value={handle}
          onChange={(event) => setHandle(event.target.value)}
          maxLength={32}
          placeholder="예: blue_student"
          autoCapitalize="none"
          autoComplete="off"
          aria-describedby="handle-hint"
          required
          pattern="[A-Za-z][A-Za-z0-9_]{2,31}"
        />
        <button className="button" disabled={mutation.isPending} type="submit">
          아이디 저장
        </button>
      </form>
      <p id="handle-hint" className="field-hint">
        영문으로 시작하는 3~32자, 영문·숫자·밑줄. 소문자로 저장합니다.
      </p>
      <SocialError error={mutation.error} />
      {mutation.isSuccess && <p role="status">아이디를 저장했습니다.</p>}
    </section>
  );
}
