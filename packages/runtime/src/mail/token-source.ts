// The token port for mail providers: a valid access token per account, or a SignInNeededError when the user must sign in again.
// The refresh and short-lived token sources stay in the app (they are over its secret store).

export interface TokenSource {
  getAccessToken(): Promise<string>
}

export class SignInNeededError extends Error {
  constructor(
    public readonly reason: 'expired' | 'refresh_rejected' | 'missing',
    message: string,
  ) {
    super(message)
    this.name = 'SignInNeededError'
  }
}
