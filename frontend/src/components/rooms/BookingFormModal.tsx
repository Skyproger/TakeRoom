import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { ApiError } from '../../api/errors';
import type { Booking, RoomSummary } from '../../api/types';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { AlertIcon, CalendarIcon, CheckIcon, ClockIcon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { DatePickerPopover } from './DatePickerPopover';
import { TimePickerPopover } from './TimePickerPopover';
import { DurationPicker } from './DurationPicker';
import {
  DEFAULT_DURATION_OPTIONS,
  buildDefaultSlot,
  clampSlotDuration,
  computeMaxIsoDate,
  computeMinIsoDate,
  isSlotInFuture,
  isSlotWithinAdvanceLimit,
  maxDurationForStart,
  slotToInterval,
  type FilterSlot,
} from '../../lib/bookingSlots';
import {
  MAX_ADVANCE_DAYS,
  formatDateShort,
  formatHm,
  minutesToLabel,
  partsFromIsoDate,
  partsFromMinutes,
} from '../../lib/datetime';

interface BookingFormModalProps {
  open: boolean;
  onClose: () => void;
  room: RoomSummary;
  timezone: string;
  initialSlot?: Partial<FilterSlot>;
  onCreated: (booking: Booking) => void;
  onConflict?: (isoDate: string) => void;
  bookingToReschedule?: Booking;
}

interface FormErrors {
  title?: string;
  date?: string;
  startTime?: string;
  duration?: string;
}

function toDateLabel(iso: string): string {
  const p = partsFromIsoDate(iso);
  const jsDate = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const weekday = (jsDate.getUTCDay() + 7) % 7;
  return formatDateShort({ ...p, weekday });
}

export function BookingFormModal({
  open,
  onClose,
  room,
  timezone,
  initialSlot,
  onCreated,
  onConflict,
  bookingToReschedule,
}: BookingFormModalProps) {
  const formId = useId();
  const requestPending = useRef(false);
  const isRescheduling = Boolean(bookingToReschedule);
  const initialTitle = bookingToReschedule?.title ?? '';
  const initialComment = bookingToReschedule?.comment ?? '';
  const initialDate = initialSlot?.isoDate;
  const initialStartTime = initialSlot?.startTime;
  const initialDuration = initialSlot?.durationMinutes;
  const [slot, setSlot] = useState<FilterSlot>(() => {
    const base = buildDefaultSlot(timezone);
    return clampSlotDuration({ ...base, ...initialSlot });
  });
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const closeForm = useCallback(() => {
    if (!requestPending.current) onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const base = buildDefaultSlot(timezone);
    setSlot(
      clampSlotDuration({
        isoDate: initialDate ?? base.isoDate,
        startTime: initialStartTime ?? base.startTime,
        durationMinutes: initialDuration ?? base.durationMinutes,
      }),
    );
    setTitle(initialTitle);
    setComment(initialComment);
    setErrors({});
    setConflict(null);
    setServerError(null);
    setTouched(false);
  }, [
    open,
    timezone,
    initialDate,
    initialStartTime,
    initialDuration,
    initialTitle,
    initialComment,
  ]);

  const maxDuration = maxDurationForStart(slot.startTime);
  const durationOptions = useMemo(
    () =>
      Array.from(
        new Set([...DEFAULT_DURATION_OPTIONS, ...(initialDuration ? [initialDuration] : [])]),
      )
        .filter((minutes) => minutes <= maxDuration)
        .sort((a, b) => a - b),
    [initialDuration, maxDuration],
  );

  const interval = useMemo(() => slotToInterval(slot, timezone), [slot, timezone]);

  const endLabel = formatHm(
    partsFromMinutes(parseTime(slot.startTime).minutes + slot.durationMinutes),
  );
  const previewLabel = (() => {
    const dateLabel = toDateLabel(slot.isoDate);
    const startLabel = slot.startTime;
    return `Бронирование на ${dateLabel}, ${startLabel} до ${endLabel} (${minutesToLabel(slot.durationMinutes)})`;
  })();

  const validate = (): FormErrors => {
    const nextErrors: FormErrors = {};
    if (!title.trim()) nextErrors.title = 'Обязательное поле';
    if (!isSlotWithinAdvanceLimit(slot, timezone)) {
      nextErrors.date = `Максимум ${MAX_ADVANCE_DAYS} дней вперёд`;
    }
    if (!isSlotInFuture(slot, timezone)) {
      nextErrors.startTime = 'Нельзя создать бронирование в прошлом';
    }
    if (slot.durationMinutes > maxDuration) {
      nextErrors.duration = 'Длительность выходит за рабочие часы';
    }
    return nextErrors;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (requestPending.current) return;
    setTouched(true);
    setConflict(null);
    setServerError(null);
    const next = validate();
    setErrors(next);
    const firstError = Object.keys(next)[0];
    if (firstError) {
      document.getElementById(`${formId}-${firstError}`)?.focus();
      return;
    }

    requestPending.current = true;
    setSubmitting(true);
    try {
      const times = {
        startsAt: interval.startsAt.toISOString(),
        endsAt: interval.endsAt.toISOString(),
      };
      const booking = bookingToReschedule
        ? await api.rescheduleBooking(bookingToReschedule.id, times)
        : await api.createBooking({
            roomId: room.id,
            title: title.trim(),
            comment: comment.trim() || null,
            ...times,
          });
      onCreated(booking);
    } catch (error) {
      if (error instanceof ApiError && error.isConflict) {
        setConflict(error.message);
        onConflict?.(slot.isoDate);
      } else if (error instanceof ApiError) {
        setServerError(error.message);
      } else {
        setServerError(
          isRescheduling ? 'Не удалось перенести бронирование' : 'Не удалось создать бронирование',
        );
      }
    } finally {
      requestPending.current = false;
      setSubmitting(false);
    }
  };

  const errorsToShow = touched ? errors : {};
  const inputAccessibility = (name: keyof FormErrors) => ({
    id: `${formId}-${name}`,
    'aria-invalid': Boolean(errorsToShow[name]),
    'aria-describedby': errorsToShow[name] ? `${formId}-${name}-error` : undefined,
  });
  const modalTitle = isRescheduling ? 'Перенос бронирования' : 'Новое бронирование';
  const minDate = computeMinIsoDate(timezone);
  const maxDate = computeMaxIsoDate(timezone);

  if (conflict) {
    return (
      <Modal
        key="conflict"
        open={open}
        onClose={closeForm}
        size="sm"
        ariaLabel="Конфликт бронирования"
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-danger-50 text-danger-500">
            <AlertIcon size={28} />
          </div>
          <h3 className="text-lg font-semibold text-ink-900">Время уже занято</h3>
          <p className="text-sm text-ink-500">
            {isRescheduling
              ? 'Исходная бронь сохранена. Выберите другой интервал.'
              : 'Выбранный интервал уже занят. Выберите другое время.'}
          </p>
          <Button block onClick={() => setConflict(null)}>
            Выбрать другое время
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      key="form"
      open={open}
      onClose={closeForm}
      title={modalTitle}
      ariaLabel={modalTitle}
      footer={
        <div className="flex justify-end gap-3">
          <Button variant="secondary" type="button" onClick={closeForm} disabled={submitting}>
            Отмена
          </Button>
          <Button type="submit" form={formId} disabled={submitting}>
            {submitting ? 'Сохраняем…' : isRescheduling ? 'Сохранить перенос' : 'Забронировать'}
          </Button>
        </div>
      }
    >
      <form id={formId} className="flex flex-col gap-4" onSubmit={submit} noValidate>
        <fieldset disabled={submitting} className="flex min-w-0 flex-col gap-4">
          <p className="text-sm text-ink-500">
            Переговорная: <span className="font-semibold text-brand-600">{room.name}</span>{' '}
            <span className="text-ink-500">
              ({room.office.name}, {room.floor} этаж)
            </span>
          </p>

          <Field
            label={
              <span>
                Тема встречи <span className="text-danger-600">*</span>
              </span>
            }
            htmlFor={`${formId}-title`}
            error={errorsToShow.title}
            errorId={`${formId}-title-error`}
          >
            <input
              className={inputClass(Boolean(errorsToShow.title))}
              {...inputAccessibility('title')}
              readOnly={isRescheduling}
              placeholder="Укажите тему встречи"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field
              label="Дата"
              htmlFor={`${formId}-date`}
              error={errorsToShow.date}
              errorId={`${formId}-date-error`}
            >
              <DatePickerPopover
                value={slot.isoDate}
                min={minDate}
                max={maxDate}
                onChange={(isoDate) => setSlot((current) => ({ ...current, isoDate }))}
                formatLabel={toDateLabel}
                renderTrigger={({ toggle, label, open }) => (
                  <button
                    type="button"
                    {...inputAccessibility('date')}
                    aria-label={`Дата: ${label}`}
                    aria-expanded={open}
                    className={triggerClass(Boolean(errorsToShow.date))}
                    onClick={toggle}
                  >
                    <CalendarIcon size={16} className="text-ink-400" />
                    <span className="flex-1 text-left">{label}</span>
                  </button>
                )}
              />
            </Field>
            <Field
              label="Время начала"
              htmlFor={`${formId}-startTime`}
              error={errorsToShow.startTime}
              errorId={`${formId}-startTime-error`}
            >
              <TimePickerPopover
                value={slot.startTime}
                onChange={(startTime) =>
                  setSlot((current) => clampSlotDuration({ ...current, startTime }))
                }
                renderTrigger={({ toggle, label, open }) => (
                  <button
                    type="button"
                    {...inputAccessibility('startTime')}
                    aria-label={`Время начала: ${label}`}
                    aria-expanded={open}
                    className={triggerClass(Boolean(errorsToShow.startTime))}
                    onClick={toggle}
                  >
                    <ClockIcon size={16} className="text-ink-400" />
                    <span className="flex-1 text-left">{label}</span>
                  </button>
                )}
              />
            </Field>
          </div>

          <Field
            label="Продолжительность"
            htmlFor={`${formId}-duration`}
            error={errorsToShow.duration}
            errorId={`${formId}-duration-error`}
          >
            <DurationPicker
              value={slot.durationMinutes}
              options={durationOptions}
              onChange={(durationMinutes) =>
                setSlot((current) => ({ ...current, durationMinutes }))
              }
              renderTrigger={({ toggle, label, open }) => (
                <button
                  type="button"
                  {...inputAccessibility('duration')}
                  aria-label={`Продолжительность: ${label} (до ${endLabel})`}
                  aria-expanded={open}
                  className={triggerClass(Boolean(errorsToShow.duration), true)}
                  onClick={toggle}
                >
                  <span className="flex-1 text-left">
                    {label} (до {endLabel})
                  </span>
                </button>
              )}
            />
          </Field>

          <Field label="Комментарий" htmlFor={`${formId}-comment`}>
            <textarea
              className={inputClass(false, 'min-h-[70px]')}
              id={`${formId}-comment`}
              readOnly={isRescheduling}
              placeholder="Дополнительная информация для участников встречи…"
              value={comment}
              maxLength={2000}
              onChange={(event) => setComment(event.target.value)}
            />
          </Field>

          <div className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-700">
            <span className="inline-flex items-center gap-2">
              <CheckIcon size={16} className="text-brand-500" />
              {previewLabel}
            </span>
          </div>

          {serverError && (
            <div role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-600">
              {serverError}
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

function inputClass(hasError: boolean, extra?: string): string {
  return [
    'w-full rounded-lg border px-3 py-2 text-sm text-ink-900 placeholder:text-ink-400',
    'focus:outline-none focus:ring-2 focus:ring-brand-400/40 focus:border-brand-400',
    hasError ? 'border-danger-500 bg-danger-50/40' : 'border-ink-200 bg-white hover:border-ink-300',
    extra ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}

function triggerClass(hasError: boolean, _withChevron = false): string {
  return [
    'inline-flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm text-ink-900',
    hasError ? 'border-danger-500 bg-danger-50/40' : 'border-ink-200 bg-white hover:border-ink-300',
  ].join(' ');
}

function parseTime(value: string): { hour: number; minute: number; minutes: number } {
  const [hour, minute] = value.split(':').map(Number);
  return { hour, minute, minutes: hour * 60 + minute };
}
