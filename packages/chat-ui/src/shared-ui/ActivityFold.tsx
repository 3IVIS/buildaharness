import { t } from '../messages/shared-more'
import { useEffect, useState } from 'react'
import { activityReport, summarizeActivity, type ActivityLog } from '@buildaharness/aielia'
import { Hint } from './Hint'
import './activity.css'

interface Props {
  activity: Pick<ActivityLog, 'read'>
  /** Changes when a job has ended, so the shown figures follow. */
  tick?: number
  /** The app's name, for the heading. */
  app: string
  /** What the record holds, said to the person. */
  hint: string
  /** A readable name for a kind of job; without it the kind is shown as stored. */
  label?: (kind: string) => string
}

/** How an app has been used on this device, as plain text a person can read or copy (the shared activity log). */
export function ActivityFold({ activity, tick, app, hint, label }: Props): React.JSX.Element | null {
  const [report, setReport] = useState<string | undefined>(undefined)
  useEffect(() => {
    let live = true
    void activity.read().then((r) => { if (live) setReport(activityReport(summarizeActivity(label ? r.map((x) => ({ ...x, kind: label(x.kind) })) : r))) }, () => undefined)
    return () => { live = false }
  }, [activity, tick, label])
  if (report === undefined) return null
  return (
    <details className="write__activity">
      <summary>{t('howYouHaveUsed', { app })}<Hint text={hint} /></summary>
      <pre aria-label={t('yourUseOf', { app })}>{report}</pre>
      <button type="button" className="write__link" onClick={() => void navigator.clipboard?.writeText(report).catch(() => undefined)}>{t('copy')}</button>
    </details>
  )
}
