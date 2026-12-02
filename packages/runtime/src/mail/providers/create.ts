import type { Account } from '../model'
import type { EmailProvider } from '../provider'
import type { NetworkPort } from '../network-port'
import type { TokenSource } from '../token-source'
import { GmailEmailProvider } from './gmail'
import { GraphEmailProvider } from './graph'
import { ImapEmailProvider, type ImapTransport } from './imap'

/** The Gmail provider for an account, over a network port and a token source. */
export function createGmailProvider(account: Account, network: NetworkPort, tokens: TokenSource): EmailProvider {
  return new GmailEmailProvider({ account, network, tokens })
}

/** The Microsoft Graph provider for an account, over a network port and a token source. */
export function createGraphProvider(account: Account, network: NetworkPort, tokens: TokenSource): EmailProvider {
  return new GraphEmailProvider({ account, network, tokens })
}

/** The IMAP provider for an account, over a transport that runs raw commands. */
export function createImapProvider(account: Account, transport: ImapTransport): EmailProvider {
  return new ImapEmailProvider({ account, transport })
}
