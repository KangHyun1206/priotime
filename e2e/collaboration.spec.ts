import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }, info) => {
  await page.addInitScript(
    (theme) => localStorage.setItem('priotime.theme', theme),
    info.project.name.includes('dark') ? 'dark' : 'light',
  );
});
async function signup(page: Page, handle: string) {
  await page.goto('/register');
  await page.getByLabel('이름', { exact: true }).fill(handle);
  await page.getByLabel('아이디 (선택)', { exact: true }).fill(handle);
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`${handle}@example.com`);
  await page
    .getByLabel('비밀번호', { exact: true })
    .fill('browser-test-password-123');
  await page.getByLabel('비밀번호 확인').fill('browser-test-password-123');
  await page.getByRole('button', { name: '회원가입', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page
    .getByLabel('비밀번호', { exact: true })
    .fill('browser-test-password-123');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/projects$/);
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(
    result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({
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
async function createProject(page: Page, title: string) {
  await page.goto('/app/projects/new');
  await page.getByLabel('프로젝트 이름').fill(title);
  await page
    .getByRole('button', { name: '프로젝트 저장', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();
}

test('아이디 동료 요청·수락과 프로젝트 초대·공동 작업', async ({
  page,
  browser,
}) => {
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
  const owner = `owner_${suffix}`;
  const member = `member_${suffix}`;
  await signup(page, owner);
  const memberContext = await browser.newContext({
    viewport: page.viewportSize() ?? { width: 1280, height: 900 },
  });
  try {
    const guest = await memberContext.newPage();
    await signup(guest, member);
    await page.goto('/app/people');
    await page.getByLabel('검색할 아이디').fill(member);
    await page
      .getByRole('button', { name: '아이디 검색', exact: true })
      .click();
    await page.getByRole('button', { name: '동료 요청', exact: true }).click();
    await expect(
      page.getByText('보낸 동료 요청 · 수락 대기', { exact: true }),
    ).toBeVisible();
    await guest.goto('/app/people');
    await guest.getByRole('button', { name: '동료 수락', exact: true }).click();
    await expect(
      guest.getByRole('button', { name: '동료 해제', exact: true }),
    ).toBeVisible();
    await accessible(guest);
    await createProject(page, '함께 진행하는 서비스');
    const sharedUrl = page.url();
    await page.getByLabel('초대할 아이디').fill(member);
    await page
      .getByRole('button', { name: '프로젝트 초대', exact: true })
      .click();
    await expect(
      page.getByText('초대 수락 대기', { exact: false }),
    ).toBeVisible();
    await guest.goto(sharedUrl);
    await expect(
      guest.getByRole('heading', { name: '불러오지 못했습니다.' }),
    ).toBeVisible();
    await guest.goto('/app/people');
    await guest
      .getByRole('button', { name: '프로젝트 참여', exact: true })
      .click();
    await expect(
      guest.getByText('대기 중인 프로젝트 초대가 없습니다.'),
    ).toBeVisible();
    await guest
      .getByRole('link', { name: '참여한 프로젝트 목록 보기' })
      .click();
    await guest
      .getByRole('heading', { name: '함께 진행하는 서비스', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: '메인 작업 추가', exact: true }),
    ).toBeVisible();
    await expect(
      guest.getByRole('button', { name: '보관', exact: true }),
    ).toHaveCount(0);
    await expect(
      guest.getByRole('button', { name: '프로젝트 초대', exact: true }),
    ).toHaveCount(0);
    await guest
      .getByRole('button', { name: '메인 작업 추가', exact: true })
      .click();
    await guest
      .getByLabel('작업 이름', { exact: true })
      .fill('참여자가 만든 작업');
    await guest.getByLabel('난이도', { exact: true }).selectOption('3');
    await guest.getByRole('button', { name: '작업 저장', exact: true }).click();
    await expect(guest.getByRole('dialog')).toHaveCount(0);
    await accessible(guest);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: '참여자가 만든 작업', exact: true }),
    ).toBeVisible();
  } finally {
    await memberContext.close();
  }
});

test('난이도 도움말·AI 하위 생성·편집 승인·기존 구조 어드바이스', async ({
  page,
}) => {
  await signup(
    page,
    `ai_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
  );
  await createProject(page, '하위 작업으로 나누기');
  await page
    .getByRole('button', { name: '메인 작업 추가', exact: true })
    .click();
  await page.getByLabel('작업 이름', { exact: true }).fill('서비스 구현');
  const help = page.getByRole('button', { name: '난이도 안내', exact: true });
  await help.focus();
  await expect(page.getByRole('tooltip')).toContainText('하위 최고 난이도');
  await accessible(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'AI 하위 작업·검토', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'AI 하위 작업 생성', exact: true })
    .click();
  await expect(
    page.getByRole('heading', {
      name: '새 하위 작업 초안 · 아직 저장되지 않았어요',
    }),
  ).toBeVisible();
  const save = page.getByRole('button', {
    name: '검토한 하위 작업 추가',
    exact: true,
  });
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox').check();
  await page
    .getByLabel('초안 1 이름', { exact: true })
    .fill('완료 기준과 화면 목록 정리');
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await accessible(page);
  await page
    .getByRole('button', { name: '편집한 초안 AI 검토', exact: true })
    .click();
  await expect(
    page.getByRole('heading', {
      name: '현재 초안과 기존 하위 검토',
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator('.coverage-item')).toHaveCount(5);
  await expect(page.getByLabel('초안 1 이름', { exact: true })).toHaveValue(
    '완료 기준과 화면 목록 정리',
  );
  // 별도 클라이언트의 서버 수정을 만들어 승인 시 409를 재현합니다.
  const projectPath = new URL(page.url()).pathname.replace(
    '/app/projects/',
    '/api/projects/',
  );
  const latest = (await (await page.request.get(projectPath)).json()).data;
  const token = (await (await page.request.get('/api/auth/csrf')).json()).data
    .csrfToken as string;
  const edited = await page.request.patch(projectPath, {
    headers: { Origin: 'http://127.0.0.1:4173', 'X-CSRF-Token': token },
    data: {
      expectedVersion: latest.version,
      description: '별도 클라이언트에서 수정한 설명',
    },
  });
  expect(edited.status()).toBe(200);
  await page.getByRole('checkbox').check();
  await save.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
  await page
    .getByRole('button', { name: '최신 프로젝트 확인', exact: true })
    .click();
  await expect(page.getByLabel('초안 1 이름', { exact: true })).toHaveValue(
    '완료 기준과 화면 목록 정리',
  );
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await page.getByRole('checkbox').check();
  await save.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.getByRole('heading', {
      name: '완료 기준과 화면 목록 정리',
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByLabel('완료 기준과 화면 목록 정리 상태', { exact: true })
    .selectOption('DONE');
  await expect(
    page.getByRole('progressbar', { name: '프로젝트 진행률' }).first(),
  ).toHaveAttribute('aria-valuenow', '25');
  await page
    .getByRole('button', { name: 'AI 하위 작업·검토', exact: true })
    .click();
  await page
    .getByRole('button', { name: '기존 하위 작업 검토', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: 'AI 검토 어드바이스' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '보완할 부분', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', {
      name: '새 하위 작업 초안 · 아직 저장되지 않았어요',
    }),
  ).toHaveCount(0);
  await accessible(page);
});
