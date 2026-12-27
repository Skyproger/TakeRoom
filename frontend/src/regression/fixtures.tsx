import { configureStore } from '@reduxjs/toolkit';
import { render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import type { Booking, Office, RoomSummary, User } from '../api/types';
import appReducer from '../store/appSlice';
import realtimeReducer from '../store/realtimeSlice';

export const NOW = '2026-11-20T06:07:00.000Z'; // 09:07 в офисе
export const office: Office = {
  id: 'office-1', name: 'Офис Москва', address: 'ул. Лесная, 7', timezone: 'Europe/Moscow',
};
export const currentUser: User = {
  id: 'user-1', login: 'tester', displayName: 'Тестировщик',
  email: 'tester@example.com', avatarUrl: null, initials: 'ТТ',
};
export const room: RoomSummary = {
  id: 'room-1', officeId: office.id, name: 'Эверест', floor: 4,
  capacity: 12, features: [], office, available: true,
};

export function booking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: 'booking-1', roomId: room.id, userId: currentUser.id,
    title: 'Планирование', comment: null,
    startsAt: '2026-11-21T12:00:00.000Z', endsAt: '2026-11-21T13:00:00.000Z',
    createdAt: NOW, room, office, owner: currentUser, ...overrides,
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

// Настоящие страницы, формы, роутер, Redux и useFetch. Подменяются только API и WS.
export function renderApp(path: string) {
  const store = configureStore({
    reducer: { app: appReducer, realtime: realtimeReducer },
    preloadedState: {
      app: {
        currentUser, offices: [office], selectedOfficeId: office.id,
        status: 'ready' as const, error: null,
      },
      realtime: { status: 'open' as const, hasConnected: true, reconnectVersion: 0 },
    },
  });
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
}
