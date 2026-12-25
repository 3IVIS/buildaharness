import { SETUP_GUIDES } from '@buildaharness/aielia'

/**
 * Shown on the hosted Write page until the visitor has added their own AI key. The article underneath is a sample held in memory, so without
 * this a first-time visitor cannot tell that nothing will answer until they bring a key. Kept small; a phone gets a shorter wording, which wraps
 * rather than cutting off the warning or the link to a key.
 */
export function SampleNotice({ onAddKey, own }: { onAddKey: () => void; /** The article on screen is the visitor's own file, not the sample. */ own?: boolean }): React.JSX.Element {
  return (
    <div className="write__sample write__sample--write" role="note">
      <span className="write__sample-text">
        <strong>{own ? 'Not saved.' : 'Sample.'}</strong><span className="write__sample-long">{own ? ' Without a key this article is gone when you close the page. Add your AI key to keep it and use Aielia on it.' : ' Add your AI key to use Aielia on your own articles.'}</span>
        {own && <span className="write__sample-phone"> Lost when you close the page.</span>}
        <span className="write__sample-more"> Your key stays in this browser.</span>{' '}
        <a href={SETUP_GUIDES.openrouter.url} target="_blank" rel="noopener noreferrer">How to get a key</a>
      </span>
      <button type="button" className="write__sample-add" onClick={onAddKey}>Add your key</button>
    </div>
  )
}
