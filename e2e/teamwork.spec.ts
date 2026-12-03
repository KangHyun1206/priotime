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
  const csrf = (await (await page.request.get('/api/auth/csrf')).json()).data
    .csrfToken;
  const response = await page.request.fetch(path, {
    method,
    headers: { Origin: 'http://127.0.0.1:4173', 'X-CSRF-Token': csrf },
    data: body,
  });
  expect(response.ok()).toBe(true);
  return response.status() === 204 ? undefined : (await response.json()).data;
}
async function invite(
  owner: Page,
  member: Page,
  handle: string,
  url: string,
  fromFriends = false,
) {
  if (fromFriends) {
    await expect(
      owner.getByRole('heading', { name: '동료 목록에서 초대', exact: true }),
    ).toBeVisible();
    await expect(
      owner.getByRole('button', { name: '동료 목록 새로고침', exact: true }),
    ).toBeVisible();
    await owner
      .getByRole('region', { name: '동료 목록에서 초대' })
      .screenshot({ path: '.artifact-build/colleague-invite-preview.png' });
    await owner
      .getByRole('button', { name: `${handle} 초대하기`, exact: true })
      .click();
    await expect(
      owner.getByRole('button', {
        name: `${handle} 초대 대기 중`,
        exact: true,
      }),
    ).toBeDisabled();
  } else {
    await owner.getByLabel('초대할 아이디').fill(handle);
    await owner
      .getByRole('button', { name: '프로젝트 초대', exact: true })
      .click();
  }
  await member.goto('/app/people');
  await Promise.all([
    member.waitForResponse(
      (response) =>
        response.url().includes('/api/social/invitations/') &&
        response.request().method() === 'PATCH' &&
        response.status() === 200,
    ),
    member.getByRole('button', { name: '프로젝트 참여', exact: true }).click(),
  ]);
  await member.goto(url);
  await expect(
    member.getByRole('heading', { name: 'PM 협업 프로젝트', exact: true }),
  ).toBeVisible();
}

test('PM 승인·담당 스티커·개인 메모·동료 메시지·종료 평가', async ({
  page,
  browser,
}, info) => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const owner = `pm_${suffix}`;
  const member = `crew_${suffix}`;
  await signup(page, owner);
  const context = await browser.newContext({
    viewport: page.viewportSize() ?? { width: 1280, height: 900 },
  });
  const guest = await context.newPage();
  try {
    await signup(guest, member);
    await page.goto('/app/people');
    await page.getByLabel('검색할 아이디').fill(member);
    await page
      .getByRole('button', { name: '아이디 검색', exact: true })
      .click();
    await page.getByRole('button', { name: '동료 요청', exact: true }).click();
    await guest.goto('/app/people');
    await guest.getByRole('button', { name: '동료 수락', exact: true }).click();
    await createProject(page, 'PM 협업 프로젝트');
    const url = page.url();
    const base = '/api/projects/' + url.split('/').at(-1);
    await invite(page, guest, member, url, true);
    await page.goto('/app/projects');
    await page
      .getByRole('button', { name: '개인 메모 추가', exact: true })
      .click();
    await page
      .getByLabel('PM 협업 프로젝트 개인 메모')
      .fill('내 역할은 화면과 발표');
    await page.getByRole('button', { name: '메모 저장', exact: true }).click();
    await expect(
      page.getByText('내 역할은 화면과 발표', { exact: true }),
    ).toBeVisible();
    await guest.goto('/app/projects');
    await expect(
      guest.getByText('내 역할은 화면과 발표', { exact: true }),
    ).toHaveCount(0);
    let current = (await (await page.request.get(base)).json()).data;
    current = await mutate(page, base + '/tasks', {
      expectedVersion: current.version,
      title: '기능 구현',
      parentId: null,
      weight: 3,
    });
    const mainId = current.tasks[0].id;
    current = await mutate(page, base + '/tasks', {
      expectedVersion: current.version,
      title: '화면 완성',
      parentId: mainId,
      weight: 2,
    });
    await page.goto(url);
    await expect(
      page.getByText('난이도 2 · 하위 최고값 자동', { exact: true }),
    ).toBeVisible();
    const pmId = current.pmId;
    await page
      .getByLabel('화면 완성 담당자 지정', { exact: true })
      .selectOption(pmId);
    await guest.goto(url);
    const guestTask = guest.locator('.task-row').filter({
      has: guest.getByRole('heading', { name: '화면 완성', exact: true }),
    });
    await expect(
      guestTask.getByRole('button', { name: '담당 요청', exact: true }),
    ).toBeDisabled();
    await page
      .getByLabel('화면 완성 담당자 지정', { exact: true })
      .selectOption('');
    await guest.reload();
    await guestTask
      .getByRole('button', { name: '담당 요청', exact: true })
      .click();
    await expect(
      guestTask.getByRole('button', { name: 'PM 검토 대기', exact: true }),
    ).toBeDisabled();
    await page.reload();
    await page.getByRole('button', { name: '요청 수락', exact: true }).click();
    await guest.reload();
    await expect(
      guestTask.getByText(`담당 · ${member}`, { exact: true }),
    ).toBeVisible();
    await guest
      .getByLabel('화면 완성 상태', { exact: true })
      .selectOption('DONE');
    await expect(
      guest.getByRole('heading', { name: '검토 대기 1건', exact: true }),
    ).toBeVisible();
    expect(
      (await (await guest.request.get(base)).json()).data.tasks.find(
        (task: { title: string }) => task.title === '화면 완성',
      ).status,
    ).toBe('TODO');
    await page.reload();
    await accessible(page);
    if (info.project.name === 'desktop-light')
      await page.screenshot({
        path: 'team-pm-approvals.jpg',
        type: 'jpeg',
        fullPage: true,
      });
    await page.getByRole('button', { name: '요청 수락', exact: true }).click();
    await guest.reload();
    await expect(
      guest.getByLabel('화면 완성 상태', { exact: true }),
    ).toHaveValue('DONE');
    await guest
      .getByRole('button', { name: '화면 완성 편집', exact: true })
      .click();
    await guest
      .getByLabel('작업 이름', { exact: true })
      .fill('완료 작업 수정 요청');
    await guest.getByRole('button', { name: '작업 저장', exact: true }).click();
    await expect(
      guest.getByRole('heading', { name: '검토 대기 1건', exact: true }),
    ).toBeVisible();
    await expect(
      guest.getByRole('heading', { name: '화면 완성', exact: true }),
    ).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: '요청 거절', exact: true }).click();
    await page
      .getByRole('button', { name: '프로젝트 종료·동료 평가', exact: true })
      .click();
    await expect(
      page.getByRole('button', {
        name: '종료 확정하고 동료 평가',
        exact: true,
      }),
    ).toBeDisabled();
    await page
      .getByRole('checkbox', {
        name: '종료 후 변경할 수 없음을 확인했습니다.',
        exact: true,
      })
      .check();
    await page
      .getByRole('button', { name: '종료 확정하고 동료 평가', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: '종료 및 동료 평가', exact: true }),
    ).toBeVisible();
    const form = page.locator('.peer-review');
    await expect(form.getByRole('slider')).toHaveCount(6);
    for (const slider of await form.getByRole('slider').all())
      await slider.press('End');
    await accessible(page);
    if (info.project.name === 'desktop-light')
      await page.screenshot({
        path: 'team-peer-review.jpg',
        type: 'jpeg',
        fullPage: true,
      });
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: '평가 제출', exact: true }).click();
    await expect(
      page.getByText(`${member} · 평가 제출 완료`, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: `${member} 배터리 평가 없음 안내`,
        exact: true,
      }),
    ).toBeVisible();
    await guest.reload();
    await expect(
      guest.getByLabel('화면 완성 상태', { exact: true }),
    ).toBeDisabled();
    await expect(
      guest.getByRole('button', { name: '화면 완성 편집', exact: true }),
    ).toHaveCount(0);
    const guestForm = guest.locator('.peer-review');
    await expect(guestForm.getByRole('slider')).toHaveCount(6);
    await guestForm.getByRole('checkbox').check();
    await guestForm
      .getByRole('button', { name: '평가 제출', exact: true })
      .click();
    await expect(guestForm).toHaveCount(0);
    await page.goto('/app/people');
    await expect(
      page.getByRole('button', {
        name: `${member} 배터리 100% 안내`,
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole('button', { name: '메시지', exact: true }).click();
    await page
      .getByLabel('메시지', { exact: true })
      .fill('화면 작업 확인했습니다. 수고하셨습니다!');
    await page
      .getByRole('button', { name: '메시지 보내기', exact: true })
      .click();
    await expect(
      page
        .getByRole('log')
        .getByText('화면 작업 확인했습니다. 수고하셨습니다!', { exact: true }),
    ).toBeVisible();
    await accessible(page);
    if (info.project.name === 'desktop-light')
      await page.screenshot({
        path: 'team-colleague-message.jpg',
        type: 'jpeg',
        fullPage: true,
      });
    await guest.goto('/app/people');
    await guest.getByRole('button', { name: '메시지', exact: true }).click();
    await expect(
      guest
        .getByRole('log')
        .getByText('화면 작업 확인했습니다. 수고하셨습니다!', { exact: true }),
    ).toBeVisible();
    await guest.goto('/app/settings');
    const battery = guest.locator('.social-panel').filter({
      has: guest.getByRole('heading', {
        name: '나의 협업 배터리',
        exact: true,
      }),
    });
    await expect(battery).toContainText('100%');
    await expect(battery).toContainText('평가한 동료 1명');
    await expect(battery).toContainText('받은 평가 1건');
    await accessible(guest);
    if (info.project.name === 'desktop-light')
      await guest.screenshot({
        path: 'account-battery.jpg',
        type: 'jpeg',
        fullPage: true,
      });
  } finally {
    await context.close();
  }
});

test('PM 권한 양도·팀원 추방과 접근 해제', async ({ page, browser }) => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const owner = `lead_${suffix}`;
  const member = `next_${suffix}`;
  await signup(page, owner);
  const context = await browser.newContext({
    viewport: page.viewportSize() ?? { width: 1280, height: 900 },
  });
  const guest = await context.newPage();
  try {
    await signup(guest, member);
    await createProject(page, 'PM 협업 프로젝트');
    const url = page.url();
    await invite(page, guest, member, url);
    await page.reload();
    await page
      .getByRole('button', { name: `${member}에게 PM 양도`, exact: true })
      .click();
    await page
      .getByRole('button', { name: '확인하고 양도', exact: true })
      .click();
    await expect(
      page.getByRole('button', {
        name: '프로젝트 종료·동료 평가',
        exact: true,
      }),
    ).toHaveCount(0);
    await guest.reload();
    await guest
      .getByRole('button', { name: `${owner} 추방`, exact: true })
      .click();
    await guest
      .getByRole('button', { name: '확인하고 추방', exact: true })
      .click();
    await expect(
      guest.getByRole('button', { name: `${owner} 추방`, exact: true }),
    ).toHaveCount(0);
    await accessible(guest);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: '불러오지 못했습니다.', exact: true }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
