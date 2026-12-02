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

async function mutate(page: Page, path: string, body: object, method = 'POST') {
  const csrf = await (await page.request.get('/api/auth/csrf')).json();
  const response = await page.request.fetch(path, {
    method,
    headers: {
      Origin: 'http://127.0.0.1:4173',
      'X-CSRF-Token': csrf.data.csrfToken,
    },
    data: body,
  });
  expect(response.ok()).toBe(true);
  return response.status() === 204 ? undefined : (await response.json()).data;
}
const applyLabel = '선택한 변경을 이 프로젝트에 반영';
const reviewedLabel =
  '선택한 변경 전후를 검토했고 현재 프로젝트에 반영하겠습니다.';
const removalLabel = '제외할 작업과 함께 제외되는 하위 목록을 확인했습니다.';

test('기존 프로젝트의 방향 전환: 전후 비교·편집·선택 승인·완료 보존', async ({
  page,
}, info) => {
  await signup(page, `replan_${crypto.randomUUID().slice(0, 8)}`);
  await createProject(page, '방향 변경 전 프로젝트');
  const url = page.url();
  const base = '/api/projects/' + url.split('/').at(-1);
  let current = (await (await page.request.get(base)).json()).data;
  for (const title of ['기존 구현', '제외할 작업', '보존할 완료 작업'])
    current = await mutate(page, `${base}/tasks`, {
      title,
      parentId: null,
      expectedVersion: current.version,
    });
  const doneId = current.tasks[2].id;
  current = await mutate(
    page,
    `${base}/tasks/${doneId}`,
    { status: 'DONE', expectedVersion: current.version },
    'PATCH',
  );
  await page.reload();
  await page
    .getByRole('button', { name: 'AI로 프로젝트 수정', exact: true })
    .click();
  await page
    .getByLabel('어떻게 바꾸고 싶나요?', { exact: true })
    .fill(
      '중고거래 서비스로 방향을 변경합니다. 제외할 작업은 제외하고 새 기능을 추가해주세요.',
    );
  await page
    .getByRole('button', { name: '기존 프로젝트 변경안 제안받기', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: '방향 변경 요약' }),
  ).toBeVisible();
  expect((await (await page.request.get(base)).json()).data).toEqual(current);
  const apply = page.getByRole('button', { name: applyLabel, exact: true });
  await expect(apply).toBeDisabled();
  // 새 하위 선택 시 필요한 새 메인도 선택한다.
  await page
    .getByRole('checkbox', {
      name: '3. 추가 · 새 방향 시나리오 확인',
      exact: true,
    })
    .check();
  await expect(
    page.getByRole('checkbox', {
      name: '2. 추가 · 새 방향 핵심 기능',
      exact: true,
    }),
  ).toBeChecked();
  await page
    .getByRole('checkbox', { name: '1. 수정 · 기존 구현', exact: true })
    .check();
  await page
    .getByRole('checkbox', { name: '4. 제외 · 제외할 작업', exact: true })
    .check();
  await page
    .getByRole('checkbox', { name: '프로젝트 정보 수정 반영', exact: true })
    .check();
  await page
    .getByRole('checkbox', { name: reviewedLabel, exact: true })
    .check();
  await expect(apply).toBeDisabled();
  await page.getByRole('checkbox', { name: removalLabel, exact: true }).check();
  await expect(apply).toBeEnabled();
  await page
    .getByLabel('제안 1 제목', { exact: true })
    .fill('검토한 새 핵심 범위');
  await expect(
    page.getByRole('checkbox', { name: reviewedLabel, exact: true }),
  ).not.toBeChecked();
  await page.getByRole('checkbox', { name: removalLabel, exact: true }).check();
  await page
    .getByRole('checkbox', { name: reviewedLabel, exact: true })
    .check();
  await accessible(page);
  if (info.project.name === 'desktop-light')
    await page.screenshot({
      path: 'project-ai-replanning.jpg',
      type: 'jpeg',
      fullPage: true,
    });
  await apply.click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(
    page.getByRole('heading', { name: '방향을 전환한 프로젝트', exact: true }),
  ).toBeVisible();
  const next = (await (await page.request.get(base)).json()).data;
  expect(next.id).toBe(current.id);
  expect(next.tasks.find((task: { id: string }) => task.id === doneId)).toEqual(
    current.tasks[2],
  );
  expect(
    next.tasks.some((task: { title: string }) => task.title === '제외할 작업'),
  ).toBe(false);
  expect(
    next.tasks.some(
      (task: { title: string }) => task.title === '검토한 새 핵심 범위',
    ),
  ).toBe(true);
  const list = (await (await page.request.get('/api/projects')).json()).data;
  expect(list).toHaveLength(1);
});

test('기존 빈 프로젝트도 AI 추가 가능: 실패·충돌 시 설명과 변경안 유지', async ({
  page,
}) => {
  await signup(page, `revise_${crypto.randomUUID().slice(0, 8)}`);
  await createProject(page, '기존 빈 프로젝트');
  const base = '/api/projects/' + page.url().split('/').at(-1);
  await page
    .getByRole('button', { name: 'AI로 프로젝트 수정', exact: true })
    .click();
  const direction = page.getByLabel('어떻게 바꾸고 싶나요?', { exact: true });
  await direction.fill('방향을 전환하고 작업을 추가해주세요. [실패]');
  const generate = page.getByRole('button', {
    name: '기존 프로젝트 변경안 제안받기',
    exact: true,
  });
  await generate.click();
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: 'AI 제공자에 연결하지 못했습니다.' }),
  ).toBeVisible();
  await expect(direction).toHaveValue(
    '방향을 전환하고 작업을 추가해주세요. [실패]',
  );
  expect((await (await page.request.get(base)).json()).data.tasks).toEqual([]);
  await direction.fill(
    '기존 프로젝트에 새 방향의 메인 작업과 하위 작업을 추가해주세요.',
  );
  await generate.click();
  await expect(
    page.getByRole('heading', { name: '방향 변경 요약' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: '추가·수정 선택', exact: true })
    .click();
  await page
    .getByRole('checkbox', { name: reviewedLabel, exact: true })
    .check();
  const current = (await (await page.request.get(base)).json()).data;
  await mutate(
    page,
    base,
    { expectedVersion: current.version, description: '다른 참여자의 수정' },
    'PATCH',
  );
  await page.getByRole('button', { name: applyLabel, exact: true }).click();
  await expect(
    page.getByRole('button', { name: '최신 프로젝트 다시 확인', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: '최신 프로젝트 다시 확인', exact: true })
    .click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: '변경안과 방향 설명을 유지했습니다.' }),
  ).toBeVisible();
  await expect(direction).toHaveValue(
    '기존 프로젝트에 새 방향의 메인 작업과 하위 작업을 추가해주세요.',
  );
  await expect(
    page.getByRole('checkbox', { name: reviewedLabel, exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByRole('checkbox', {
      name: '1. 추가 · 새 방향 핵심 기능',
      exact: true,
    }),
  ).toBeChecked();
  await page
    .getByRole('checkbox', { name: reviewedLabel, exact: true })
    .check();
  await page.getByRole('button', { name: applyLabel, exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const next = (await (await page.request.get(base)).json()).data;
  expect(next.title).toBe('기존 빈 프로젝트');
  expect(next.description).toBe('다른 참여자의 수정');
  expect(next.tasks).toHaveLength(2);
});
