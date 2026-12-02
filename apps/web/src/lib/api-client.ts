import {
  healthResponseSchema,
  readinessResponseSchema,
  apiErrorSchema,
  csrfResponseSchema,
  userResponseSchema,
  type LoginInput,
  type RegisterInput,
} from '@priotime/shared';

export class ApiClientError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
let csrfToken: string | undefined;
let csrfPending: Promise<string> | undefined;
let csrfGeneration = 0;
export function clearCsrfToken() {
  csrfGeneration++;
  csrfToken = undefined;
  csrfPending = undefined;
}
async function currentCsrfToken() {
  if (csrfToken) return csrfToken;
  if (!csrfPending) {
    const generation = csrfGeneration;
    const pending = (async () => {
      const response = await checkedResponse(
        await fetch('/api/auth/csrf', {
          credentials: 'same-origin',
          cache: 'no-store',
        }),
      );
      const token = csrfResponseSchema.parse(await response.json()).data
        .csrfToken;
      if (csrfGeneration === generation) csrfToken = token;
      return token;
    })();
    csrfPending = pending;
    void pending
      .finally(() => {
        if (csrfPending === pending) csrfPending = undefined;
      })
      .catch(() => {});
  }
  return csrfPending;
}
async function checkedResponse(response: Response) {
  if (response.ok) return response;
  const result = apiErrorSchema.safeParse(
    await response.json().catch(() => null),
  );
  throw new ApiClientError(
    response.status,
    result.success ? result.data.error.code : 'REQUEST_FAILED',
    result.success
      ? result.data.error.message
      : '요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.',
  );
}
export async function getCurrentUser(signal?: AbortSignal) {
  const response = await fetch('/api/auth/me', {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (response.status === 401) {
    clearCsrfToken();
    return null;
  }
  await checkedResponse(response);
  return userResponseSchema.parse(await response.json()).data;
}
export async function apiRequest(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: object;
    signal?: AbortSignal;
  } = {},
) {
  const method = options.method ?? 'GET';
  if (method === 'GET')
    return checkedResponse(
      await fetch(path, {
        signal: options.signal,
        credentials: 'same-origin',
        cache: 'no-store',
      }),
    );
  const write = async () => {
    const token = await currentCsrfToken();
    return checkedResponse(
      await fetch(path, {
        method,
        signal: options.signal,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
        body: JSON.stringify(options.body),
      }),
    );
  };
  try {
    return await write();
  } catch (error) {
    // Only retry a rejected CSRF check: the server has not executed the action.
    if (!(error instanceof ApiClientError && error.code === 'INVALID_CSRF'))
      throw error;
    clearCsrfToken();
    return write();
  }
}
async function authMutation(path: string, body: object) {
  return apiRequest(`/api/auth/${path}`, { method: 'POST', body });
}
export async function login(input: LoginInput) {
  const user = userResponseSchema.parse(
    await (await authMutation('login', input)).json(),
  ).data;
  clearCsrfToken();
  return user;
}
export async function registerUser(input: RegisterInput) {
  return userResponseSchema.parse(
    await (await authMutation('register', input)).json(),
  ).data;
}
export async function logout() {
  try {
    await authMutation('logout', {});
  } catch (error) {
    if (!(error instanceof ApiClientError && error.status === 401)) throw error;
  } finally {
    clearCsrfToken();
  }
}

export async function getSystemStatus(signal?: AbortSignal) {
  const [health, ready] = await Promise.all([
    fetch('/api/health', { signal, credentials: 'same-origin' }),
    fetch('/api/ready', { signal, credentials: 'same-origin' }),
  ]);
  if (!health.ok || (!ready.ok && ready.status !== 503))
    throw new Error(
      '서버에 연결할 수 없습니다. API 실행 상태를 확인하고 다시 시도하세요.',
    );
  const healthResult = healthResponseSchema.parse(await health.json());
  const readiness = readinessResponseSchema.parse(await ready.json());
  return { api: healthResult.data.ok, ...readiness.data };
}
