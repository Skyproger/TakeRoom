import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import type { Booking, RealtimeEvent } from '../api/types';
import { booking, deferred, NOW, renderApp } from './fixtures';

const realtime = vi.hoisted(() => ({ listeners: new Set<(event: RealtimeEvent) => void>() }));
vi.mock('../store/realtimeClient', () => ({
  getRealtimeClient: () => ({
    subscribe(listener: (event: RealtimeEvent) => void) {
      realtime.listeners.add(listener);
      return () => realtime.listeners.delete(listener);
    },
  }),
}));

let upcoming: Booking[];
const past = booking({
  id: 'past-booking', title: 'Уже прошедшая встреча',
  startsAt: '2026-11-19T12:00:00.000Z', endsAt: '2026-11-19T13:00:00.000Z',
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  upcoming = [booking(), booking({ id: 'booking-2', title: 'Вторая встреча' })];
  vi.spyOn(api, 'listMyBookings').mockImplementation(async (params = {}) => ({
    items: params.scope === 'past' ? [past] : [...upcoming],
  }));
  vi.spyOn(api, 'cancelBooking').mockImplementation(async (id) => {
    upcoming = upcoming.filter((item) => item.id !== id);
  });
});

afterEach(() => {
  cleanup();
  realtime.listeners.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Список моих бронирований: согласованность и медленная сеть', () => {
  it('FE-06a: отмена обновляет и список, и счётчик предстоящих', async () => {
    const user = userEvent.setup();
    renderApp('/bookings');
    await screen.findByRole('button', { name: 'Предстоящие (2)' });
    await user.click(screen.getAllByRole('button', { name: 'Отменить' })[0]);
    await user.click(screen.getByRole('button', { name: 'Да, отменить' }));
    await waitFor(() => expect(screen.queryByText('Планирование', { selector: 'h3' })).not.toBeInTheDocument());
    expect(screen.getByText('Вторая встреча', { selector: 'h3' })).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Предстоящие (1)' })).toBeInTheDocument();
  });

  it('FE-06b: бронь из другой вкладки обновляет список и счётчик через WS', async () => {
    renderApp('/bookings');
    await screen.findByRole('button', { name: 'Предстоящие (2)' });
    const created = booking({ id: 'booking-3', title: 'Создано в другой вкладке' });
    upcoming = [...upcoming, created];
    act(() => {
      for (const listener of realtime.listeners) {
        listener({ type: 'booking.created', occurredAt: NOW, data: { booking: created } });
      }
    });
    await screen.findByText(created.title, { selector: 'h3' });

    expect(screen.getByRole('button', { name: 'Предстоящие (3)' })).toBeInTheDocument();
  });

  it('FE-06: событие отмены обновляет счётчик, даже когда открыты прошедшие', async () => {
    const user = userEvent.setup();
    renderApp('/bookings');
    await screen.findByRole('button', { name: 'Предстоящие (2)' });
    await user.click(screen.getByRole('button', { name: 'Прошедшие' }));
    await screen.findByText(past.title, { selector: 'h3' });
    const cancelled = upcoming[0];
    upcoming = upcoming.slice(1);
    act(() => {
      for (const listener of realtime.listeners) {
        listener({ type: 'booking.cancelled', occurredAt: NOW, data: { booking: cancelled } });
      }
    });
    await screen.findByRole('button', { name: 'Предстоящие (1)' });
    expect(screen.getByText(past.title, { selector: 'h3' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отменить' })).not.toBeInTheDocument();
  });

  it('FE-07: прошедшая бронь не получает кнопку отмены, пока загружается другая вкладка', async () => {
    const user = userEvent.setup();
    renderApp('/bookings');
    await screen.findByRole('button', { name: 'Предстоящие (2)' });
    await user.click(screen.getByRole('button', { name: 'Прошедшие' }));
    await screen.findByText(past.title, { selector: 'h3' });
    expect(screen.queryByRole('button', { name: 'Отменить' })).not.toBeInTheDocument();
    const pending = deferred<{ items: Booking[] }>();
    vi.mocked(api.listMyBookings).mockReturnValueOnce(pending.promise);
    await user.click(screen.getByRole('button', { name: 'Предстоящие (2)' }));

    // Проверяем именно промежуточное состояние до ответа API.
    expect.soft(screen.queryByRole('button', { name: 'Отменить' })).not.toBeInTheDocument();
    expect(api.cancelBooking).not.toHaveBeenCalled();
    await act(async () => { pending.resolve({ items: upcoming }); });
    expect(await screen.findAllByRole('button', { name: 'Отменить' })).toHaveLength(2);
  });
});
