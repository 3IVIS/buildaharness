import { t } from '../messages/write'
import { useButtonMenu } from '../shared-ui/menu'
import { useFilePicker } from '../shared-ui/useFilePicker'

export interface ArticleItem {
  id: string
  title: string
  name?: string
}

const shownName = (a: ArticleItem): string => (a.name ?? a.title) || 'Untitled'

/** The article's short name in the header, cut off with an ellipsis when it is long. Opens a list of articles and a way to rename the current one. */
export function ArticleSwitcher({ articles, activeId, onSelect, onRename, onDelete, onNew, onImport, onOpenPage }: { articles: ArticleItem[]; activeId: string | undefined; onSelect: (id: string) => void; onRename: () => void; onDelete: () => void; onNew: () => void; onImport: (file: File) => void; /** Absent where pages cannot be read. */ onOpenPage?: () => void }): React.JSX.Element {
  const { open, setOpen, box, onKeyDown } = useButtonMenu()
  const picker = useFilePicker({ accept: 'application/json,.json,.md,.mdx,.markdown,.txt,.html,.htm,.docx,.doc,.pptx,.ppsx,.ppt,.pps,application/pdf,.pdf', label: 'Choose an exported article', onFile: onImport })
  const active = articles.find((a) => a.id === activeId)
  return (
    <div className="write__switcher" ref={box} onKeyDown={onKeyDown}>
      <button type="button" className="write__switch" aria-haspopup="listbox" aria-expanded={open} aria-label={t('article')} title={active ? shownName(active) : t('noArticlesYet')} onClick={() => setOpen((o) => !o)}>
        <span className="write__switchname">{active ? shownName(active) : t('noArticlesYet')}</span>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {picker.input}
      {open && (
        <ul className="write__menu" role="listbox" aria-label={t('articles')}>
          {articles.map((a) => (
            <li key={a.id} role="option" aria-selected={a.id === activeId}>
              <button type="button" className={a.id === activeId ? 'is-on' : ''} title={shownName(a)} onClick={() => { setOpen(false); box.current?.querySelector<HTMLElement>('.write__switch')?.focus(); onSelect(a.id) }}><span className="write__switchname">{shownName(a)}</span></button>
            </li>
          ))}
          <li role="presentation" className="write__menu-sep"><button type="button" onClick={() => { setOpen(false); onNew() }}>{t('newArticle')}</button></li>
          <li role="presentation"><button type="button" onClick={() => { setOpen(false); onRename() }} disabled={!active}>{t('renameThisArticle')}</button></li>
          <li role="presentation"><button type="button" onClick={() => { setOpen(false); picker.pick() }}>{t('openOrImportAFile')}</button></li>
          {onOpenPage && <li role="presentation"><button type="button" onClick={() => { setOpen(false); onOpenPage() }}>{t('openAWebPageTo')}</button></li>}
          <li role="presentation" className="write__menu-sep"><button type="button" className="write__menu-danger" onClick={() => { setOpen(false); box.current?.querySelector<HTMLElement>('.write__switch')?.focus(); onDelete() }} disabled={!active}>{t('deleteArticle')}</button></li>
        </ul>
      )}
    </div>
  )
}
