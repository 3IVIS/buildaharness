import { t } from './messages/helpers'
import { isTauri } from '@tauri-apps/api/core'
import { routineFromReminder, type AssistantConfig, type ReminderRepeat } from '@buildaharness/aielia'
import type { ReminderRecord } from '@buildaharness/runtime'

const REPEAT_WORD = { daily: 'freqDaily', weekdays: 'freqWeekday', weekly: 'freqWeekly', monthly: 'freqMonthly' } as const satisfies Record<ReminderRepeat, string>

const routineId = (reminderId: string): string => `reminder-${reminderId}`

/** Whether this reminder was already saved as a routine (a browser page: the reminder stays, so it must not be offered again). */
export async function hasReminderRoutine(reminderId: string): Promise<boolean> {
  if (isTauri()) return false // there the routine takes the reminder's place
  const { webRoutinesServices } = await import('./routines/routines-services')
  return (await webRoutinesServices().store.get(routineId(reminderId))).status !== 'missing'
}

/**
 * Saves `reminder` as a routine where the Routines screen keeps them. The desktop app runs routines on schedule, so there it is switched on
 * and takes the reminder's place. A browser page cannot run one, so there it is saved switched off and the reminder stays.
 */
export async function makeReminderRoutine(config: AssistantConfig, reminder: ReminderRecord, repeat: ReminderRepeat): Promise<{ said: string; replaced: boolean }> {
  const routine = routineFromReminder({ id: routineId(reminder.id), text: reminder.rawText, due: new Date(reminder.dueAt!), repeat, zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  const word = t(REPEAT_WORD[repeat])
  if (isTauri()) {
    const { desktopRoutinesKit, desktopRoutinesServices } = await import('./routines/desktop-platform')
    const services = desktopRoutinesServices(config, await desktopRoutinesKit(config))
    await services.store.update(routine.id, () => routine)
    await services.setOn(routine.id, true)
    return { said: t('nowRoutine', { frequency: word, name: routine.name }), replaced: true }
  }
  const { webRoutinesServices } = await import('./routines/routines-services')
  await webRoutinesServices().store.update(routine.id, () => routine)
  return { said: t('savedRoutineOff', { frequency: word }), replaced: false }
}
