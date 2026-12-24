import { Hint } from '../components/Hint'

/**
 * The shared "?", made to open on a tap. A tap focuses it (which opens the explanation), clicks it (which would close it again) and may
 * then report that the pointer left it (which closes it too). So that click stops here, and once the tap is over the focus is taken anew,
 * which opens it. It closes on a tap elsewhere, on Escape and on scrolling.
 */
export function PlanHint({ text }: { text: string }): React.JSX.Element {
  return (
    <span
      onClickCapture={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const mark = e.target as HTMLElement
        setTimeout(() => { mark.blur(); mark.focus() }, 0)
      }}
    >
      <Hint text={text} />
    </span>
  )
}
