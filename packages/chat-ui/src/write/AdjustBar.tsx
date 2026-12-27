import { useDraft } from '../shared-ui/drafts'
import { useId } from 'react'
import { ICON_PATHS, Icon } from '../shared-ui/icons'
import { RowMenu } from '../shared-ui/RowMenu'
import { PARAMETER_GROUPS, adjustmentChoices, adjustmentFromText, type ParameterGroup } from '@buildaharness/aielia'

export type ChatAction = 'check' | 'verify' | 'prepare'

const REPO_LABEL = 'Verify the claims against a repository'

/**
 * One menu for the chat: a category of adjustment (or "something else"), or an action to run (check the article). Pick a category and one
 * box appears, with that category's "Aspect: option" suggestions to choose from or your own words; press Enter and it is sent as an ordinary
 * chat message. An action runs as soon as it is picked.
 */
export function AdjustBar({ disabled, checkLabel, verifyLabel, repos = [], onRepoVerify, onPickRepoFolder, onRemoveRepo, onSend, onAction }: { disabled: boolean; checkLabel: string; verifyLabel: string; /** Repositories already handed to the article. */ repos?: string[]; /** Runs the check against a repository: the address typed (empty means the ones already attached). Absent: the option is not offered. */ onRepoVerify?: (address: string) => void; onPickRepoFolder?: () => void; onRemoveRepo?: (name: string) => void; onSend: (message: string) => void; onAction: (action: ChatAction) => void }): React.JSX.Element {
  const listId = useId()
  const { value: paramId, set: setParamId } = useDraft('write:adjust:paramId', '')
  const { value, set: setValue } = useDraft('write:adjust:value', '')
  const repoMode = paramId === 'action:verify_repo'
  const { value: repoAddress, set: setRepoAddress } = useDraft('write:adjust:repoAddress', '')
  const other = paramId === 'other'
  const group = PARAMETER_GROUPS.find((g) => g.id === paramId)?.id as ParameterGroup | undefined

  const categories = [...PARAMETER_GROUPS.map((g) => ({ id: g.id as string, label: g.label })), { id: 'other', label: 'Something else…' }]
  const chosen = repoMode && onRepoVerify ? REPO_LABEL : categories.find((c) => c.id === paramId)?.label

  /** Opens the box that goes with a choice. The same choice again keeps what was typed. */
  function choose(id: string): void {
    if (id === paramId) return
    setParamId(id)
    setValue('')
  }

  function run(action: ChatAction): void {
    setParamId('')
    onAction(action)
  }

  function send(): void {
    if (value.trim() === '' || disabled) return
    onSend(adjustmentFromText(group, value))
    setValue('')
  }

  return (
    <div className="write__adjust" role="group" aria-label="Adjust" data-popup-keep-clear>
      {/* Buttons, not a list to choose from: a closed list changes its value on an arrow key, and an action here starts paid model work. */}
      <RowMenu over lazy className="menu-pick" label={chosen ?? 'Adjust or do…'} summary={chosen ?? 'Adjust or do…'} disabled={disabled}>
        {paramId !== '' && <button type="button" onClick={() => choose('')}>Adjust or do…</button>}
        <div role="group" aria-label="Do">
          <span className="menu-pick__heading" aria-hidden="true">Do</span>
          <button type="button" onClick={() => run('check')}>{checkLabel}</button>
          <button type="button" onClick={() => run('verify')}>{verifyLabel}</button>
          {onRepoVerify && <button type="button" aria-pressed={repoMode} onClick={() => choose('action:verify_repo')}>{REPO_LABEL}</button>}
          <button type="button" onClick={() => run('prepare')}>Fill in the style and links from the article</button>
        </div>
        <div role="group" aria-label="Adjust the article">
          <span className="menu-pick__heading" aria-hidden="true">Adjust</span>
          {categories.map((c) => <button key={c.id} type="button" aria-pressed={paramId === c.id} onClick={() => choose(c.id)}>{c.label}</button>)}
        </div>
      </RowMenu>
      {repoMode && onRepoVerify && (
        <div className="write__repobox" role="group" aria-label="Repository to check against">
          {repos.map((r) => (
            <span key={r} className="write__chip">{r}{onRemoveRepo && <button type="button" className="write__chipx" aria-label={`Stop using ${r}`} onClick={() => onRemoveRepo(r)}>×</button>}</span>
          ))}
          <input
            aria-label="Repository address"
            value={repoAddress}
            disabled={disabled}
            autoFocus
            onChange={(e) => setRepoAddress(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); const a = repoAddress; setRepoAddress(''); setParamId(''); onRepoVerify(a) } }}
            placeholder={repos.length > 0 ? 'Another GitHub address, or Enter to use the ones above' : 'github.com/owner/repo, then Enter'}
          />
          {onPickRepoFolder && <button type="button" className="write__iconbtn" aria-label="Use a repository folder on this computer" title="Use a repository folder on this computer" disabled={disabled} onClick={() => { setParamId(''); onPickRepoFolder() }}><Icon d={ICON_PATHS.folder} /></button>}
        </div>
      )}
      {paramId !== '' && !repoMode && (
        <>
          <input aria-label="How" list={listId} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} placeholder={other ? 'What to change, in your own words, then Enter' : 'Pick a suggestion or type your own, then Enter'} />
          <datalist id={listId}>{group && adjustmentChoices(group).map((o) => <option key={o} value={o} />)}</datalist>
        </>
      )}
    </div>
  )
}
