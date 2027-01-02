/** The banner over a sample: what is not kept or not real, in a long and a short (phone) form, and the way out of the sample. */
export function SampleNote({ long, short, action }: { long: string; short: string; action?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="write__sample" role="note">
      <span className="write__sample-text"><strong>{t('sample')}</strong><span className="write__sample-long"> {long}</span><span className="write__sample-short"> {short}</span></span>
      {action}
    </div>
  )
}import { t } from '../messages/shared-more'

