import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }, info) => {
  const theme = info.project.name.includes('dark') ? 'dark' : 'light';
  await page.addInitScript((initial) => {
    if (localStorage.getItem('priotime.theme') === null)
      localStorage.setItem('priotime.theme', initial);
  }, theme);
});

test('미설정 기본 테마와 브라우저 저장소 차단 시 전환', async ({ context }) => {
  const fresh = await context.newPage();
  await fresh.goto('/login');
  await expect(fresh.locator('html')).toHaveAttribute('data-theme', 'light');
  await fresh.close();
  const blocked = await context.newPage();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Storage unavailable', 'SecurityError');
      },
    });
  });
  await blocked.goto('/login');
  await blocked.getByRole('button', { name: '다크 모드', exact: true }).click();
  await expect(blocked.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(blocked.getByLabel('이메일', { exact: true })).toBeVisible();
  await blocked.close();
});

test('새 배포는 알림으로 안내하고 작성 중인 폼은 새로고침 전까지 보존한다', async ({
  page,
}) => {
  await signup(page);
  await page.route('**/app-version.json', (route) =>
    route.fulfill({ json: { version: 'a-future-deployment' } }),
  );
  await page.goto('/app/projects/new');
  await page.getByLabel('프로젝트 이름').fill('업데이트 안내에도 입력 유지');
  await expect(
    page.getByText('새 버전이 준비되었습니다.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('프로젝트 이름')).toHaveValue(
    '업데이트 안내에도 입력 유지',
  );
  await expect(
    page.getByRole('button', { name: '새 버전 적용하기', exact: true }),
  ).toBeVisible();
});

test('테마 버튼 전환·새로고침·화면 이동·다른 탭 설정 동기화', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const initial = await page.locator('html').getAttribute('data-theme');
  const next = initial === 'dark' ? 'light' : 'dark';
  const toggle = page.getByRole('button', { name: '다크 모드', exact: true });
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', next);
  await expect(toggle).toHaveAttribute('aria-pressed', String(next === 'dark'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', next);
  await accessible(page);
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('data-theme', next);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('html')).toHaveAttribute('data-theme', next);
  await other.getByRole('button', { name: '다크 모드', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', initial!);
  await other.close();
});

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(
    result.violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map((n) => ({
        target: n.target,
        summary: n.failureSummary,
      })),
    })),
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}
async function signup(page: Page) {
  await page.goto('/register');
  await page.getByLabel('이름', { exact: true }).fill('브라우저 테스트');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`e2e-${crypto.randomUUID()}@example.com`);
  await page
    .getByLabel('비밀번호', { exact: true })
    .fill('local-test-password-123');
  await page.getByLabel('비밀번호 확인').fill('local-test-password-123');
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page
    .getByLabel('비밀번호', { exact: true })
    .fill('local-test-password-123');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/projects$/);
}
async function project(page: Page, title: string) {
  await page.goto('/app/projects/new');
  await page.getByLabel('프로젝트 이름').fill(title);
  await page
    .getByRole('button', { name: '프로젝트 저장', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();
}
async function task(page: Page, title: string, weight = '1') {
  await page
    .getByRole('button', { name: '메인 작업 추가', exact: true })
    .click();
  await page.getByLabel('작업 이름', { exact: true }).fill(title);
  await page.getByLabel('난이도', { exact: true }).selectOption(weight);
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('느린 요청의 즉시 피드백·장시간 안내·실패 복구와 로딩 자리 표시자', async ({
  page,
}, info) => {
  await signup(page);
  let releaseRead!: () => void;
  const readGate = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  await page.route('**/api/projects?status=archived', async (route) => {
    await readGate;
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: '보관함', exact: true }).click();
    await expect(page.locator('.page-skeleton')).toBeVisible();
    await expect(page.locator('.request-progress')).toHaveCount(0);
  } finally {
    releaseRead();
  }
  await expect(page.locator('.page-skeleton')).toHaveCount(0);
  await page.unroute('**/api/projects?status=archived');
  await page.goto('/app/projects/new');
  await page.getByLabel('프로젝트 이름').fill('지연 중에도 유지할 프로젝트');
  let releaseWrite!: () => void;
  let submissions = 0;
  const writeGate = new Promise<void>((resolve) => {
    releaseWrite = resolve;
  });
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    submissions++;
    await writeGate;
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'TEST_DELAY',
          message: '연결이 지연됐습니다. 다시 저장해주세요.',
        },
      }),
    });
  });
  try {
    await page
      .getByRole('button', { name: '프로젝트 저장', exact: true })
      .click();
    const saving = page.getByRole('button', { name: '저장 중…', exact: true });
    await expect(saving).toBeDisabled();
    await expect(saving.locator('.request-spinner')).toBeVisible();
    await expect(page.locator('.request-progress')).toBeVisible();
    await expect(page.locator('.request-feedback')).toContainText(
      '새 프로젝트를 저장하고 있어요',
    );
    await expect(page.locator('.request-feedback')).toContainText(
      '조금 더 시간이 걸리고 있어요',
      { timeout: 10000 },
    );
    await expect(page.getByLabel('프로젝트 이름')).toHaveValue(
      '지연 중에도 유지할 프로젝트',
    );
    expect(submissions).toBe(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(saving.locator('.request-spinner')).toHaveCSS(
      'animation-name',
      'none',
    );
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await accessible(page);
    await page.screenshot({
      path: `.artifact-build/request-pending-${info.project.name}.png`,
    });
  } finally {
    releaseWrite();
  }
  await expect(page.getByRole('alert')).toContainText(
    '연결이 지연됐습니다. 다시 저장해주세요.',
  );
  await expect(page.locator('.request-progress')).toHaveCount(0);
  await expect(page.locator('.request-feedback')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '프로젝트 저장', exact: true }),
  ).toBeEnabled();
  await expect(page.getByLabel('프로젝트 이름')).toHaveValue(
    '지연 중에도 유지할 프로젝트',
  );
  await page.unroute('**/api/projects');
  await page
    .getByRole('button', { name: '프로젝트 저장', exact: true })
    .click();
  await expect(
    page.getByRole('heading', {
      name: '지연 중에도 유지할 프로젝트',
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator('.request-progress')).toHaveCount(0);
});

test('가입·직접 생성·가중치·새로고침·필터·보관·복구·로그아웃', async ({
  page,
}) => {
  await page.goto('/');
  await accessible(page);
  await page.goto('/system');
  await expect(page.getByText('연결됨', { exact: true })).toHaveCount(2);
  await accessible(page);
  await page.goto('/login');
  await accessible(page);
  await signup(page);
  await accessible(page);
  await project(page, '기말 프로젝트');
  await task(page, '작은 작업');
  await task(page, '큰 작업', '3');
  await page.getByLabel('작은 작업 상태', { exact: true }).selectOption('DONE');
  await expect(
    page.getByRole('progressbar', { name: '프로젝트 진행률' }).first(),
  ).toHaveAttribute('aria-valuenow', '25');
  await page.reload();
  await expect(page.getByLabel('작은 작업 상태', { exact: true })).toHaveValue(
    'DONE',
  );
  await page.getByLabel('작업 상태 필터').selectOption('DONE');
  await expect(
    page.getByRole('heading', { name: '큰 작업', exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('작업 상태 필터').selectOption('all');
  await expect(
    page.getByRole('heading', { name: '다가오는 마감' }),
  ).toBeVisible();
  await accessible(page);
  await page.getByRole('button', { name: '보관', exact: true }).click();
  await page.getByRole('button', { name: '보관하기', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '메인 작업 추가' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '복구하기', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '복구하기', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: '메인 작업 추가' }),
  ).toBeVisible();
  await page.goto('/app/settings');
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/app/projects');
  await expect(page).toHaveURL(/\/login$/);
});

test('AI Mock 질문·초안 편집·검토 승인 저장·실패 시 직접 전환', async ({
  page,
}) => {
  await signup(page);
  await page.goto('/app/projects/new?mode=ai');
  await page
    .getByLabel('어떤 프로젝트를 시작하고 싶나요?')
    .fill(
      '대학생이 기말 과제와 개인 프로젝트를 작은 작업으로 나누고 마감을 관리하는 React 웹 서비스를 만들고 싶어요.',
    );
  await page.locator('.ai-input-form button[type=submit]').click();
  await expect(
    page.getByRole('heading', { name: '조금 더 알려주실래요?' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '건너뛰고 초안 만들기' }).click();
  await expect(
    page.getByText('AI가 만든 초안 · 아직 저장되지 않았어요'),
  ).toBeVisible();
  expect(
    (await (await page.request.get('/api/projects')).json()).data,
  ).toHaveLength(0);
  const approve = page.getByRole('button', {
    name: '검토한 초안으로 프로젝트 만들기',
  });
  await expect(approve).toBeDisabled();
  await page.getByRole('checkbox').check();
  await page
    .getByRole('button', { name: '화면 구현 초안 편집', exact: true })
    .click();
  await page
    .getByLabel('작업 이름', { exact: true })
    .fill('화면과 접근성 구현');
  await page.getByRole('button', { name: '초안에 적용' }).click();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await accessible(page);
  await page.getByRole('checkbox').check();
  await approve.click();
  await expect(page).toHaveURL(/\/app\/projects\/[a-f0-9]{24}$/);
  await expect(
    page.getByRole('heading', { name: '화면과 접근성 구현', exact: true }),
  ).toBeVisible();
  await page.goto('/app/projects/new?mode=ai');
  await page
    .getByLabel('어떤 프로젝트를 시작하고 싶나요?')
    .fill(
      '[실패] AI가 응답하지 않아도 대학생의 기말 프로젝트를 직접 입력해서 생성할 수 있어야 합니다.',
    );
  await page.locator('.ai-input-form button[type=submit]').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: '직접 만들기로 계속' }).click();
  await expect(page.getByLabel('설명', { exact: false })).toHaveValue(
    /\[실패\]/,
  );
});

test('메뉴 이동은 로그인 상태를 재사용한다', async ({ page }) => {
  await signup(page);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/auth/me')) requests.push(request.url());
  });
  for (const [name, path] of [
    ['내 계정', '/app/settings'],
    ['동료와 초대', '/app/people'],
    ['나의 작업 공간', '/app/projects'],
  ]) {
    const menu = page.getByRole('button', { name: '메뉴 열기' });
    if (await menu.isVisible()) await menu.click();
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .getByRole('link', { name: name! })
      .click();
    await expect(page).toHaveURL(path!);
  }
  expect(requests).toHaveLength(0);
});

test('동시 수정 충돌과 일시적인 인증 조회 실패에서 입력 보존·키보드 메뉴', async ({
  page,
  context,
}) => {
  await signup(page);
  await project(page, '충돌 확인');
  const url = page.url();
  await page.getByRole('button', { name: '편집', exact: true }).click();
  await page.getByLabel('프로젝트 이름').fill('내가 작성 중인 이름');
  await accessible(page);
  const other = await context.newPage();
  await other.goto(url);
  await other.getByRole('button', { name: '편집', exact: true }).click();
  await other.getByLabel('프로젝트 이름').fill('다른 탭의 변경');
  await other.getByRole('button', { name: '프로젝트 저장' }).click();
  await expect(other.getByRole('dialog')).toHaveCount(0);
  await other.close();
  await page.getByRole('button', { name: '프로젝트 저장' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('프로젝트 이름')).toHaveValue(
    '내가 작성 중인 이름',
  );
  await page.getByRole('button', { name: '최신 데이터 불러오기' }).click();
  await expect(
    page.getByRole('dialog').getByText('서버 최신 정보:', { exact: false }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: '프로젝트 저장', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: '내가 작성 중인 이름', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '편집', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/app/projects/new');
  await page.getByLabel('프로젝트 이름').fill('네트워크 오류에도 유지');
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'UNAVAILABLE', message: '테스트 연결 실패' },
      }),
    }),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new Event('visibilitychange')),
  );
  await expect(
    page.getByText('계정 정보를 다시 확인하지 못했습니다.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel('프로젝트 이름')).toHaveValue(
    '네트워크 오류에도 유지',
  );
  const menu = page.getByRole('button', { name: '메뉴 열기' });
  if (await menu.isVisible()) {
    await menu.click();
    await expect(
      page.getByRole('dialog', { name: '작업 공간 메뉴' }),
    ).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
  }
});
