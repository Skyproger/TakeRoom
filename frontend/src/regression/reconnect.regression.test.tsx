import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { api } from '../api/client';
import { currentUser, NOW, office, room } from './fixtures';
import { getRealtimeClient } from '../store/realtimeClient';

// Только транспорт подменён. Клиент WS, singleton, мостик Redux и страницы настоящие.
class TestWebSocket extends EventTarget {
  static instances: TestWebSocket[] = [];
  constructor(readonly url: string) {
    super();
    TestWebSocket.instances.push(this);
  }
  open() { this.dispatchEvent(new Event('open')); }
  close() { this.dispatchEvent(new Event('close')); }
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
  }
}

afterEach(() => {
  cleanup();
  getRealtimeClient().close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  TestWebSocket.instances = [];
});

it('FE-05: reconnect перечитывает доступность, изменившуюся за время обрыва связи', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  vi.stubGlobal('WebSocket', TestWebSocket);
  localStorage.setItem('bookroom.selectedOfficeId', office.id);
  let available = true;
  vi.spyOn(api, 'getMe').mockResolvedValue(currentUser);
  vi.spyOn(api, 'listOffices').mockResolvedValue({ items: [office] });
  vi.spyOn(api, 'listRooms').mockImplementation(async () => ({ items: [{ ...room, available }] }));

  // Импорт после подготовки транспорта запускает реальную первичную загрузку и WS.
  const { store } = await import('../store');
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/rooms']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
  act(() => { TestWebSocket.instances[0].open(); });
  expect(await screen.findByRole('button', { name: 'Забронировать' })).toBeEnabled();
  const requestsBeforeDisconnect = vi.mocked(api.listRooms).mock.calls.length;

  // Ни booking.created, ни data.reset за время обрыва клиенту не доставляются.
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(NOW));
  act(() => { TestWebSocket.instances[0].close(); });
  available = false;
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(TestWebSocket.instances).toHaveLength(2);
  await act(async () => { TestWebSocket.instances[1].open(); });
  const requestsAfterReconnect = vi.mocked(api.listRooms).mock.calls.length;
  const disabledAfterReconnect = screen.getByRole<HTMLButtonElement>('button', { name: 'Забронировать' }).disabled;
  vi.useRealTimers();

  // Контроль: обычное событие по восстановленному каналу доходит и обновляет UI.
  act(() => {
    TestWebSocket.instances[1].message({
      type: 'room.availability_changed', occurredAt: NOW,
      data: { roomId: room.id, officeId: office.id, available: false },
    });
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Забронировать' })).toBeDisabled());

  expect.soft(requestsAfterReconnect).toBeGreaterThan(requestsBeforeDisconnect);
  expect.soft(disabledAfterReconnect).toBe(true);
});
