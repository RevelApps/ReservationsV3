// guestit. one sign-in for the online tools (Book, HQ, Teams, Control; never the till): welcome, email and code on
// fixed geometry, the photo panel on the right, four languages. Presentation only (OS-003, BOOK-A 19-12-2026):
// it sends nothing and keeps nothing. The app passes requestCode and verifyCode, maps its own errors to text (an
// error never says whether an account exists) and owns rate limits, passwords, invitations and PIN switching.
import { type FormEvent, type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import texts from '../login-texts.json'
import { GuestitMark, ModuleName } from './GuestitMark'

export type LoginLanguage = 'nl' | 'en' | 'de' | 'fr'
export type LoginTexts = (typeof texts)['nl']

/** What the app's requestCode answers: when a new code may be asked for and when this one stops working (ISO times). */
export interface CodeChallenge {
  resendAt: string
  expiresAt: string
}

export interface GuestitLoginProps {
  /** the module beside the wordmark: Book, HQ, Teams, Control */
  product: string
  lang: LoginLanguage
  /** shows the NL EN DE FR switch when given */
  onLanguage?: (lang: LoginLanguage) => void
  /** sends the code by email; rejects with anything, which errorText turns into words */
  requestCode: (email: string, remember: boolean) => Promise<CodeChallenge>
  /** checks the code; the app signs in and navigates on success */
  verifyCode: (code: string) => Promise<void>
  /** the app's words for a failure (never whether an account exists); default: the code text or a general line */
  errorText?: (error: unknown, step: 'email' | 'code') => string
  /** the second choice on the welcome step, e.g. sign up; left out when absent */
  secondChoice?: { title: string; hint: string; href?: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void }
  /** texts that differ per tool (welcomeIntro, panelTitle, panelBody …) */
  texts?: Partial<LoginTexts>
  /** the photo on the right (a URL); a graphite panel without it */
  photo?: string
  /** a notice above the form (signed out, session ended), from the app */
  notice?: string
  /** slots: another way in (a password link) on the email step, given the email typed so far; a captcha under the
      email field; a demo inbox; the app's own language switch; a line under the safety note (a PIN link) */
  otherWay?: ReactNode | ((email: string) => ReactNode)
  captcha?: ReactNode
  demo?: (code: { email: string; fill: (code: string) => void }) => ReactNode
  languages?: ReactNode
  footer?: ReactNode
  /** shows the remember choice on the email step (default true) */
  remember?: boolean
  /** where to start, e.g. back from the app's own password screen: the email step with the address filled in */
  initialStep?: 'welcome' | 'email'
  initialEmail?: string
  /** after a good code (verifyCode resolved, so the session exists) the welcome shows; then onEntered moves on.
      enteredDelay ms (default 1200; 0 with reduced motion; tests pass 0); a click or Enter moves on at once */
  onEntered?: () => void
  enteredDelay?: number
}

type Step = 'welcome' | 'email' | 'code'
const GENERIC: Record<LoginLanguage, string> = {
  nl: 'Er ging iets mis. Probeer het opnieuw.',
  en: 'Something went wrong. Please try again.',
  de: 'Etwas ist schiefgelaufen. Bitte versuche es erneut.',
  fr: 'Une erreur est survenue. Veuillez réessayer.',
}
const fill = (s: string, values: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''))

export function GuestitLogin(props: GuestitLoginProps) {
  const { product, lang } = props
  const T = { ...texts[lang], ...props.texts }
  const say = (key: keyof LoginTexts, values: Record<string, string | number> = {}) => fill(T[key], { product, ...values })
  const [step, setStep] = useState<Step>(props.initialStep ?? 'welcome')
  // the next step slides in from the right, a step back from the left (product owner 19-12-2026); none with reduced motion
  const [dir, setDir] = useState<'next' | 'back' | 'none'>('none')
  const go = (to: Step, way: 'next' | 'back') => {
    setDir(way)
    setStep(to)
  }
  // on arrival the photo panel sweeps in from the right and the form rises; at the code step the panel slides
  // across to the left and the form waits on the right (product owner 19-12-2026: attention to how signing in feels)
  const [intro, setIntro] = useState(true)
  useEffect(() => {
    const timer = window.setTimeout(() => setIntro(false), 1200)
    return () => window.clearTimeout(timer)
  }, [])
  const side = step === 'code' ? 'b' : 'a'
  // after a good code: a short welcome over the whole card; the app moves on when it is ready (about 1.2 s reads well)
  const [entered, setEntered] = useState(false)
  const moved = useRef(false)
  const onEntered = useRef(props.onEntered)
  onEntered.current = props.onEntered
  const moveOn = () => {
    if (moved.current) return
    moved.current = true
    onEntered.current?.()
  }
  useEffect(() => {
    if (!entered) return
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const wait = still ? 0 : (props.enteredDelay ?? 1200)
    const timer = window.setTimeout(moveOn, wait)
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Enter') moveOn()
    }
    window.addEventListener('keydown', key)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', key)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entered])
  const [email, setEmail] = useState(props.initialEmail ?? '')
  const [code, setCode] = useState('')
  const [remember, setRemember] = useState(false)
  const [challenge, setChallenge] = useState<CodeChallenge | null>(null)
  const [now, setNow] = useState(Date.now)
  // the failure itself, put into words at each render, so its message follows a change of language
  const [failure, setFailure] = useState<{ error: unknown; at: 'email' | 'code' } | null>(null)
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const seconds = challenge ? Math.max(0, Math.ceil((Date.parse(challenge.resendAt) - now) / 1000)) : 0
  const expired = challenge !== null && now >= Date.parse(challenge.expiresAt)
  const words = (failure: unknown, at: 'email' | 'code') => props.errorText?.(failure, at) ?? (at === 'code' ? T.invalid : GENERIC[lang])
  const error = failure ? words(failure.error, failure.at) : null

  useEffect(() => {
    if (step !== 'welcome') form.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
  }, [step])
  // a failure is read out (role=alert), tied to the field (aria-describedby) and the focus goes back to the field
  const errorId = useId()
  useEffect(() => {
    if (failure) form.current?.querySelector<HTMLInputElement>('.login-input-slot input')?.focus({ preventScroll: true })
  }, [failure])
  const described = error ? { 'aria-describedby': errorId, 'aria-invalid': true as const } : {}
  useEffect(() => {
    if (!challenge) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [challenge])

  const request = async () => {
    setBusy(true)
    setFailure(null)
    try {
      setChallenge(await props.requestCode(email.trim(), remember))
      setCode('')
      setNow(Date.now())
      if (step !== 'code') go('code', 'next')
    } catch (failure) {
      setFailure({ error: failure, at: 'email' })
    } finally {
      setBusy(false)
    }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (step === 'email') return void (await request())
    setBusy(true)
    setFailure(null)
    try {
      await props.verifyCode(code)
      setEntered(true)
    } catch (failure) {
      setFailure({ error: failure, at: 'code' })
      setCode('')
    } finally {
      setBusy(false)
    }
  }
  const choice = props.secondChoice

  return (
    <div
      className={`g1-login${intro ? ' is-intro' : ''}${entered ? ' is-entered' : ''}`}
      data-guestit-login={entered ? 'entered' : step}
      data-side={side}
      onClick={entered ? moveOn : undefined}
    >
      <div className="login-ambient" aria-hidden="true">
        <i className="login-orbit orbit-one" />
        <i className="login-orbit orbit-two" />
        <i className="login-ring" />
      </div>
      <main className="auth-card" id="main">
        <div className="auth-pane">
          <div className="auth-inner">
            <div className="auth-brand">
              <span className="g1-login-brand" role="img" aria-label={`guestit. one ${product}`}>
                <GuestitMark width={132} background="light" label="" />
                <ModuleName name={product} />
              </span>
            </div>
            <section key={step} className="login-flow" data-slide={dir} aria-busy={busy}>
              <header className="login-heading">
                <h1>{say(`${step}Title`)}</h1>
                <p className="lead">{say(`${step}Intro`, { email })}</p>
              </header>
              <div className="login-feedback" aria-live="polite">
                {error ? (
                  <p className="g1-login-alert is-error" role="alert" id={errorId}>{error}</p>
                ) : expired && step === 'code' ? (
                  <p className="g1-login-alert">{say('expired')}</p>
                ) : props.notice ? (
                  <p className="g1-login-alert">{props.notice}</p>
                ) : null}
              </div>
              {step === 'welcome' ? (
                <div className="login-choices">
                  <button className="login-choice" type="button" onClick={() => (setFailure(null), go('email', 'next'))}>
                    <span className="login-choice-icon" aria-hidden="true">↗</span>
                    <span>
                      <strong>{say('signIn')}</strong>
                      <small>{say('signInHint')}</small>
                    </span>
                    <span aria-hidden="true">→</span>
                  </button>
                  {choice ? (
                    <a className="login-choice" href={choice.href} onClick={choice.onClick}>
                      <span className="login-choice-icon" aria-hidden="true">+</span>
                      <span>
                        <strong>{choice.title}</strong>
                        <small>{choice.hint}</small>
                      </span>
                      <span aria-hidden="true">→</span>
                    </a>
                  ) : null}
                </div>
              ) : (
                <form ref={form} onSubmit={(event) => void submit(event)} className="login-form">
                  <div className="login-input-slot">
                    <label className="g1-login-field">
                      <span>{say(step === 'email' ? 'email' : 'code')}</span>
                      {step === 'email' ? (
                        <input type="email" name="email" autoComplete="username" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} {...described} />
                      ) : (
                        <input
                          className="login-code-input"
                          name="loginCode"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]{6}"
                          maxLength={6}
                          required
                          value={code}
                          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          disabled={busy}
                          {...described}
                        />
                      )}
                    </label>
                  </div>
                  <div className="login-option-slot">
                    {step === 'email' ? (
                      props.captcha ?? (props.remember !== false ? (
                        <label className="login-remember">
                          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} disabled={busy} />
                          <span>
                            <strong>{say('remember')}</strong>
                            <small>{say('rememberHint')}</small>
                          </span>
                        </label>
                      ) : null)
                    ) : (
                      <p className="login-code-hint">{say('deliveryHint')}</p>
                    )}
                  </div>
                  <button type="submit" className="auth-submit" disabled={busy || (step === 'email' ? !email.trim() : code.length !== 6 || expired)}>
                    {busy ? say('working') : say(step === 'email' ? 'send' : 'verify')}
                  </button>
                  <div className="auth-links">
                    <button type="button" className="auth-link" disabled={busy} onClick={() => (setFailure(null), setCode(''), go(step === 'code' ? 'email' : 'welcome', 'back'))}>
                      {say(step === 'code' ? 'changeEmail' : 'back')}
                    </button>
                    {step === 'email' ? (typeof props.otherWay === 'function' ? props.otherWay(email.trim()) : props.otherWay) : null}
                    {step === 'code' ? (
                      <button type="button" className="auth-link" disabled={busy || seconds > 0} onClick={() => void request()}>
                        {seconds > 0 ? say('resendIn', { seconds }) : say('resend')}
                      </button>
                    ) : null}
                  </div>
                </form>
              )}
              {step === 'code' && props.demo ? props.demo({ email: email.trim(), fill: setCode }) : null}
              <p className="login-safety">{say('safety')}</p>
              {props.footer}
            </section>
            {props.languages ? (
              <div className="auth-languages g1-login-languages-slot">{props.languages}</div>
            ) : props.onLanguage ? (
              <div className="auth-languages g1-login-languages" role="group" aria-label="Taal / Language">
                {(['nl', 'en', 'de', 'fr'] as const).map((l) => (
                  <button key={l} type="button" aria-pressed={l === lang} onClick={() => props.onLanguage!(l)}>
                    {l.toUpperCase()}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <aside className="auth-over" aria-hidden={entered ? undefined : true} style={props.photo ? { backgroundImage: `${entered ? 'linear-gradient(rgba(14,17,24,.62), rgba(14,17,24,.62)), ' : ''}linear-gradient(180deg, transparent 45%, rgba(14,17,24,.72)), url(${props.photo})` } : undefined}>
          {entered ? (
            <span key="in" className="g1-login-copy" role="status">
              <span className="g1-login-check" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
                  <path d="M6 13.5l4.5 4.5L20 8.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span className="h">{say('enteredTitle')}</span>
              <span className="p">{say('enteredBody')}</span>
            </span>
          ) : (
            <span key={side} className="g1-login-copy">
              <span className="h">{say('panelTitle')}</span>
              <span className="p">{say('panelBody')}</span>
            </span>
          )}
        </aside>
      </main>
      <p className="auth-foot">{say('foot')}</p>
    </div>
  )
}
