// Since block B24 this lives in @guestit/backend (packages/backend/src/services/service-rules.ts),
// one implementation for the api and the import dry run in the worker.
export {
  interval,
  clampWindow,
  exceptionsOn,
  closedAt,
  channelWindow,
  servicesOfDay,
  serviceAt,
  businessDateOf,
  serviceKey,
  wallClock,
  stayRule,
  stayFor,
  shortestStay,
} from '@guestit/backend';
export type {
  ChannelKey,
  WeekService,
  DateException,
  WindowSource,
  Window,
  DayService,
  Classification,
  StaySettings,
  StayRule,
} from '@guestit/backend';
