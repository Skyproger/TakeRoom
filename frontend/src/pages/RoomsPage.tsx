import { useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import type { Office, RoomSummary } from '../api/types';
import { OfficePicker } from '../components/rooms/OfficePicker';
import { RoomCard } from '../components/rooms/RoomCard';
import { RoomFilters } from '../components/rooms/RoomFilters';
import { EmptyState, ErrorState, LoadingSkeleton } from '../components/ui/States';
import { useFetch } from '../hooks/useFetch';
import { useRealtimeEvent } from '../hooks/useRealtimeEvent';
import {
  buildDefaultSlot,
  CAPACITY_OPTIONS,
  clampSlotDuration,
  slotFromSearchParams,
  slotToInterval,
  type FilterSlot,
} from '../lib/bookingSlots';
import { selectOffice } from '../store/appSlice';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import {
  selectAppError,
  selectAppStatus,
  selectOffices,
  selectSelectedOfficeId,
} from '../store/selectors';

export function RoomsPage() {
  const reconnectVersion = useAppSelector((state) => state.realtime.reconnectVersion);
  const offices = useAppSelector(selectOffices);
  const storedOfficeId = useAppSelector(selectSelectedOfficeId);
  const appStatus = useAppSelector(selectAppStatus);
  const appError = useAppSelector(selectAppError);
  const dispatch = useAppDispatch();

  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const officeId = searchParams.get('officeId') ?? storedOfficeId;
  const selectedOffice =
    offices.find((office) => office.id === officeId) ?? (offices.length === 1 ? offices[0] : null);
  const timezone = selectedOffice?.timezone ?? 'Europe/Moscow';
  const fallbackSlot = useMemo(() => buildDefaultSlot(timezone), [timezone]);
  const slot = slotFromSearchParams(searchParams) ?? fallbackSlot;
  const capacity = Number(searchParams.get('capacity'));
  const minCapacity = CAPACITY_OPTIONS.includes(capacity) ? capacity : null;

  function updateFilters(office: Office | null, nextSlot: FilterSlot, nextCapacity: number | null) {
    const next = new URLSearchParams(searchParams);
    if (office) next.set('officeId', office.id);
    next.set('date', nextSlot.isoDate);
    next.set('start', nextSlot.startTime);
    next.set('duration', String(nextSlot.durationMinutes));
    if (nextCapacity === null) next.delete('capacity');
    else next.set('capacity', String(nextCapacity));
    if (next.toString() !== searchParams.toString()) setSearchParams(next);
  }

  const interval = selectedOffice ? slotToInterval(slot, timezone) : null;
  const from = interval?.startsAt.toISOString();
  const to = interval?.endsAt.toISOString();
  const roomQueryOffice = selectedOffice?.id;
  const queryKey = JSON.stringify([roomQueryOffice, from, to, minCapacity]);

  const fetchRooms = useCallback(
    async (signal: AbortSignal) => {
      if (!roomQueryOffice || !from || !to) return { items: [], queryKey };
      const response = await api.listRooms(
        { officeId: roomQueryOffice, minCapacity: minCapacity ?? undefined, from, to },
        signal,
      );
      return { ...response, queryKey };
    },
    [roomQueryOffice, from, to, minCapacity, queryKey],
  );

  const {
    data: roomsResponse,
    loading: roomsLoading,
    error: roomsError,
    refetch,
  } = useFetch(fetchRooms, [queryKey, reconnectVersion], {
    enabled: Boolean(interval),
    keepPreviousData: true,
  });
  const currentRooms = roomsResponse?.queryKey === queryKey ? roomsResponse.items : null;

  useRealtimeEvent(
    useCallback(
      (event) => {
        if (!selectedOffice) return;
        if (
          event.type === 'room.availability_changed' ||
          event.type === 'booking.rescheduled' ||
          event.type === 'data.reset'
        ) {
          refetch();
        }
      },
      [refetch, selectedOffice],
    ),
  );

  if (appStatus === 'loading' || appStatus === 'idle') {
    return (
      <div className="flex flex-col gap-4">
        <LoadingSkeleton className="h-8 w-64" />
        <LoadingSkeleton className="h-24 w-full" />
        <div className="room-list">
          {[0, 1, 2, 3].map((idx) => (
            <LoadingSkeleton key={idx} className="h-24 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (appStatus === 'error') {
    return (
      <ErrorState
        title="Не удалось загрузить офисы"
        description={appError ?? 'Неизвестная ошибка'}
        onRetry={() => window.location.reload()}
      />
    );
  }

  const handleBook = (room: RoomSummary) => {
    const params = new URLSearchParams({
      compose: '1',
      date: slot.isoDate,
      start: slot.startTime,
      duration: String(slot.durationMinutes),
    });
    navigate(`/rooms/${encodeURIComponent(room.id)}?${params}`);
  };

  return (
    <div className="rooms-page">
      <header className="page-heading">
        <h1>Переговорные</h1>
        <OfficePicker
          offices={offices}
          selectedOffice={selectedOffice}
          onSelect={(office) => {
            dispatch(selectOffice(office.id));
            updateFilters(
              office,
              slotFromSearchParams(searchParams) ?? buildDefaultSlot(office.timezone),
              minCapacity,
            );
          }}
        />
      </header>

      <section className="filter-bar">
        <RoomFilters
          timezone={selectedOffice?.timezone ?? 'Europe/Moscow'}
          disabled={!selectedOffice}
          isoDate={slot.isoDate}
          startTime={slot.startTime}
          durationMinutes={slot.durationMinutes}
          minCapacity={minCapacity}
          onDateChange={(isoDate) =>
            updateFilters(selectedOffice, { ...slot, isoDate }, minCapacity)
          }
          onStartTimeChange={(startTime) =>
            updateFilters(selectedOffice, clampSlotDuration({ ...slot, startTime }), minCapacity)
          }
          onDurationChange={(durationMinutes) =>
            updateFilters(selectedOffice, { ...slot, durationMinutes }, minCapacity)
          }
          onCapacityChange={(value) => updateFilters(selectedOffice, slot, value)}
        />
      </section>

      <RoomsContent
        selectedOffice={selectedOffice}
        rooms={currentRooms ?? []}
        loading={roomsLoading || (!roomsError && currentRooms === null)}
        error={roomsError}
        filterEnabled={Boolean(selectedOffice)}
        onRetry={refetch}
        onBook={handleBook}
      />
    </div>
  );
}

interface RoomsContentProps {
  selectedOffice: Office | null;
  rooms: RoomSummary[];
  loading: boolean;
  error: Error | null;
  filterEnabled: boolean;
  onRetry: () => void;
  onBook: (room: RoomSummary) => void;
}

function RoomsContent({
  selectedOffice,
  rooms,
  loading,
  error,
  filterEnabled,
  onRetry,
  onBook,
}: RoomsContentProps) {
  if (!selectedOffice) {
    return (
      <EmptyState
        title="Выберите офис"
        description={'Для просмотра доступных переговорных сначала выберите офис\nиз списка выше'}
      />
    );
  }

  if (loading && rooms.length === 0) {
    return (
      <div className="room-list">
        {[0, 1, 2, 3, 4, 5].map((idx) => (
          <LoadingSkeleton key={idx} className="h-24 w-full" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="Не удалось загрузить переговорные"
        description={error.message}
        onRetry={onRetry}
      />
    );
  }

  if (rooms.length === 0) {
    return (
      <EmptyState
        title="В этом офисе нет переговорных"
        description="Попробуйте выбрать другой офис или изменить фильтры."
      />
    );
  }

  return (
    <section>
      <h2 className="list-heading">Переговорные в этом офисе</h2>
      <div className="room-list">
        {rooms.map((room) => (
          <RoomCard
            key={room.id}
            room={room}
            timezone={selectedOffice.timezone}
            filterEnabled={filterEnabled}
            onBook={onBook}
          />
        ))}
      </div>
    </section>
  );
}
