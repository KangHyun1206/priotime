import { MyBattery } from '../social/MyBattery';
import { type ReactNode } from 'react';
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { loginSchema, registerSchema, type LoginInput } from '@priotime/shared';
import { Leaf, LockKeyhole, LogOut, UserRound } from 'lucide-react';
import {
  ApiClientError,
  login,
  logout,
  registerUser,
} from '../../lib/api-client';
import { useCurrentUser } from './use-auth';
import { safeReturnPath } from './return-path';
import { PendingLabel } from '../../app/RequestFeedback';
import { syncSession } from './sync-session';
import { HandleSettings } from '../social/HandleSettings';

function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="auth-layout">
      <div className="auth-story">
        <span className="eyebrow">A SPACE FOR YOUR NEXT STEP</span>
        <h1>
          나의 속도로,
          <br />
          <span>끝까지.</span>
        </h1>
        <p>
          시작은 가볍게.
          <br />
          당신의 다음 한 걸음을 응원합니다.
        </p>
        <Leaf size={48} strokeWidth={1} />
      </div>
      <div className="auth-card">
        <span className="auth-icon">
          <LockKeyhole size={23} />
        </span>
        <h2>{title}</h2>
        <p className="auth-description">{description}</p>
        {children}
      </div>
    </section>
  );
}

function ErrorMessage({ error }: { error: Error | null }) {
  return error ? (
    <div className="form-alert" role="alert">
      {error instanceof ApiClientError
        ? error.message
        : '서버에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.'}
    </div>
  ) : null;
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const state = z
    .object({
      from: z.string().optional(),
      registered: z.boolean().optional(),
      email: z.string().optional(),
    })
    .safeParse(location.state);
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: state.success ? (state.data.email ?? '') : '',
      password: '',
    },
  });
  const mutation = useMutation({
    mutationFn: login,
    onSuccess: async (user) => {
      await syncSession(client, user);
      navigate(safeReturnPath(state.success ? state.data.from : undefined), {
        replace: true,
      });
    },
  });
  return (
    <AuthLayout
      title="다시 만나 반가워요"
      description="로그인하고 나만의 공간으로 돌아오세요."
    >
      {state.success && state.data.registered && (
        <p className="form-success" role="status">
          가입이 완료되었습니다. 로그인해주세요.
        </p>
      )}
      <form
        onSubmit={form.handleSubmit((input) => mutation.mutate(input))}
        noValidate
      >
        <ErrorMessage error={mutation.error} />
        <fieldset disabled={mutation.isPending}>
          <label htmlFor="login-email">이메일</label>
          <input
            id="login-email"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            aria-invalid={Boolean(form.formState.errors.email)}
            aria-describedby="login-email-error"
            {...form.register('email')}
          />
          <span className="field-error" id="login-email-error">
            {form.formState.errors.email?.message}
          </span>
          <label htmlFor="login-password">비밀번호</label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            aria-invalid={Boolean(form.formState.errors.password)}
            aria-describedby="login-password-error"
            {...form.register('password')}
          />
          <span className="field-error" id="login-password-error">
            {form.formState.errors.password?.message}
          </span>
          <button className="button auth-submit" type="submit">
            <PendingLabel
              pending={mutation.isPending}
              pendingText="로그인하고 있습니다…"
            >
              로그인
            </PendingLabel>
          </button>
        </fieldset>
      </form>
      <p className="auth-switch">
        아직 계정이 없나요?{' '}
        <Link
          to="/register"
          state={state.success ? { from: state.data.from } : undefined}
        >
          회원가입
        </Link>
      </p>
    </AuthLayout>
  );
}

const signupSchema = registerSchema
  .extend({ confirmPassword: z.string() })
  .refine((input) => input.password === input.confirmPassword, {
    path: ['confirmPassword'],
    message: '비밀번호가 일치하지 않습니다.',
  });
type SignupInput = z.infer<typeof signupSchema>;
export function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = z
    .object({ from: z.string().optional() })
    .safeParse(location.state);
  const form = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      displayName: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  });
  const mutation = useMutation({
    mutationFn: registerUser,
    onSuccess: (user) => {
      navigate('/login', {
        replace: true,
        state: {
          registered: true,
          email: user.email,
          from: state.success ? state.data.from : undefined,
        },
      });
    },
  });
  return (
    <AuthLayout
      title="작은 시작을 함께해요"
      description="나만의 프로젝트 공간을 위한 계정을 만드세요."
    >
      <form
        noValidate
        onSubmit={form.handleSubmit(
          ({ email, password, displayName, handle }) =>
            mutation.mutate({ email, password, displayName, handle }),
        )}
      >
        <ErrorMessage error={mutation.error} />
        <fieldset disabled={mutation.isPending}>
          <label htmlFor="signup-name">이름</label>
          <input
            id="signup-name"
            autoComplete="name"
            maxLength={40}
            placeholder="어떻게 불러드릴까요?"
            aria-invalid={Boolean(form.formState.errors.displayName)}
            aria-describedby="signup-name-error"
            {...form.register('displayName')}
          />
          <span id="signup-name-error" className="field-error">
            {form.formState.errors.displayName?.message}
          </span>
          <label htmlFor="signup-handle">아이디 (선택)</label>
          <input
            id="signup-handle"
            maxLength={32}
            autoCapitalize="none"
            autoComplete="off"
            placeholder="비워두면 자동 발급 · 내 계정에서 변경 가능"
            aria-invalid={Boolean(form.formState.errors.handle)}
            aria-describedby="signup-handle-error"
            {...form.register('handle', {
              setValueAs: (value: string) =>
                value?.trim() ? value : undefined,
            })}
          />
          <span id="signup-handle-error" className="field-error">
            {form.formState.errors.handle?.message}
          </span>
          <label htmlFor="signup-email">이메일</label>
          <input
            id="signup-email"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            aria-invalid={Boolean(form.formState.errors.email)}
            aria-describedby="signup-email-error"
            {...form.register('email')}
          />
          <span id="signup-email-error" className="field-error">
            {form.formState.errors.email?.message}
          </span>
          <label htmlFor="signup-password">비밀번호</label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(form.formState.errors.password)}
            aria-describedby="signup-password-hint signup-password-error"
            {...form.register('password')}
          />
          <span id="signup-password-hint" className="field-hint">
            10~128자로 입력해주세요.
          </span>
          <span id="signup-password-error" className="field-error">
            {form.formState.errors.password?.message}
          </span>
          <label htmlFor="signup-confirm">비밀번호 확인</label>
          <input
            id="signup-confirm"
            type="password"
            autoComplete="new-password"
            aria-invalid={Boolean(form.formState.errors.confirmPassword)}
            aria-describedby="signup-confirm-error"
            {...form.register('confirmPassword')}
          />
          <span id="signup-confirm-error" className="field-error">
            {form.formState.errors.confirmPassword?.message}
          </span>
          <button className="button auth-submit" type="submit">
            <PendingLabel
              pending={mutation.isPending}
              pendingText="계정을 만들고 있습니다…"
            >
              회원가입
            </PendingLabel>
          </button>
        </fieldset>
      </form>
      <p className="auth-switch">
        이미 계정이 있나요?{' '}
        <Link
          to="/login"
          state={state.success ? { from: state.data.from } : undefined}
        >
          로그인
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ProtectedRoute() {
  const user = useCurrentUser();
  const location = useLocation();
  if (user.isPending)
    return (
      <p className="status-message" role="status">
        로그인 상태를 확인하고 있습니다…
      </p>
    );
  if (user.isError && !user.data)
    return (
      <section className="setup-panel">
        <h2>계정 정보를 불러오지 못했습니다.</h2>
        <ErrorMessage error={user.error} />
        <button
          className="button"
          onClick={() => {
            void user.refetch();
          }}
        >
          다시 확인
        </button>
        <Link className="button" to="/login">
          로그인 페이지
        </Link>
      </section>
    );
  if (!user.data)
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  return (
    <>
      {user.isError && (
        <div className="form-alert" role="alert">
          계정 정보를 다시 확인하지 못했습니다. 작성 중인 내용은 유지됩니다.{' '}
          <button
            className="button"
            disabled={user.isFetching}
            onClick={() => {
              void user.refetch();
            }}
          >
            다시 확인
          </button>
        </div>
      )}
      <Outlet />
    </>
  );
}

export function AccountPage() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      await syncSession(client, null);
      navigate('/login', { replace: true });
    },
  });
  return (
    <>
      <div className="eyebrow">MY ACCOUNT</div>
      <section className="system-intro">
        <h1>
          나의 공간,
          <br />
          <span>나의 계정.</span>
        </h1>
      </section>
      <HandleSettings />
      <MyBattery />
      <section className="status-panel">
        <div className="status-row">
          <strong>이름</strong>
          <span>{user.data?.displayName}</span>
        </div>
        <div className="status-row">
          <strong>이메일</strong>
          <span className="account-email">{user.data?.email}</span>
        </div>
        <ErrorMessage error={mutation.error} />
        <button
          className="button"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          <LogOut size={16} />
          <PendingLabel pending={mutation.isPending} pendingText="로그아웃 중…">
            로그아웃
          </PendingLabel>
        </button>
      </section>
    </>
  );
}
export function AccountLink() {
  const user = useCurrentUser();
  return (
    <Link className="account-nav" to={user.data ? '/app/settings' : '/login'}>
      <UserRound size={17} />
      {user.data ? '내 계정' : '로그인'}
    </Link>
  );
}
