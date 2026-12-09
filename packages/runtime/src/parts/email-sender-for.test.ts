import { describe, it, expect } from 'vitest'
import { emailSenderFor } from './resend-transport'

const make = { smtp: (o: unknown): { smtp?: unknown; resend?: unknown } => ({ smtp: o }), resend: (o: unknown): { smtp?: unknown; resend?: unknown } => ({ resend: o }) }

describe('emailSenderFor (parts.resend_transport)', () => {
  it('gives nothing when email is off or has no sender', () => {
    expect(emailSenderFor({ emailFrom: 'a@b.c', emailProvider: 'resend', resendApiKey: 'k' }, make)).toBeUndefined()
    expect(emailSenderFor({ enableEmail: true, emailProvider: 'resend', resendApiKey: 'k' }, make)).toBeUndefined()
  })
  it('builds the SMTP transport with auth only when user and password are both set', () => {
    const base = { enableEmail: true, emailFrom: 'a@b.c', emailProvider: 'smtp', smtpHost: 'h', smtpPort: 25 }
    expect(emailSenderFor(base, make)).toEqual({ smtp: { host: 'h', port: 25, auth: undefined, from: 'a@b.c' } })
    expect(emailSenderFor({ ...base, smtpUser: 'u', smtpPass: 'p' }, make)).toEqual({ smtp: { host: 'h', port: 25, auth: { user: 'u', pass: 'p' }, from: 'a@b.c' } })
    expect(emailSenderFor({ ...base, smtpUser: 'u' }, make)).toEqual({ smtp: { host: 'h', port: 25, auth: undefined, from: 'a@b.c' } })
    expect(emailSenderFor({ ...base, smtpPort: undefined }, make)).toBeUndefined()
  })
  it('builds the Resend transport only with a key, and nothing for another provider', () => {
    const base = { enableEmail: true, emailFrom: 'a@b.c', emailProvider: 'resend' }
    expect(emailSenderFor({ ...base, resendApiKey: 'k' }, make)).toEqual({ resend: { apiKey: 'k', from: 'a@b.c' } })
    expect(emailSenderFor(base, make)).toBeUndefined()
    expect(emailSenderFor({ ...base, emailProvider: 'other', resendApiKey: 'k' }, make)).toBeUndefined()
  })
  it('gives nothing for SMTP when the surface has no SMTP builder', () => {
    expect(emailSenderFor({ enableEmail: true, emailFrom: 'a@b.c', emailProvider: 'smtp', smtpHost: 'h', smtpPort: 25 }, { resend: make.resend })).toBeUndefined()
  })
})
