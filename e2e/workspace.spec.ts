import { getToday } from '@priotime/shared';
import {
  test,
  expect,
  type Page,
  type APIRequestContext,
  type BrowserContext,
} from '@playwright/test';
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
async function mutate(page: Page, path: string, body: object, method = 'POST') {
  const csrf = (await (await page.request.get('/api/auth/csrf')).json()).data
    .csrfToken;
  const response = await page.request.fetch(path, {
    method,
    headers: { Origin: 'http://127.0.0.1:4173', 'X-CSRF-Token': csrf },
    data: body,
  });
  expect(
    response.ok(),
    `${method} ${path}: ${response.status()} ${await response.text()}`,
  ).toBe(true);
  return response.status() === 204 ? undefined : (await response.json()).data;
}

async function api(
  client: APIRequestContext,
  path: string,
  body: object,
  method = 'POST',
) {
  const csrf = (await (await client.get('/api/auth/csrf')).json()).data
    .csrfToken;
  const response = await client.fetch(path, {
    method,
    headers: { Origin: 'http://127.0.0.1:4173', 'X-CSRF-Token': csrf },
    data: body,
  });
  expect(
    response.ok(),
    `${method} ${path}: ${response.status()} ${await response.text()}`,
  ).toBe(true);
  return response.status() === 204 ? undefined : (await response.json()).data;
}
async function account(context: BrowserContext, handle: string) {
  const data = {
    handle,
    displayName: handle,
    email: `${handle}@example.com`,
    password: 'browser-test-password-123',
  };
  await api(context.request, '/api/auth/register', data);
  return api(context.request, '/api/auth/login', data);
}
async function joinViaApi(
  owner: Page,
  guest: APIRequestContext,
  handle: string,
  id: string,
) {
  await mutate(owner, `/api/projects/${id}/collaboration/invitations`, {
    handle,
  });
  const invitations = (
    await (await guest.get('/api/social/invitations')).json()
  ).data;
  const invitation = invitations.find(
    (item: { projectId: string }) => item.projectId === id,
  );
  await api(
    guest,
    `/api/social/invitations/${invitation.id}`,
    { accept: true },
    'PATCH',
  );
}
function day(offset: number) {
  const d = new Date(getToday() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
async function openInbox(page: Page) {
  await page.getByRole('button', { name: /^알림 열기/ }).click();
  await page
    .getByRole('dialog', { name: '알림', exact: true })
    .getByRole('button', { name: '새로고침', exact: true })
    .click();
}

async function expectNotificationTarget(page: Page, id: string) {
  const target = page.locator(`[id="${id}"]`);
  await expect(target).toBeFocused();
  await expect(target).toHaveClass(/navigation-target/);
  await expect(target).toBeInViewport();
}

test('여러 프로젝트 우선순위·담당 범위·프로젝트 필터와 작업 바로가기', async ({
  page,
  browser,
}, info) => {
  await signup(page, `dash_${crypto.randomUUID().slice(0, 8)}`);
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:4173',
  });
  try {
    const handle = `other_${crypto.randomUUID().slice(0, 8)}`;
    const colleague = await account(context, handle);
    let first = await mutate(page, '/api/projects', {
      title: '화면 프로젝트',
      dueDate: day(14),
    });
    const firstId = first.id;
    first = await mutate(page, `/api/projects/${firstId}/tasks`, {
      expectedVersion: first.version,
      title: '메인 전체',
      parentId: null,
      weight: 3,
    });
    const main = first.tasks[0].id;
    for (const task of [
      { title: '지연된 화면 수정', dueDate: day(-2), weight: 3 },
      { title: '오늘 끝낼 화면', dueDate: day(0), weight: 1 },
      { title: '완료한 화면', dueDate: day(-3), weight: 2 },
    ])
      first = await mutate(page, `/api/projects/${firstId}/tasks`, {
        ...task,
        parentId: main,
        expectedVersion: first.version,
      });
    first = await mutate(
      page,
      `/api/projects/${firstId}/tasks/${first.tasks[3].id}`,
      { status: 'DONE', expectedVersion: first.version },
      'PATCH',
    );
    let second = await mutate(page, '/api/projects', {
      title: '데이터 프로젝트',
      dueDate: day(3),
    });
    const secondId = second.id;
    await joinViaApi(page, context.request, handle, secondId);
    second = (
      await (await page.request.get(`/api/projects/${secondId}`)).json()
    ).data;
    second = await mutate(page, `/api/projects/${secondId}/tasks`, {
      title: '프로젝트 마감을 따르는 작업',
      parentId: null,
      expectedVersion: second.version,
    });
    second = await mutate(page, `/api/projects/${secondId}/tasks`, {
      title: '동료의 메인 범위',
      parentId: null,
      expectedVersion: second.version,
    });
    const assignedMain = second.tasks[1].id;
    second = await mutate(page, `/api/projects/${secondId}/tasks`, {
      title: '다른 동료의 지연 작업',
      dueDate: day(-5),
      parentId: assignedMain,
      expectedVersion: second.version,
    });
    second = await mutate(
      page,
      `/api/projects/${secondId}/team/tasks/${second.tasks[2].id}/assignee`,
      { userId: colleague.id, expectedVersion: second.version },
      'PATCH',
    );
    await api(
      context.request,
      `/api/projects/${secondId}/tasks/${second.tasks[2].id}`,
      { status: 'DONE', expectedVersion: second.version },
      'PATCH',
    );
    await page.goto('/app/dashboard');
    await expect(
      page.getByRole('heading', { name: '작업 대시보드', exact: true }),
    ).toBeVisible();
    const cards = page.locator('.priority-card');
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText('지연된 화면 수정');
    await expect(cards.nth(1)).toContainText('오늘 끝낼 화면');
    await expect(cards.nth(2)).toContainText('프로젝트 마감 기준');
    await expect(page.getByText('1건 검토', { exact: true })).toBeVisible();
    await page.getByLabel('작업 범위', { exact: true }).selectOption('all');
    await expect(cards).toHaveCount(4);
    await expect(cards.first()).toContainText('다른 동료의 지연 작업');
    await page.getByLabel('프로젝트', { exact: true }).selectOption(firstId);
    await expect(cards).toHaveCount(2);
    await accessible(page);
    await page.getByLabel('프로젝트', { exact: true }).selectOption('all');
    await page.getByLabel('작업 범위', { exact: true }).selectOption('mine');
    await expect(cards).toHaveCount(3);
    if (info.project.name === 'desktop-light')
      await page.screenshot({
        path: 'workspace-dashboard.jpg',
        type: 'jpeg',
        fullPage: true,
      });
    await cards
      .filter({
        has: page.getByRole('heading', { name: '오늘 끝낼 화면', exact: true }),
      })
      .click();
    await expect(page).toHaveURL(/#task-/);
    await expect(page.locator('.task-row.task-highlighted')).toContainText(
      '오늘 끝낼 화면',
    );
  } finally {
    await context.close();
  }
});

test('초대·동료 배지·메시지와 이벤트 알림·읽음 유지', async ({
  page,
  browser,
}, info) => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const owner = `notify_${suffix}`;
  const member = `inbox_${suffix}`;
  await signup(page, owner);
  const context = await browser.newContext({
    viewport: page.viewportSize() ?? { width: 1280, height: 900 },
    baseURL: 'http://127.0.0.1:4173',
  });
  await context.addInitScript(
    (theme) => localStorage.setItem('priotime.theme', theme),
    info.project.name.includes('dark') ? 'dark' : 'light',
  );
  const guest = await context.newPage();
  try {
    await signup(guest, member);
    await mutate(page, '/api/social/friends', { handle: member });
    await guest.goto('/app/people');
    await expect(
      guest.getByRole('heading', {
        name: '동료 요청이 도착했습니다',
        exact: true,
      }),
    ).toBeVisible();
    await openInbox(guest);
    let dialog = guest.getByRole('dialog', { name: '알림', exact: true });
    await dialog
      .getByRole('button', { name: '읽음 처리', exact: true })
      .click();
    await dialog
      .getByRole('button', { name: '알림 접기', exact: true })
      .click();
    await guest.reload();
    await expect(
      guest.getByRole('button', {
        name: '알림 열기 · 읽지 않은 0개',
        exact: true,
      }),
    ).toBeVisible();
    await openInbox(guest);
    dialog = guest.getByRole('dialog', { name: '알림', exact: true });
    const colleagueLink = dialog.getByRole('link', {
      name: '내용 확인',
      exact: true,
    });
    const colleagueTarget = (await colleagueLink.getAttribute('href'))!.split(
      '#',
    )[1]!;
    await colleagueLink.click();
    await expectNotificationTarget(guest, colleagueTarget);
    // 같은 URL의 같은 알림을 다시 눌러도 해당 위치로 돌아옵니다.
    await guest.evaluate(() => window.scrollTo(0, 0));
    await openInbox(guest);
    await guest
      .getByRole('dialog', { name: '알림', exact: true })
      .getByRole('link', { name: '내용 확인', exact: true })
      .click();
    await expectNotificationTarget(guest, colleagueTarget);
    await guest.getByRole('button', { name: '동료 수락', exact: true }).click();
    let project = await mutate(page, '/api/projects', {
      title: '알림 프로젝트',
    });
    await mutate(
      page,
      `/api/projects/${project.id}/collaboration/invitations`,
      { handle: member },
    );
    await guest.goto('/app/dashboard');
    const mobile = (guest.viewportSize()?.width ?? 1280) <= 760;
    if (mobile)
      await guest
        .getByRole('button', { name: '메뉴 열기', exact: true })
        .click();
    await expect(
      guest
        .locator('nav')
        .getByRole('link', { name: '동료와 초대', exact: true })
        .locator('.notification-count'),
    ).toHaveText('1');
    if (mobile)
      await guest
        .locator('#workspace-menu')
        .getByRole('button', { name: '메뉴 닫기', exact: true })
        .click();
    await openInbox(guest);
    dialog = guest.getByRole('dialog', { name: '알림', exact: true });
    await expect(
      dialog.getByRole('heading', {
        name: '프로젝트 초대가 도착했습니다',
        exact: true,
      }),
    ).toBeVisible();
    await accessible(guest);
    const invitationLink = dialog
      .locator('.notification-row')
      .filter({
        has: guest.getByRole('heading', {
          name: '프로젝트 초대가 도착했습니다',
          exact: true,
        }),
      })
      .getByRole('link', { name: '내용 확인', exact: true });
    const invitationTarget = (await invitationLink.getAttribute('href'))!.split(
      '#',
    )[1]!;
    await invitationLink.click();
    await expect(dialog).not.toBeVisible();
    await expectNotificationTarget(guest, invitationTarget);
    await guest
      .getByRole('button', { name: '프로젝트 참여', exact: true })
      .click();
    const memberId = (await (await guest.request.get('/api/auth/me')).json())
      .data.id;
    const ownerId = (await (await page.request.get('/api/auth/me')).json()).data
      .id;
    await mutate(page, `/api/social/messages/${memberId}`, {
      text: '알림에서 이 대화를 바로 열어주세요.',
    });
    await Promise.all(
      Array.from({ length: 52 }, (_, index) =>
        mutate(page, `/api/social/messages/${memberId}`, {
          text: `후속 메시지 ${index}`,
        }),
      ),
    );
    await openInbox(guest);
    dialog = guest.getByRole('dialog', { name: '알림', exact: true });
    await dialog.getByRole('button', { name: '메시지', exact: true }).click();
    const messageLink = dialog
      .locator('.notification-row')
      .filter({ hasText: '알림에서 이 대화를 바로 열어주세요.' })
      .getByRole('link', { name: '내용 확인', exact: true });
    const messageTarget = (await messageLink.getAttribute('href'))!.split(
      '#',
    )[1]!;
    await messageLink.click();
    await expect(guest).toHaveURL(new RegExp(`chat=${ownerId}`));
    await expect(
      guest
        .getByRole('log')
        .getByText('알림에서 이 대화를 바로 열어주세요.', { exact: true }),
    ).toBeVisible();
    await expectNotificationTarget(guest, messageTarget);
    await guest.getByRole('button', { name: '닫기', exact: true }).click();
    project = (
      await (await page.request.get(`/api/projects/${project.id}`)).json()
    ).data;
    project = await mutate(page, `/api/projects/${project.id}/tasks`, {
      title: '배정 알림 작업',
      parentId: null,
      expectedVersion: project.version,
    });
    project = await mutate(page, `/api/projects/${project.id}/tasks`, {
      title: '배정 알림 서브',
      parentId: project.tasks[0].id,
      expectedVersion: project.version,
    });
    await mutate(
      page,
      `/api/projects/${project.id}/team/tasks/${project.tasks[1].id}/assignee`,
      { userId: memberId, expectedVersion: project.version },
      'PATCH',
    );
    await openInbox(guest);
    dialog = guest.getByRole('dialog', { name: '알림', exact: true });
    await dialog.getByRole('button', { name: '프로젝트', exact: true }).click();
    await expect(
      dialog.getByRole('heading', { name: '작업 담당자 변경', exact: true }),
    ).toBeVisible();
    await accessible(guest);
    if (info.project.name === 'desktop-light')
      await guest.screenshot({
        path: 'workspace-notifications.jpg',
        type: 'jpeg',
      });
    await dialog
      .locator('.notification-row')
      .filter({ hasText: '작업 담당자 변경' })
      .getByRole('link', { name: '내용 확인', exact: true })
      .click();
    await expectNotificationTarget(guest, `task-${project.tasks[1].id}`);
    await openInbox(guest);
    dialog = guest.getByRole('dialog', { name: '알림', exact: true });
    await dialog
      .getByRole('button', { name: '모두 읽음', exact: true })
      .click();
    await dialog
      .getByRole('button', { name: '알림 접기', exact: true })
      .click();
    await guest.reload();
    await expect(
      guest.getByRole('button', {
        name: '알림 열기 · 읽지 않은 0개',
        exact: true,
      }),
    ).toBeVisible();
    project = (
      await (await page.request.get(`/api/projects/${project.id}`)).json()
    ).data;
    await mutate(
      guest,
      `/api/projects/${project.id}/tasks/${project.tasks[1].id}`,
      { status: 'DONE', expectedVersion: project.version },
      'PATCH',
    );
    await page.goto('/app/dashboard');
    await page.route(`**/api/projects/${project.id}/team`, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 350));
      await route.continue();
    });
    await openInbox(page);
    const requestLink = page
      .getByRole('dialog', { name: '알림', exact: true })
      .locator('.notification-row')
      .filter({ hasText: 'PM 검토 요청' })
      .getByRole('link', { name: '내용 확인', exact: true });
    const requestTarget = (await requestLink.getAttribute('href'))!.split(
      '#',
    )[1]!;
    await requestLink.click();
    await expectNotificationTarget(page, requestTarget);
    await page.getByRole('button', { name: '요청 수락', exact: true }).click();
    await openInbox(guest);
    const resultLink = guest
      .getByRole('dialog', { name: '알림', exact: true })
      .locator('.notification-row')
      .filter({ hasText: '요청 처리 결과' })
      .getByRole('link', { name: '내용 확인', exact: true });
    await resultLink.click();
    await expectNotificationTarget(guest, requestTarget);
    await expect(
      guest
        .locator('details')
        .filter({ has: guest.locator(`[id="${requestTarget}"]`) }),
    ).toHaveAttribute('open', '');
    project = (
      await (await page.request.get(`/api/projects/${project.id}`)).json()
    ).data;
    await mutate(page, `/api/projects/${project.id}/team/complete`, {
      confirmed: true,
      expectedVersion: project.version,
    });
    await guest.goto('/app/dashboard');
    await openInbox(guest);
    await guest
      .getByRole('dialog', { name: '알림', exact: true })
      .getByRole('link', { name: '동료 평가하러 가기', exact: true })
      .click();
    await expectNotificationTarget(guest, 'peer-reviews');
  } finally {
    await context.close();
  }
});

test('배터리 색상 아이콘·무평가 빈 표시·도움말과 다크모드', async ({
  page,
  browser,
}, info) => {
  await signup(page, `battery_${crypto.randomUUID().slice(0, 8)}`);
  let project = await mutate(page, '/api/projects', {
    title: '배터리 평가 프로젝트',
  });
  const contexts: BrowserContext[] = [];
  const colleagues: {
    id: string;
    handle: string;
    score: number | null;
    tier: string;
  }[] = [];
  try {
    for (const [at, score, tier] of [
      [0, 100, 'green'],
      [1, 50, 'yellow'],
      [2, 0, 'red'],
      [3, null, 'empty'],
    ] as const) {
      const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:4173',
      });
      contexts.push(context);
      const handle = `battery${at}_${crypto.randomUUID().slice(0, 8)}`;
      const person = await account(context, handle);
      colleagues.push({ id: person.id, handle, score, tier });
      await mutate(page, '/api/social/friends', { handle });
      const friends = (
        await (await context.request.get('/api/social/friends')).json()
      ).data;
      await api(
        context.request,
        `/api/social/friends/${friends[0].id}`,
        { accept: true },
        'PATCH',
      );
      await joinViaApi(page, context.request, handle, project.id);
    }
    project = (
      await (await page.request.get(`/api/projects/${project.id}`)).json()
    ).data;
    await mutate(page, `/api/projects/${project.id}/team/complete`, {
      expectedVersion: project.version,
      confirmed: true,
    });
    const ownerId = (await (await page.request.get('/api/auth/me')).json()).data
      .id;
    for (const [index, colleague] of colleagues.entries()) {
      if (colleague.score === null) continue;
      const pairProject = await mutate(page, '/api/projects', {
        title: '전원 평가 완료 프로젝트',
      });
      await joinViaApi(
        page,
        contexts[index]!.request,
        colleague.handle,
        pairProject.id,
      );
      const pair = (
        await (await page.request.get(`/api/projects/${pairProject.id}`)).json()
      ).data;
      await mutate(page, `/api/projects/${pair.id}/team/complete`, {
        expectedVersion: pair.version,
        confirmed: true,
      });
      await mutate(page, `/api/projects/${pair.id}/team/reviews`, {
        targetId: colleague.id,
        scores:
          colleague.score === 100
            ? [10, 10, 10, 10, 10, 10]
            : colleague.score === 0
              ? [1, 1, 1, 1, 1, 1]
              : [5, 6, 5, 6, 5, 6],
      });
      await api(
        contexts[index]!.request,
        `/api/projects/${pair.id}/team/reviews`,
        {
          targetId: ownerId,
          scores: [5, 5, 5, 5, 5, 5],
        },
      );
    }
    await page.goto('/app/people');
    for (const colleague of colleagues) {
      const label = `${colleague.handle} 배터리 ${colleague.score == null ? '평가 없음' : `${colleague.score}%`} 안내`;
      const button = page.getByRole('button', { name: label, exact: true });
      await expect(button).toBeVisible();
      await expect(
        page.locator('.battery-icon').filter({ has: button }),
      ).toHaveAttribute('data-battery-tier', colleague.tier);
      await expect(button).toHaveText('');
      await button.focus();
      await expect(page.getByRole('tooltip')).toContainText(
        colleague.score == null ? '평가 없음' : `${colleague.score}%`,
      );
      await page.keyboard.press('Escape');
    }
    await accessible(page);
    const panel = page.locator('.social-panel').filter({
      has: page.getByRole('heading', { name: '동료와 요청', exact: true }),
    });
    await panel.screenshot({
      path: info.project.name.includes('dark')
        ? 'workspace-battery-dark.jpg'
        : 'workspace-battery.jpg',
      type: 'jpeg',
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
