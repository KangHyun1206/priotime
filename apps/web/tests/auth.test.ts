import { describe, expect, it } from 'vitest';
import { safeReturnPath } from '../src/features/auth/return-path.js';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { syncSession } from '../src/features/auth/sync-session.js';
import { currentUserKey } from '../src/features/auth/use-auth.js';

it('로그인·로그아웃 시 기존 인증 구독자를 갱신하고 이전 계정 데이터는 제거한다', async () => {
  const client = new QueryClient();
  client.setQueryData(currentUserKey, null);
  client.setQueryData(['projects'], [{ title: '이전 계정의 데이터' }]);
  const observer = new QueryObserver(client, {
    queryKey: currentUserKey,
    enabled: false,
  });
  const unsubscribe = observer.subscribe(() => {});
  const user = {
    id: '0123456789abcdef01234567',
    email: 'qa@example.com',
    displayName: '테스트',
  };
  await syncSession(client, user);
  expect(observer.getCurrentResult().data).toEqual(user);
  expect(client.getQueryData(['projects'])).toBeUndefined();
  await syncSession(client, null);
  expect(observer.getCurrentResult().data).toBeNull();
  unsubscribe();
  client.clear();
});

describe('로그인 후 복귀 경로', () => {
  it('알려진 내부 경로를 유지한다', () => {
    expect(safeReturnPath('/app/settings')).toBe('/app/settings');
    expect(safeReturnPath('/app/projects/new?mode=ai')).toBe(
      '/app/projects/new?mode=ai',
    );
    const path = '/app/projects/0123456789abcdef01234567';
    expect(safeReturnPath(path)).toBe(path);
  });
  it.each([
    'https://evil.example',
    '//evil.example',
    '/app/projects/../../evil',
    '/app/projects/\\evil',
    '/login',
    undefined,
    { from: '/app/settings' },
  ])('신뢰할 수 없는 경로 %s를 거부한다', (value) => {
    expect(safeReturnPath(value)).toBe('/app/projects');
  });
});
