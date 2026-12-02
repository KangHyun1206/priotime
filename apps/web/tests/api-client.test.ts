import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest, clearCsrfToken, login } from '../src/lib/api-client.js';
const token = 'a'.repeat(64);
const rotated = 'b'.repeat(64);
const csrf = (value = token) => Response.json({ data: { csrfToken: value } });
afterEach(() => {
  clearCsrfToken();
  vi.unstubAllGlobals();
});
it('동시 변경 요청과 후속 요청은 CSRF 조회 하나를 공유한다', async () => {
  const fetch = vi.fn(async (path: string) =>
    path === '/api/auth/csrf' ? csrf() : Response.json({ data: { ok: true } }),
  );
  vi.stubGlobal('fetch', fetch);
  await Promise.all([
    apiRequest('/api/a', { method: 'POST', body: {} }),
    apiRequest('/api/b', { method: 'POST', body: {} }),
  ]);
  await apiRequest('/api/c', { method: 'POST', body: {} });
  expect(
    fetch.mock.calls.filter(([path]) => path === '/api/auth/csrf'),
  ).toHaveLength(1);
});
it('만료 CSRF 거부만 새 토큰으로 한 번 재시도한다', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(csrf())
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 'INVALID_CSRF', message: '만료' } },
        { status: 403 },
      ),
    )
    .mockResolvedValueOnce(csrf(rotated))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  vi.stubGlobal('fetch', fetch);
  await apiRequest('/api/a', { method: 'POST', body: {} });
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch.mock.calls[3]![1].headers['X-CSRF-Token']).toBe(rotated);
});
it('로그인으로 세션이 바뀌면 다음 변경은 회전된 CSRF를 조회한다', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(csrf())
    .mockResolvedValueOnce(
      Response.json({
        data: {
          id: '0123456789abcdef01234567',
          displayName: '이름',
          email: 'a@example.com',
        },
      }),
    )
    .mockResolvedValueOnce(csrf(rotated))
    .mockResolvedValueOnce(Response.json({ data: { ok: true } }));
  vi.stubGlobal('fetch', fetch);
  await login({ email: 'a@example.com', password: 'password1234' });
  await apiRequest('/api/a', { method: 'POST', body: {} });
  expect(fetch.mock.calls[3]![1].headers['X-CSRF-Token']).toBe(rotated);
});
it('통신 오류로 실패한 변경은 중복 실행하지 않는다', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(csrf())
    .mockRejectedValueOnce(new TypeError('network'));
  vi.stubGlobal('fetch', fetch);
  await expect(
    apiRequest('/api/a', { method: 'POST', body: {} }),
  ).rejects.toThrow('network');
  expect(fetch).toHaveBeenCalledTimes(2);
});
