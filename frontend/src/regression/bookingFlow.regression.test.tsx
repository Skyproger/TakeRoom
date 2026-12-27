import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { ApiError } from '../api/errors';
import type { Booking } from '../api/types';
import { booking, deferred, NOW, renderApp, room } from './fixtures';

// WS молчит: REST-поведение не должно случайно исправляться входящим событием.
vi.mock('../store/realtimeClient', () => ({
  getRealtimeClient: () => ({ subscribe: () => () => {} }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  vi.spyOn(api, 'listRooms').mockResolvedValue({ items: [room] });
  vi.spyOn(api, 'getRoom').mockResolvedValue(room);
  vi.spyOn(api, 'getRoomSchedule').mockResolvedValue({ items: [] });
  vi.spyOn(api, 'createBooking').mockResolvedValue(booking());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function openBookingForm() {
  renderApp(`/rooms/${room.id}`);
  await userEvent.click(await screen.findByRole('button', { name: 'Забронировать комнату' }));
  return screen.getByRole('dialog', { name: 'Новое бронирование' });
}

describe('Проверки бронирования через настоящий интерфейс', () => {
  it('FE-01: переносит дату, начало и длительность из поиска в форму', async () => {
    const user = userEvent.setup();
    renderApp('/rooms');
    await screen.findByText(room.name);
    await user.click(screen.getByRole('button', { name: '20 Ноября, Пт' }));
    await user.click(screen.getByRole('button', { name: '21' }));
    await user.click(screen.getByRole('button', { name: '09:15' }));
    await user.click(screen.getByRole('button', { name: '15:00' }));
    await user.click(screen.getByRole('button', { name: '1 час' }));
    await user.click(screen.getByRole('button', { name: '1 час 30 мин' }));
    await waitFor(() => expect(api.listRooms).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: '2026-11-21T12:00:00.000Z', to: '2026-11-21T13:30:00.000Z' }),
      expect.any(AbortSignal),
    ));
    await user.click(screen.getByRole('button', { name: 'Забронировать' }));
    const dialog = await screen.findByRole('dialog', { name: 'Новое бронирование' });

    expect.soft(within(dialog).queryByRole('button', { name: 'Дата: 21 Ноября, Сб' })).toBeInTheDocument();
    expect.soft(within(dialog).queryByRole('button', { name: 'Время начала: 15:00' })).toBeInTheDocument();
    expect.soft(within(dialog).queryByRole('button', { name: 'Продолжительность: 1 час 30 мин (до 16:30)' })).toBeInTheDocument();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Выбранный интервал');
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    expect(api.createBooking).toHaveBeenCalledWith(expect.objectContaining({
      startsAt: '2026-11-21T12:00:00.000Z', endsAt: '2026-11-21T13:30:00.000Z',
    }));
  });

  it('FE-01: прямая ссылка восстанавливает слот и открывает расписание выбранного дня', async () => {
    renderApp(`/rooms/${room.id}?compose=1&date=2026-11-21&start=15%3A00&duration=90`);
    const dialog = await screen.findByRole('dialog', { name: 'Новое бронирование' });
    expect(within(dialog).getByRole('button', { name: 'Дата: 21 Ноября, Сб' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Время начала: 15:00' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Продолжительность: 1 час 30 мин (до 16:30)' })).toBeInTheDocument();
    await waitFor(() => expect(api.getRoomSchedule).toHaveBeenLastCalledWith(
      room.id,
      { from: '2026-11-20T21:00:00.000Z', to: '2026-11-21T21:00:00.000Z' },
      expect.any(AbortSignal),
    ));
  });

  it.each([
    ['несуществующая дата', 'date=2026-02-30&start=15%3A00&duration=90'],
    ['повреждённая дата', 'date=oops&start=15%3A00&duration=90'],
    ['время вне рабочих часов', 'date=2026-11-21&start=25%3A00&duration=90'],
    ['время вне шага 15 минут', 'date=2026-11-21&start=15%3A07&duration=90'],
    ['некорректная длительность', 'date=2026-11-21&start=15%3A00&duration=NaN'],
    ['интервал после закрытия', 'date=2026-11-21&start=19%3A45&duration=60'],
    ['неполный слот', 'date=2026-11-21'],
  ])('FE-01: %s в URL не ломает форму', async (_label, params) => {
    renderApp(`/rooms/${room.id}?compose=1&${params}`);
    const dialog = await screen.findByRole('dialog', { name: 'Новое бронирование' });
    expect(within(dialog).getByRole('button', { name: 'Дата: 20 Ноября, Пт' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Время начала: 09:15' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Продолжительность: 1 час (до 10:15)' })).toBeInTheDocument();
    expect(api.createBooking).not.toHaveBeenCalled();
  });

  it('FE-02a: показанные в фильтре 15 минут означают запрос 19:45–20:00', async () => {
    const user = userEvent.setup();
    renderApp('/rooms');
    await screen.findByText(room.name);
    await user.click(screen.getByRole('button', { name: '09:15' }));
    await user.click(screen.getByRole('button', { name: '19:45' }));
    expect(screen.getByRole('button', { name: '15 мин' })).toBeInTheDocument();

    expect(api.listRooms).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: '2026-11-20T16:45:00.000Z', to: '2026-11-20T17:00:00.000Z' }),
      expect.any(AbortSignal),
    );
  });

  it('FE-02b: изменение начала на 19:45 согласует пикер, предпросмотр и отправку', async () => {
    const user = userEvent.setup();
    const dialog = await openBookingForm();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Вечерняя встреча');
    await user.click(within(dialog).getByRole('button', { name: 'Время начала: 09:15' }));
    await user.click(within(dialog).getByRole('button', { name: '19:45' }));

    expect.soft(within(dialog).queryByRole('button', { name: 'Продолжительность: 15 мин (до 20:00)' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    expect(api.createBooking).toHaveBeenCalledWith(expect.objectContaining({
      startsAt: '2026-11-20T16:45:00.000Z', endsAt: '2026-11-20T17:00:00.000Z',
    }));
  });

  it.each([
    ['в 19:30', '2026-11-20T16:30:00.000Z', '20 Ноября, Пт', '19:45', '15 мин (до 20:00)', '2026-11-20T16:45:00.000Z', '2026-11-20T17:00:00.000Z'],
    ['после закрытия офиса', '2026-11-20T17:05:00.000Z', '21 Ноября, Сб', '09:00', '1 час (до 10:00)', '2026-11-21T06:00:00.000Z', '2026-11-21T07:00:00.000Z'],
  ])('FE-03: форма %s предлагает доступный по времени слот и отправляет его', async (_label, now, dateLabel, startLabel, durationLabel, startsAt, endsAt) => {
    vi.setSystemTime(new Date(now));
    const user = userEvent.setup();
    const dialog = await openBookingForm();
    expect(within(dialog).getByRole('button', { name: `Дата: ${dateLabel}` })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `Время начала: ${startLabel}` })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: `Продолжительность: ${durationLabel}` })).toBeInTheDocument();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Поздняя встреча');
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    expect(api.createBooking).toHaveBeenCalledWith(expect.objectContaining({ startsAt, endsAt }));
  });

  it('FE-08: ответ старого запроса не закрывает новую форму с черновиком', async () => {
    const user = userEvent.setup();
    const pending = deferred<Booking>();
    vi.mocked(api.createBooking).mockReturnValueOnce(pending.promise);
    const dialog = await openBookingForm();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Первая встреча');
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    expect(api.createBooking).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');

    // Блокировка закрытия на время отправки тоже защищает от этой гонки.
    if (screen.queryByRole('dialog', { name: 'Новое бронирование' })) {
      await act(async () => { pending.resolve(booking()); });
      expect(screen.getByText('Бронирование создано')).toBeInTheDocument();
      return;
    }

    await user.click(screen.getByRole('button', { name: 'Забронировать комнату' }));
    await user.type(screen.getByPlaceholderText('Укажите тему встречи'), 'Новый черновик');
    await act(async () => { pending.resolve(booking()); });

    expect(screen.getByRole('dialog', { name: 'Новое бронирование' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Укажите тему встречи')).toHaveValue('Новый черновик');
  });

  it('FE-08: во время отправки Escape, фон и повторный клик не закрывают форму и не дублируют запрос', async () => {
    const user = userEvent.setup();
    const pending = deferred<Booking>();
    vi.mocked(api.createBooking).mockReturnValueOnce(pending.promise);
    const dialog = await openBookingForm();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Отправляемая встреча');
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    await user.keyboard('{Escape}');
    // Фон не имеет отдельной роли: его DOM-узел — непосредственный родитель диалога.
    await user.click(dialog.parentElement!);
    expect(screen.getByRole('dialog', { name: 'Новое бронирование' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Укажите тему встречи')).toHaveValue('Отправляемая встреча');
    const savingButton = screen.getByRole('button', { name: 'Сохраняем…' });
    expect(savingButton).toBeDisabled();
    await user.click(savingButton);
    expect(api.createBooking).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(booking()); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Бронирование создано')).toBeInTheDocument();
  });

  it('FE-08: после ошибки сервера форма сохраняет ввод, разрешает повтор и закрытие', async () => {
    const user = userEvent.setup();
    vi.mocked(api.createBooking).mockRejectedValueOnce(new Error('Сеть недоступна'));
    const dialog = await openBookingForm();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Повторить позже');
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    await screen.findByText('Не удалось создать бронирование');
    expect(screen.getByPlaceholderText('Укажите тему встречи')).toHaveValue('Повторить позже');
    expect(screen.getByRole('button', { name: 'Забронировать' })).toBeEnabled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('FE-09: после 409 обновляет расписание даже без WebSocket', async () => {
    const user = userEvent.setup();
    const dialog = await openBookingForm();
    await waitFor(() => expect(api.getRoomSchedule).toHaveBeenCalled());
    const requestsBeforeConflict = vi.mocked(api.getRoomSchedule).mock.calls.length;
    vi.mocked(api.getRoomSchedule).mockResolvedValue({ items: [booking({
      userId: 'other-user', startsAt: '2026-11-20T06:15:00.000Z', endsAt: '2026-11-20T07:15:00.000Z',
    })] });
    vi.mocked(api.createBooking).mockRejectedValueOnce(new ApiError(409, {
      error: { code: 'BOOKING_CONFLICT', message: 'Время уже занято' },
    }));
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Конкурирующая встреча');
    await user.click(within(dialog).getByRole('button', { name: 'Забронировать' }));
    await screen.findByRole('dialog', { name: 'Конфликт бронирования' });

    await waitFor(() => expect(vi.mocked(api.getRoomSchedule).mock.calls.length).toBeGreaterThan(requestsBeforeConflict));
    expect(await screen.findByText('Занято')).toBeInTheDocument();
  });

  it('FE-10: Escape закрывает календарь, сохраняя форму и её поля', async () => {
    const user = userEvent.setup();
    const dialog = await openBookingForm();
    await user.type(within(dialog).getByPlaceholderText('Укажите тему встречи'), 'Важный черновик');
    await user.type(within(dialog).getByPlaceholderText('Дополнительная информация для участников встречи…'), 'Не терять');
    await user.click(within(dialog).getByRole('button', { name: 'Дата: 20 Ноября, Пт' }));
    expect(screen.getByRole('button', { name: 'Следующий месяц' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('button', { name: 'Следующий месяц' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Новое бронирование' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Укажите тему встречи')).toHaveValue('Важный черновик');
    expect(screen.getByPlaceholderText('Дополнительная информация для участников встречи…')).toHaveValue('Не терять');
  });
});
