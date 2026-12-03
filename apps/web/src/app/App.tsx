import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Check,
  CheckCheck,
  Circle,
  Command,
  Layers2,
  LayoutDashboard,
  Leaf,
  Menu,
  PanelLeftClose,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Waypoints,
  UsersRound,
  X,
} from 'lucide-react';
import { getSystemStatus } from '../lib/api-client';
import { AppUpdateNotice } from './AppUpdateNotice';
import { RequestFeedback } from './RequestFeedback';
import { ScrollToTarget } from './ScrollToTarget';
import {
  NotificationHub,
  InvitationBadge,
} from '../features/social/Notifications';
import { ThemeToggle } from './ThemeToggle';
import {
  AccountLink,
  AccountPage,
  LoginPage,
  ProtectedRoute,
  RegisterPage,
} from '../features/auth/AuthPages';
import {
  ProjectsPage,
  NewProjectPage,
  ProjectDetailPage,
} from '../features/projects/ProjectPages';

const DashboardPage = lazy(() =>
  import('../features/projects/DashboardPage').then((module) => ({
    default: module.DashboardPage,
  })),
);
const PeoplePage = lazy(() =>
  import('../features/social/SocialPages').then((module) => ({
    default: module.PeoplePage,
  })),
);

function Welcome() {
  return (
    <>
      <div className="eyebrow">
        <span className="small-line" /> A LITTLE CLARITY, EVERY DAY
      </div>
      <section className="intro">
        <div>
          <h1>
            큰 목표도,
            <br />
            <span>작은 시작에서.</span>
          </h1>
          <p>
            막막했던 프로젝트를 명확한 다음 할 일로.
            <br />
            나의 속도로 끝까지 나아가는 공간, PrioTime.
          </p>
        </div>
        <div className="intro-note">
          <Leaf size={22} strokeWidth={1.5} />
          <span>
            서두르지 않아도 괜찮아요.
            <br />
            <strong>방향이 분명하면 되니까요.</strong>
          </span>
        </div>
      </section>
      <section className="feature-panel" aria-labelledby="workspace-title">
        <div className="feature-copy">
          <span className="pill">
            <Sparkles size={14} /> YOUR PERSONAL WORKSPACE
          </span>
          <h2 id="workspace-title">
            생각을 정리하고,
            <br />
            실행에 집중하세요.
          </h2>
          <p>
            목표를 나누고, 우선순위를 정하고,
            <br />
            완료의 순간을 차곡차곡 쌓아가세요.
          </p>
          <Link className="button light" to="/app/projects">
            내 공간 시작하기 <Leaf size={16} />
          </Link>
          <small>계정에 로그인하고 나만의 공간을 확인하세요.</small>
        </div>
        <div
          className="illustration"
          role="img"
          aria-label="목표를 작은 작업으로 정리하는 모습을 표현한 일러스트. 실제 프로젝트 데이터가 아닙니다."
        >
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="illustration-card">
            <div className="card-top">
              <span className="mini-icon">
                <Layers2 size={17} />
              </span>
              <span>조금씩, 확실하게</span>
              <span className="three-dots">···</span>
            </div>
            <div className="sketch-line long" />
            <div className="sketch-line medium" />
            <div className="sketch-task">
              <span className="sketch-check checked">
                <Check size={12} />
              </span>
              <div className="sketch-line" />
            </div>
            <div className="sketch-task">
              <span className="sketch-check checked">
                <Check size={12} />
              </span>
              <div className="sketch-line" />
            </div>
            <div className="sketch-task">
              <span className="sketch-check" />
              <div className="sketch-line" />
            </div>
            <div className="sketch-bottom">
              <span>ONE STEP AT A TIME</span>
              <span>✦</span>
            </div>
          </div>
          <span className="floating-check">
            <CheckCheck size={24} />
          </span>
          <span className="floating-star">✳</span>
          <span className="visual-caption">작은 실행이 만드는 큰 변화</span>
        </div>
      </section>
      <section className="principles" aria-labelledby="principles-title">
        <div className="section-heading">
          <h2 id="principles-title">더 가볍게 시작하는 방법</h2>
          <span>PrioTime이 지키는 세 가지</span>
        </div>
        <div className="principle-grid">
          <article>
            <span className="principle-icon">
              <Waypoints size={21} />
            </span>
            <h3>복잡한 목표를 간단하게</h3>
            <p>
              메인과 서브, 두 단계의 작업 구조로
              <br />
              다음에 해야 할 일이 분명해집니다.
            </p>
          </article>
          <article>
            <span className="principle-icon">
              <Sparkles size={21} />
            </span>
            <h3>AI는 조력자, 결정은 나답게</h3>
            <p>
              AI의 제안은 언제나 초안.
              <br />
              직접 검토하고 내 방식으로 완성합니다.
            </p>
          </article>
          <article>
            <span className="principle-icon">
              <ShieldCheck size={21} />
            </span>
            <h3>꾸준함이 보이는 진행률</h3>
            <p>
              작업의 난이도를 반영한 진행률로
              <br />
              실제로 얼마나 나아갔는지 확인합니다.
            </p>
          </article>
        </div>
      </section>
      <div className="development-note">
        <span className="note-icon">
          <Command size={16} />
        </span>
        <p>
          <strong>지금 할 수 있는 일부터 시작하세요.</strong> 직접 프로젝트와
          작업을 관리할 수 있습니다. AI가 만든 초안은 직접 검토하고 확정하세요.
        </p>
        <Link to="/system">구현 상태 보기</Link>
      </div>
    </>
  );
}

function SystemPage() {
  const query = useQuery({
    queryKey: ['system-status'],
    queryFn: ({ signal }) => getSystemStatus(signal),
    refetchInterval: 30000,
  });
  return (
    <>
      <div className="eyebrow">
        <span className="small-line" /> DEVELOPMENT ENVIRONMENT
      </div>
      <section className="system-intro">
        <h1>
          연결 상태를
          <br />
          <span>분명하게.</span>
        </h1>
        <p>실제 API 응답으로 확인하는 개발 환경입니다.</p>
      </section>
      <section className="status-panel" aria-labelledby="status-title">
        <div className="section-heading">
          <h2 id="status-title">시스템 상태</h2>
          <button
            className="button"
            onClick={() => {
              void query.refetch();
            }}
            disabled={query.isFetching}
          >
            <RefreshCw size={16} className={query.isFetching ? 'spin' : ''} />{' '}
            다시 확인
          </button>
        </div>
        <div role="status" aria-live="polite">
          {query.isPending ? (
            <p className="status-message">
              서버 연결 상태를 확인하고 있습니다…
            </p>
          ) : query.isError ? (
            <div className="error-message">
              <strong>API에 연결하지 못했습니다.</strong>
              <p>루트 폴더에서 npm run dev가 실행 중인지 확인하세요.</p>
              <p>{query.error.message}</p>
            </div>
          ) : (
            <>
              <div className="status-row">
                <div>
                  <strong>Express API</strong>
                  <p>/api/health</p>
                </div>
                <span className="badge success">
                  <Check size={14} /> 연결됨
                </span>
              </div>
              <div className="status-row">
                <div>
                  <strong>MongoDB</strong>
                  <p>{query.data.message}</p>
                </div>
                <span
                  className={`badge ${query.data.ready ? 'success' : 'pending'}`}
                >
                  {query.data.ready
                    ? '연결됨'
                    : query.data.database === 'unconfigured'
                      ? '설정 필요'
                      : query.data.database === 'connecting'
                        ? '연결 중'
                        : '연결 안 됨'}
                </span>
              </div>
              <div className="status-row">
                <div>
                  <strong>AI 설계</strong>
                  <p>
                    서버에 Gemini 키와 모델을 설정하면 추가 질문·초안
                    검토·승인을 사용할 수 있습니다.
                  </p>
                </div>
                <span className="badge neutral">서버 설정형 기능</span>
              </div>
              <p className="checked-time">
                마지막 확인{' '}
                {new Date(query.dataUpdatedAt).toLocaleTimeString('ko-KR', {
                  timeZone: 'Asia/Seoul',
                })}{' '}
                · 30초마다 자동 확인
              </p>
            </>
          )}
        </div>
      </section>
      <section className="setup-panel">
        <h2>로컬에서 시작하기</h2>
        <p>MongoDB가 필요하면 Docker Desktop 실행 후 아래 명령을 사용하세요.</p>
        <code>docker compose up -d</code>
        <p>
          루트 .env.example을 .env로 복사하고 MONGODB_URI에 다음 주소를 설정한
          뒤 API를 다시 시작하세요.
        </p>
        <code>mongodb://127.0.0.1:27017/priotime</code>
        <p className="muted">
          AI 키 없이도 기본 실행 환경을 확인할 수 있습니다. 실제 비밀값은 Git에
          포함하지 마세요.
        </p>
      </section>
    </>
  );
}

function NotFound() {
  return (
    <div className="not-found">
      <span className="eyebrow">404 · PAGE NOT FOUND</span>
      <h1>
        잠시, 다른 길로
        <br />
        들어왔네요.
      </h1>
      <p>이 페이지는 아직 존재하지 않습니다.</p>
      <Link className="button" to="/">
        시작 페이지로 돌아가기
      </Link>
    </div>
  );
}

export function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const sidebar = sidebarRef.current;
    const trigger = menuRef.current;
    sidebar?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        event.preventDefault();
      }
      if (event.key !== 'Tab') return;
      const controls = sidebar?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled])',
      );
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        last?.focus();
        event.preventDefault();
      } else if (!event.shiftKey && document.activeElement === last) {
        first?.focus();
        event.preventDefault();
      }
    };
    const wide = window.matchMedia('(min-width: 761px)');
    const closeOnWide = () => {
      if (wide.matches) setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    wide.addEventListener('change', closeOnWide);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      wide.removeEventListener('change', closeOnWide);
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [menuOpen]);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        본문으로 이동
      </a>
      {menuOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="메뉴 닫기"
          onClick={() => setMenuOpen(false)}
        />
      )}
      <aside
        ref={sidebarRef}
        id="workspace-menu"
        className={`sidebar ${menuOpen ? 'open' : ''}`}
        role={menuOpen ? 'dialog' : undefined}
        aria-modal={menuOpen || undefined}
        aria-label="작업 공간 메뉴"
      >
        <div className="brand-row">
          <Link className="brand" to="/" aria-label="PrioTime 홈">
            <span className="brand-symbol">
              p<span>·</span>
            </span>
            PrioTime<span className="brand-dot">.</span>
          </Link>
          <button
            className="mobile-close icon-button"
            aria-label="메뉴 닫기"
            onClick={() => setMenuOpen(false)}
          >
            <X size={20} />
          </button>
        </div>
        <div className="workspace-label">
          <span className="workspace-avatar">P</span>
          <div>
            Personal workspace<small>나에게 집중하는 공간</small>
          </div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="주 메뉴" onClick={() => setMenuOpen(false)}>
          <NavLink to="/" end>
            <Layers2 size={18} /> 시작하기
          </NavLink>
          <NavLink to="/system">
            <Activity size={18} /> 시스템 상태
          </NavLink>
          <NavLink to="/app/dashboard">
            <LayoutDashboard size={18} /> 대시보드
          </NavLink>
          <NavLink to="/app/projects">
            <Layers2 size={18} /> 나의 작업 공간
          </NavLink>
          <NavLink to="/app/people">
            <UsersRound size={18} /> 동료와 초대 <InvitationBadge />
          </NavLink>
          <NavLink to="/app/settings">
            <ShieldCheck size={18} /> 내 계정
          </NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="quiet-card">
            <span>MAKE ROOM FOR FOCUS</span>
            <p>
              해야 할 일은 가볍게,
              <br />
              중요한 일은 선명하게.
            </p>
            <Leaf size={24} strokeWidth={1.2} />
          </div>
          <div className="environment">
            <Circle size={9} fill="currentColor" /> 개발 환경{' '}
            <span>v0.1.0</span>
          </div>
        </div>
      </aside>
      <div className="main-shell" inert={menuOpen}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button menu-toggle"
              ref={menuRef}
              aria-label="메뉴 열기"
              aria-controls="workspace-menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <Menu size={20} />
            </button>
            <PanelLeftClose className="desktop-panel-icon" size={18} />
            <span className="breadcrumb-divider">/</span>
            <span>Personal workspace</span>
          </div>
          <div className="topbar-actions">
            <NotificationHub />
            <ThemeToggle />
            <AccountLink />
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          <AppUpdateNotice />
          <RequestFeedback />
          <ScrollToTarget />
          <Routes>
            <Route path="/" element={<Welcome />} />
            <Route path="/system" element={<SystemPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/app" element={<ProtectedRoute />}>
              <Route
                index
                element={
                  <Suspense
                    fallback={
                      <p role="status">대시보드를 불러오고 있습니다…</p>
                    }
                  >
                    <DashboardPage />
                  </Suspense>
                }
              />
              <Route
                path="dashboard"
                element={
                  <Suspense
                    fallback={
                      <p role="status">대시보드를 불러오고 있습니다…</p>
                    }
                  >
                    <DashboardPage />
                  </Suspense>
                }
              />
              <Route path="projects" element={<ProjectsPage />} />
              <Route path="projects/new" element={<NewProjectPage />} />
              <Route
                path="projects/:projectId"
                element={<ProjectDetailPage />}
              />
              <Route path="settings" element={<AccountPage />} />
              <Route
                path="people"
                element={
                  <Suspense
                    fallback={
                      <p role="status">동료와 초대를 불러오고 있습니다…</p>
                    }
                  >
                    <PeoplePage />
                  </Suspense>
                }
              />
              <Route path="*" element={<NotFound />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
          <footer>
            <span>© {new Date().getFullYear()} PrioTime</span>
            <span>
              나의 속도로, 끝까지. <Leaf size={13} />
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}
