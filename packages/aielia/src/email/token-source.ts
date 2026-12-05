// Moved to @buildaharness/runtime/mail (mail_credentials); this file keeps the old import path.
export {
  SignInNeededError,
  TOKEN_EXPIRY_SKEW_MS,
  ShortLivedTokenSource,
  RefreshTokenSource,
} from '../mail-contract.js'
export type {
  TokenSource,
  StoredAccessToken,
  RefreshTokenSourceOptions,
} from '../mail-contract.js'
