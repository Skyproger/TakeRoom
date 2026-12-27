import { expect, test } from '@playwright/test';

const now = new Date('2026-08-18T09:00:00.000Z');
const roomPath = '/rooms/room-everest';

function bookingLink(date, start) {
  return `${roomPath}?${new URLSearchParams({ compose: '1', date, start, duration: '60' })}`;
}

async function createThroughForm(page, date, start, title) {
  await page.goto(bookingLink(date, start));
  const form = page.getByRole('dialog', { name: 'Новое бронирование' });
  await form.getByRole('textbox', { name: /Тема встречи/ }).fill(title);
  await form.getByRole('button', { name: 'Забронировать' }).click();
  await expect(page.getByText('Бронирование создано')).toBeVisible();
}

function rowFor(page, title) {
  return page.locator('article').filter({ hasText: title });
}

test.beforeEach(async ({ request, page }) => {
  const response = await request.post('/api/v1/test/reset');
  expect(response.status()).toBe(204);
  await page.clock.setFixedTime(now);
});

test('completes booking with the keyboard and cancels it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(bookingLink('2026-08-19', '13:00'));
  const form = page.getByRole('dialog', { name: 'Новое бронирование' });
  const titleField = form.getByRole('textbox', { name: /Тема встречи/ });
  await expect(titleField).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(titleField).toHaveAttribute('aria-invalid', 'true');
  await expect(titleField).toHaveAccessibleDescription('Обязательное поле');

  await page.keyboard.type('Keyboard booking');
  await page.keyboard.press('Tab');
  const date = form.getByRole('button', { name: /^Дата:/ });
  await expect(date).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(form.getByRole('button', { name: 'Следующий месяц' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form.getByRole('button', { name: 'Следующий месяц' })).toHaveCount(0);
  await expect(date).toBeFocused();
  await expect(titleField).toHaveValue('Keyboard booking');

  await titleField.press('Enter');
  await expect(page.getByText('Бронирование создано')).toBeVisible();
  await page.goto('/bookings');
  const created = rowFor(page, 'Keyboard booking');
  await created.getByRole('button', { name: 'Отменить' }).click();
  await page.getByRole('button', { name: 'Да, отменить' }).click();
  await expect(created).toHaveCount(0);
});

test('keeps the draft after a failed request and saves it on retry', async ({ page }) => {
  let attempts = 0;
  await page.route(/\/api\/v1\/bookings$/, async (route) => {
    if (route.request().method() === 'POST' && ++attempts === 1) {
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
  await page.goto(bookingLink('2026-08-19', '13:00'));
  const form = page.getByRole('dialog', { name: 'Новое бронирование' });
  const title = form.getByRole('textbox', { name: /Тема встречи/ });
  await title.fill('Сохранённый черновик');
  await form.getByRole('textbox', { name: 'Комментарий' }).fill('Сохранённый комментарий');
  const save = form.getByRole('button', { name: 'Забронировать' });
  await save.click();
  await expect(form.getByRole('alert')).toHaveText('Не удалось создать бронирование');
  await expect(title).toHaveValue('Сохранённый черновик');
  await expect(form.getByRole('textbox', { name: 'Комментарий' })).toHaveValue(
    'Сохранённый комментарий',
  );
  await save.click();
  await expect(page.getByText('Бронирование создано')).toBeVisible();
  expect(attempts).toBe(2);
});

test('retains the original slot on conflict, then reschedules in both tabs', async ({
  page,
  context,
  request,
}) => {
  const taken = await request.post('/api/v1/bookings', {
    data: {
      roomId: 'room-everest',
      title: 'Занятый интервал',
      startsAt: '2026-08-19T10:00:00.000Z',
      endsAt: '2026-08-19T11:00:00.000Z',
    },
  });
  expect(taken.status()).toBe(201);

  const other = await context.newPage();
  await other.clock.setFixedTime(now);
  await other.goto('/bookings');
  const originalTitle = 'Ежедневная встреча команды';
  await expect(rowFor(other, originalTitle)).toContainText('15:00');
  await expect(other.getByText('Подключение…')).toHaveCount(0);

  await page.goto('/bookings');
  const booking = rowFor(page, originalTitle);
  await booking.getByRole('button', { name: 'Перенести' }).click();
  const form = page.getByRole('dialog', { name: 'Перенос бронирования' });
  await form.getByRole('button', { name: 'Время начала: 15:00' }).click();
  await form.getByRole('button', { name: '13:00' }).click();
  await form.getByRole('button', { name: 'Сохранить перенос' }).click();
  await expect(page.getByText(/Исходная бронь сохранена/)).toBeVisible();
  await expect(booking).toContainText('15:00');

  await page.getByRole('button', { name: 'Выбрать другое время' }).click();
  await expect(form.getByRole('button', { name: 'Время начала: 13:00' })).toBeVisible();
  await form.getByRole('button', { name: 'Время начала: 13:00' }).click();
  await form.getByRole('button', { name: '14:00', exact: true }).click();
  await form.getByRole('button', { name: 'Сохранить перенос' }).click();
  await expect(page.getByText('Бронирование перенесено')).toBeVisible();
  await expect(booking).toContainText('14:00');
  await expect(rowFor(other, originalTitle)).toContainText('14:00');
});

test('refreshes missed bookings after reconnecting to the real WebSocket', async ({
  page,
  context,
}) => {
  let socket;
  let disconnected = false;
  await page.routeWebSocket('**/api/v1/ws', (route) => {
    if (disconnected) {
      route.close();
      return;
    }
    socket = route;
    route.connectToServer();
  });

  await page.goto(roomPath);
  await expect(page.getByText('Расписание')).toBeVisible();
  await expect.poll(() => Boolean(socket)).toBe(true);
  await expect(page.getByText('Подключение…')).toHaveCount(0);
  disconnected = true;
  socket.close();
  await expect(page.getByText('Нет соединения')).toBeVisible();

  const other = await context.newPage();
  await other.clock.setFixedTime(now);
  const title = 'Изменение при обрыве связи';
  await createThroughForm(other, '2026-08-18', '14:00', title);
  await expect(page.getByText(title)).toHaveCount(0);

  disconnected = false;
  await expect(page.getByText(title)).toBeVisible({ timeout: 15_000 });
});

test('restores URL filters and avoids showing stale rooms during a quick office switch', async ({
  page,
}) => {
  let release;
  const delayed = new Promise((resolve) => {
    release = resolve;
  });
  let delayMoscow = false;
  await page.route(
    (url) => url.pathname === '/api/v1/rooms',
    async (route) => {
      if (
        delayMoscow &&
        new URL(route.request().url()).searchParams.get('officeId') === 'office-moscow'
      ) {
        await delayed;
      }
      await route.continue().catch(() => undefined);
    },
  );

  await page.goto(
    '/rooms?officeId=office-saint-petersburg&date=2026-08-19&start=13%3A00&duration=45&capacity=4',
  );
  await expect(page.getByRole('button', { name: 'Офис Санкт-Петербург' })).toBeVisible();
  await expect(page.getByRole('button', { name: '13:00' })).toBeVisible();
  await expect(page.getByRole('button', { name: '45 мин' })).toBeVisible();
  await expect(page.getByText('Нева', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Нева', { exact: true })).toBeVisible();

  delayMoscow = true;
  await page.getByRole('button', { name: 'Офис Санкт-Петербург' }).click();
  await page.getByRole('option', { name: /Офис Москва/ }).click();
  await expect(page.getByText('Нева', { exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText('Нева', { exact: true })).toBeVisible();
  release();
  await expect(page).toHaveURL(/officeId=office-saint-petersburg.*capacity=4/);
  await expect(page.getByText('Эверест', { exact: true })).toHaveCount(0);
});
