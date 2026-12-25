import { isTauri } from '@tauri-apps/api/core'
import { routineFromReminder, type AssistantConfig, type ReminderRepeat } from '@buildaharness/aielia'
import type { ReminderRecord } from '@buildaharness/runtime'

const REPEAT_WORD: Record<ReminderRepeat, string> = { daily: 'daily', weekdays: 'weekday', weekly: 'weekly', monthly: 'monthly' }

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
  const word = REPEAT_WORD[repeat]
  if (isTauri()) {
    const { desktopRoutinesKit, desktopRoutinesServices } = await import('./routines/desktop-platform')
    const services = desktopRoutinesServices(config, await desktopRoutinesKit(config))
    await services.store.update(routine.id, () => routine)
    await services.setOn(routine.id, true)
    return { said: `Now a ${word} routine: “${routine.name}”.`, replaced: true }
  }
  const { webRoutinesServices } = await import('./routines/routines-services')
  await webRoutinesServices().store.update(routine.id, () => routine)
  return { said: `Saved to Routines as a ${word} routine, switched off: a browser page cannot run it on schedule, so this reminder stays.`, replaced: false }
}
