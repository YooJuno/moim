import type { MoimEvent } from './types';

function timestampMillis(value: MoimEvent['mvpStartedAt']) {
  return typeof value === 'number' ? value : value?.toMillis();
}

export function mvpWindow(event: MoimEvent, now = Date.now()) {
  const end = Date.parse(`${event.date}T${event.end}:00+09:00`);
  const manualStart = timestampMillis(event.mvpStartedAt);
  const manualClose = timestampMillis(event.mvpClosedAt);
  const opens = manualStart ?? end;
  const closes = Math.min(opens + 60 * 60 * 1000, manualClose ?? Infinity);
  const isClosed = manualClose !== undefined || now >= closes;
  return {
    opens, closes, isClosed,
    isOpen: !isClosed && now >= opens && now < closes,
    canStart: manualStart === undefined && !isClosed && now < end,
  };
}
