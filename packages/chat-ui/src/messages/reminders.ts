import { messages } from '@buildaharness/runtime/i18n'

/** The words of the reminder bar. */
export const english = {
  notificationTitle: 'Aielia reminder',
  notChanged: 'The reminder could not be changed. It is as it was; try again.',
  routineNotMade: 'The routine could not be made. The reminder is unchanged.',
  makeRoutine: 'Make it a routine',
  makeRoutineTitle: 'Make it a routine that repeats',
  repeat: 'Repeat…',
  due: 'Reminder: {text}',
  done: 'Done',
  setFor: 'Reminder set for {when}: {text}',
  undo: 'Undo',
  ok: 'OK',
  openRoutines: 'Open Routines',
}

export const t = messages('chat.reminders', english)
