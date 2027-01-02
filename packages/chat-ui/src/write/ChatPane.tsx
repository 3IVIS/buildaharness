import { t } from '../messages/write'
import { chatModeBox } from '@buildaharness/runtime'
import { AdjustBar, type ChatAction } from './AdjustBar'
import { ChatPane as SharedChatPane, type ChatLine as SharedChatLine } from '../shared-ui/ChatPane'

export { RECORD_HINT, type WorkProgress } from '../shared-ui/ChatPane'

export type ChatMode = 'auto' | 'answer' | 'suggest' | 'edit'

/** The reply changed the article: the version saved just before (by its label) and a fingerprint of the text after, so a resend can put the article back unless the writer has changed it since. */
export type ChatLine = SharedChatLine<{ articleId: string; label: string; after: string }> & {
  /** The article the line was said about, so deleting that article takes it along. Lines from before this was kept have none. */
  articleId?: string
}

/** What hovering the mode box says: what the mode does, and that picking anything but Auto turns the automatic reading of messages off. */
const MODE_HINT: Record<ChatMode, string> = {
  get auto() { return t('hintAuto') },
  get answer() { return t('hintAnswer') },
  get suggest() { return t('hintSuggest') },
  get edit() { return t('hintEdit') },
}

type SharedProps = Parameters<typeof SharedChatPane>[0]

interface Props extends Omit<SharedProps, 'mode' | 'toolbar' | 'lines'> {
  lines: ChatLine[]
  /** What a request for a change does: only answers, suggests changes to accept, or makes the edit (after saving a version). */
  mode: ChatMode
  onMode: (mode: ChatMode) => void
  /** What "edit" edits where the writer is now: the article, or its outline. */
  editLabel: string
  canAct: boolean
  onAdjust: (message: string) => void
  onAction: (action: ChatAction) => void
  /** Repositories handed to the open article, and what the chat menu does with them: run the check against a typed address or the attached ones. */
  repos: string[]
  onRepoVerify: (address: string) => void
  onPickRepoFolder?: () => void
  onRemoveRepo: (name: string) => void
}

/** The chat of the Write app: the shared chat pane with Write's modes, adjust bar and empty-chat line. */
export function ChatPane({ mode, onMode, editLabel, canAct, onAdjust, onAction, repos, onRepoVerify, onPickRepoFolder, onRemoveRepo, ...rest }: Props): React.JSX.Element {
  return (
    <SharedChatPane
      {...rest}
      emptyText={t('talkToAieliaAboutThe')}
      mode={{
        ...chatModeBox(
          { auto: t('modeAuto'), answer: t('modeAnswer'), suggest: t('modeSuggest'), change: editLabel },
          { auto: MODE_HINT.auto, answer: MODE_HINT.answer, suggest: MODE_HINT.suggest, change: MODE_HINT.edit },
          { change: 'edit' },
        ),
        value: mode,
        onChange: (v) => onMode(v as ChatMode),
      }}
      toolbar={<AdjustBar disabled={rest.busy || !canAct} checkLabel={t('findClaims')} verifyLabel={t('verifyWeb')} repos={repos} onRepoVerify={onRepoVerify} onPickRepoFolder={onPickRepoFolder} onRemoveRepo={onRemoveRepo} onSend={onAdjust} onAction={onAction} />}
    />
  )
}
