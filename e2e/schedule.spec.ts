import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { getToday, shiftScheduleDate } from '@priotime/shared';

test.beforeEach(async ({ page }, info) => {
  await page.addInitScript(
    (theme) => localStorage.setItem('priotime.theme', theme),
    info.project.name.includes('dark') ? 'dark' : 'light',
  );
  const suffix = crypto.randomUUID().slice(0, 8);
  const credentials = {
    email: `schedule_${suffix}@example.com`,
    displayName: '일정 담당',
    password: 'schedule-test-password',
  };
  await write(page, '/api/auth/register', credentials);
  await write(page, '/api/auth/login', credentials);
});
async function write(page: Page, path: string, data: object, method = 'POST') {
  const token = (await (await page.request.get('/api/auth/csrf')).json()).data
    .csrfToken;
  const response = await page.request.fetch(path, {
    method,
    headers: { Origin: 'http://127.0.0.1:4173', 'X-CSRF-Token': token },
    data,
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).data;
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(
    result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    })),
  ).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}
test('세부 태스크 날짜 편집·검증·순서 배정 미리보기·마감 경고와 간트 이동', async ({
  page,
}, info) => {
  const today = getToday();
  const project = await write(page, '/api/projects', {
    title: '일정 프로젝트',
    dueDate: shiftScheduleDate(today, 1),
    tasks: [
      { tempId: 'm', parentTempId: null, title: '개발' },
      { tempId: 's1', parentTempId: 'm', title: '첫 작업', order: 10 },
      { tempId: 's2', parentTempId: 'm', title: '두번째 작업', order: 20 },
    ],
  });
  const url = `/app/projects/${project.id}`;
  const first = project.tasks.find(
    (task: { title: string }) => task.title === '첫 작업',
  );
  await page.goto(url);
  await page.getByRole('button', { name: '첫 작업 편집', exact: true }).click();
  await page
    .getByLabel('시작일', { exact: false })
    .fill(shiftScheduleDate(today, 3));
  await page
    .getByLabel('마감일 선택', { exact: true })
    .fill(shiftScheduleDate(today, 2));
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await expect(
    page.getByText('시작일은 마감일보다 늦을 수 없습니다.', { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel('마감일 선택', { exact: true })
    .fill(shiftScheduleDate(today, 4));
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(
    page
      .locator(`#task-${first.id}`)
      .getByText(`시작 ${shiftScheduleDate(today, 3)}`),
  ).toBeVisible();
  await page
    .getByRole('button', { name: '작업 순서로 일정 배정', exact: true })
    .click();
  await page.getByLabel('배정 시작일', { exact: true }).fill(today);
  await page
    .getByLabel('하위 작업당 소요일 (달력일)', { exact: true })
    .fill('2');
  await page
    .getByRole('button', { name: '일정 미리보기', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: '일정 변경 미리보기' }),
  ).toContainText('프로젝트 마감일');
  const before = (
    await (await page.request.get('/api/projects/' + project.id)).json()
  ).data;
  expect(
    before.tasks.find((task: { title: string }) => task.title === '두번째 작업')
      .startDate,
  ).toBeNull();
  await page
    .getByRole('button', { name: '확인한 일정 적용', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const stored = (
    await (await page.request.get('/api/projects/' + project.id)).json()
  ).data;
  expect(
    stored.tasks.find(
      (task: { title: string }) => task.title === '두번째 작업',
    ),
  ).toMatchObject({
    startDate: shiftScheduleDate(today, 5),
    dueDate: shiftScheduleDate(today, 6),
  });
  expect(
    stored.tasks.find((task: { id: string }) => task.id === first.id),
  ).toMatchObject({
    startDate: shiftScheduleDate(today, 3),
    dueDate: shiftScheduleDate(today, 4),
  });
  await page.goto('/app/dashboard');
  const chart = page.getByRole('region', { name: '작업 일정 간트 차트' });
  await expect(chart.locator('.gantt-bar')).toHaveCount(2);
  await accessible(page);
  await page
    .getByRole('heading', { name: '일정 간트 차트', exact: true })
    .scrollIntoViewIfNeeded();
  await page.locator('.schedule-panel').screenshot({
    path: `.artifact-build/schedule-gantt-${info.project.name}.png`,
  });
  await chart
    .locator('.gantt-label')
    .filter({ hasText: '두번째 작업' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/app/projects/${project.id}#task-`));
});

test('미래 일정도 기본 화면 안에 가로 막대로 보이고 한쪽 날짜만 있으면 이유를 안내한다', async ({
  page,
}, info) => {
  const today = getToday();
  const project = await write(page, '/api/projects', {
    title: '미래 가로 일정',
    tasks: [
      {
        tempId: 'a',
        parentTempId: null,
        title: '첫 가로 막대',
        startDate: shiftScheduleDate(today, 80),
        dueDate: shiftScheduleDate(today, 85),
      },
      {
        tempId: 'b',
        parentTempId: null,
        title: '둘째 가로 막대',
        startDate: shiftScheduleDate(today, 86),
        dueDate: shiftScheduleDate(today, 93),
      },
    ],
  });
  await page.goto('/app/dashboard');
  const chart = page.getByRole('region', { name: '작업 일정 간트 차트' });
  const bars = chart.locator('.gantt-bar');
  await expect(bars).toHaveCount(2);
  await expect(page.getByLabel('간트 표시 기간', { exact: true })).toHaveValue(
    'fit',
  );
  // 운영체제의 대체 글꼴처럼 날짜 폭이 커져도 축이 격자 밖으로 넘치지 않아야 합니다.
  await chart.locator('.gantt-axis').evaluate((axis) => {
    (axis as HTMLElement).style.letterSpacing = '2px';
  });
  await expect
    .poll(async () =>
      chart.evaluate((element) => {
        const frame = element.getBoundingClientRect();
        const label = element
          .querySelector('.gantt-label')!
          .getBoundingClientRect();
        return {
          bars: [...element.querySelectorAll('.gantt-bar')].map((bar) => {
            const box = bar.getBoundingClientRect();
            return {
              inBounds:
                box.left >= label.right - 1 && box.right <= frame.right + 1,
              horizontal: box.width > box.height,
              width: box.width,
              height: box.height,
            };
          }),
          fits: element.scrollWidth <= element.clientWidth + 1,
        };
      }),
    )
    .toMatchObject({
      bars: [
        { inBounds: true, horizontal: true },
        { inBounds: true, horizontal: true },
      ],
      fits: true,
    });
  await page
    .getByRole('heading', { name: '일정 간트 차트', exact: true })
    .scrollIntoViewIfNeeded();
  await page
    .locator('.schedule-panel')
    .screenshot({ path: `.artifact-build/gantt-fit-${info.project.name}.png` });
  await page.getByRole('button', { name: '오늘 기준', exact: true }).click();
  await expect(
    page.getByText('2개 작업이 선택 기간 밖에 있습니다.', { exact: false }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: '전체 일정 맞춤', exact: true })
    .click();
  await expect(bars).toHaveCount(2);
  const current = (
    await (await page.request.get('/api/projects/' + project.id)).json()
  ).data;
  for (const task of current.tasks) {
    const latest = (
      await (await page.request.get('/api/projects/' + project.id)).json()
    ).data;
    await write(
      page,
      `/api/projects/${project.id}/tasks/${task.id}`,
      { startDate: null, expectedVersion: latest.version },
      'PATCH',
    );
  }
  await page.reload();
  await expect(
    page.getByText('시작일과 마감일이 모두 설정된 작업이 없습니다.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(page.locator('.gantt-marker')).toHaveCount(2);
  await accessible(page);
});
test('후속 태스크 날짜 추천·완료 보존·충돌 후 입력 유지·한쪽 날짜 표식', async ({
  page,
}) => {
  const today = getToday();
  let project = await write(page, '/api/projects', {
    title: '후속 일정 프로젝트',
    tasks: [
      { tempId: 'm', parentTempId: null, title: '메인' },
      {
        tempId: 's1',
        parentTempId: 'm',
        title: '기존 작업',
        dueDate: shiftScheduleDate(today, 2),
        order: 0,
      },
    ],
  });
  const main = project.tasks.find(
    (task: { parentId: string | null }) => task.parentId === null,
  );
  const old = project.tasks.find(
    (task: { title: string }) => task.title === '기존 작업',
  );
  await page.goto('/app/projects/' + project.id);
  await page
    .locator(`#task-${main.id}`)
    .getByRole('button', { name: '하위 작업', exact: true })
    .click();
  await expect(page.getByLabel('시작일', { exact: false })).toHaveValue(
    shiftScheduleDate(today, 3),
  );
  await expect(page.getByLabel('마감일 선택', { exact: true })).toHaveValue(
    shiftScheduleDate(today, 3),
  );
  await page.getByLabel('작업 이름', { exact: true }).fill('후속 작업');
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  project = (
    await (await page.request.get('/api/projects/' + project.id)).json()
  ).data;
  project = await write(
    page,
    `/api/projects/${project.id}/tasks/${old.id}`,
    { status: 'DONE', expectedVersion: project.version },
    'PATCH',
  );
  await page.reload();
  await page
    .getByRole('button', { name: '작업 순서로 일정 배정', exact: true })
    .click();
  await page.getByLabel('기존 시작일·마감일 유지', { exact: true }).uncheck();
  await page.getByLabel('배정 시작일', { exact: true }).fill(today);
  await page
    .getByRole('button', { name: '일정 미리보기', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: '일정 변경 미리보기' }),
  ).toContainText('완료 작업 1개는 유지');
  await write(
    page,
    '/api/projects/' + project.id,
    { description: '다른 탭 수정', expectedVersion: project.version },
    'PATCH',
  );
  await page
    .getByRole('button', { name: '확인한 일정 적용', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: '최신 프로젝트 확인', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('배정 시작일', { exact: true })).toHaveValue(
    today,
  );
  await page
    .getByRole('button', { name: '최신 프로젝트 확인', exact: true })
    .click();
  await expect(
    page.getByRole('region', { name: '일정 변경 미리보기' }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: '일정 미리보기', exact: true })
    .click();
  await page
    .getByRole('button', { name: '확인한 일정 적용', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto('/app/dashboard');
  await expect(page.locator('.gantt-marker')).toHaveCount(1);
  await page.getByLabel('완료 작업 포함', { exact: true }).uncheck();
  await expect(page.locator('.gantt-marker')).toHaveCount(0);
  await accessible(page);
});
