// ABOUTME: Send/Withdraw recipient step — a frost card (title + address field that becomes a shielded/public identity once valid, with Clear + a paste row that
// ABOUTME: previews a valid 0zk/0x on the clipboard + public-only chain selector) over an always-visible Cancel / Continue action row + a recent-recipients list.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { GlobeAltIcon, ClipboardDocumentIcon, XMarkIcon } from '@heroicons/react/24/outline'
import {
  ArmadaLogo,
  Button,
  TextField,
  modalStepBodyEnter,
  modalActionRowEnter,
  incompleteCtaShakeClass,
} from '@/design'
import iconButtonStyles from '@/design/components/IconButton/IconButton.module.css'
import fieldStyles from '@/design/components/TextField/TextField.module.css'
import { ChainSelect } from '@/components/ui'
import { AmountFieldWarning } from '@/components/ui/AmountFieldWarning'
import { useNudgeShake } from '@/hooks/useNudgeShake'
import { extractAddress, isShieldedAddress, shortAddress, validateEvmAddress } from '@/lib/address'
import { useMobileLayout } from '@/hooks/useMobileLayout'
import { RecentAddressList } from './RecentAddressList'
import type { RecentRecipient } from '@/lib/tx/recentRecipients'
import styles from './SendRecipientStep.module.css'

/** Which copy the shared send/withdraw step components use: `send` in SendModal; `withdraw` for the Unshield tab's
 *  review/confirmation, ActivityReceipt's unshield-to-self receipts and SendModal's confirmation paid to your own wallet. */
export type SendFlowVariant = 'send' | 'withdraw'

/** Middle-truncate so the longest form that fits `maxWidthPx` is shown. */
function truncateMiddleToWidth(text: string, maxWidthPx: number, font: string): string {
  if (!text || maxWidthPx <= 0) return text
  if (typeof document === 'undefined') return text
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return text
  ctx.font = font
  if (ctx.measureText(text).width <= maxWidthPx) return text

  const ellipsis = '…'
  let lo = 3
  let hi = text.length - 1
  let best = `${text.slice(0, 1)}${ellipsis}${text.slice(-1)}`
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const visible = mid - ellipsis.length
    const head = Math.ceil(visible / 2)
    const tail = Math.floor(visible / 2)
    const candidate = `${text.slice(0, head)}${ellipsis}${text.slice(-tail)}`
    if (ctx.measureText(candidate).width <= maxWidthPx) {
      best = candidate
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best
}

/** Returns the trimmed clipboard text if it's a valid shielded (0zk) or public (0x) address, else null. */
function validClipboardAddress(text: string): string | null {
  // The clipboard often holds a whole message ("pay me at 0x…"); preview the one address inside it.
  return extractAddress(text)
}

export interface SendRecipientStepProps {
  variant: SendFlowVariant
  recipient: string
  onRecipientChange: (next: string) => void
  destChainId: number
  onDestChainIdChange: (chainId: number) => void
  /** Surfaced when the chosen public destination chain has no deployment manifest. */
  destDeploymentError?: string
  /** The user's own shielded (0zk) address — refused as a recipient: a send to yourself only pays the fee. */
  ownShieldedAddress?: string
  /** Previously-used recipients, newest-first — rendered as one-tap rows below the action row. */
  recentAddresses: RecentRecipient[]
  /** Fills the recipient (and restores its destination chain) from a recent row. */
  onSelectRecent: (item: RecentRecipient) => void
  /** Dismisses the flow — wired to the modal's close in SendModal. */
  onCancel: () => void
  onContinue: () => void
}

export function SendRecipientStep({
  variant,
  recipient,
  onRecipientChange,
  destChainId,
  onDestChainIdChange,
  destDeploymentError,
  ownShieldedAddress,
  recentAddresses,
  onSelectRecent,
  onCancel,
  onContinue,
}: SendRecipientStepProps) {
  const [inputFocused, setInputFocused] = useState(false)
  const isMobile = useMobileLayout()
  // Incomplete-CTA nudge: tapping the disabled Continue shakes the recipient card + focuses the input
  // (mockup SendRecipientScreen). The card is the shake target, not the button.
  const inputRef = useRef<HTMLInputElement>(null)
  const { shaking, nudge, onShakeAnimationEnd } = useNudgeShake()
  // Trimmed clipboard content (null if empty / unreadable), used by the paste row. Probed on open +
  // whenever the tab regains focus (the user may copy then return).
  const [clipboardText, setClipboardText] = useState<string | null>(null)
  const clipboardAddressRef = useRef<HTMLSpanElement>(null)
  const addressFitRef = useRef<HTMLSpanElement>(null)
  const [fittedClipboardAddress, setFittedClipboardAddress] = useState('')
  const [fittedAddress, setFittedAddress] = useState(recipient)

  const recipientTrimmed = recipient.trim()
  const hasInput = recipientTrimmed.length > 0
  // The valid 0zk/0x address on the clipboard, or null when the clipboard content isn't a valid address.
  const clipboardAddress = clipboardText ? validClipboardAddress(clipboardText) : null

  useEffect(() => {
    if (hasInput) {
      setClipboardText(null)
      return
    }
    // No clipboard API (e.g. jsdom, insecure context) — nothing to preview.
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return
    let cancelled = false
    async function probe() {
      try {
        const text = await navigator.clipboard.readText()
        if (!cancelled) setClipboardText(text.trim() || null)
      } catch {
        // Clipboard read blocked/unavailable — no row; the user can still type/paste manually.
        if (!cancelled) setClipboardText(null)
      }
    }
    void probe()
    function reprobe() {
      void probe()
    }
    window.addEventListener('focus', reprobe)
    document.addEventListener('visibilitychange', reprobe)
    return () => {
      cancelled = true
      window.removeEventListener('focus', reprobe)
      document.removeEventListener('visibilitychange', reprobe)
    }
  }, [hasInput])
  useLayoutEffect(() => {
    if (!clipboardAddress) {
      setFittedClipboardAddress('')
      return
    }
    const el = clipboardAddressRef.current
    if (!el) return

    function fitClipboardAddress() {
      const node = clipboardAddressRef.current
      if (!node || !clipboardAddress) return
      const style = getComputedStyle(node)
      const font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily]
        .filter(Boolean)
        .join(' ')
      setFittedClipboardAddress(truncateMiddleToWidth(clipboardAddress, node.clientWidth, font))
    }

    fitClipboardAddress()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fitClipboardAddress)
    observer.observe(el)
    return () => observer.disconnect()
  }, [clipboardAddress])

  const isPrivate = isShieldedAddress(recipientTrimmed)
  const evmValidation = validateEvmAddress(recipientTrimmed)
  // A public recipient is a valid 0x address that is NOT a shielded 0zk address.
  const isPublic = !isPrivate && evmValidation.valid
  // Your own 0zk isn't a recipient: the note comes straight back, so the send would only pay the fee (spec PS-7).
  const recipientIsSelf = isPrivate && ownShieldedAddress !== undefined && recipientTrimmed === ownShieldedAddress
  const recipientValid = (isPrivate && !recipientIsSelf) || isPublic
  const showIdentity = (isPrivate || isPublic) && !inputFocused
  const identityTitle = isPrivate ? 'Shielded address' : 'Public address'
  const recipientInvalid = hasInput && !recipientValid
  // Terse single-line copy so it reads cleanly in the above-field warning tooltip (matches the
  // amount step's over-balance tooltip).
  const recipientError = recipientIsSelf
    ? "That's your own private address"
    : recipientInvalid
      ? evmValidation.error === 'checksum'
        ? 'Address checksum mismatch'
        : 'Enter a valid 0zk or 0x address'
      : undefined
  const recipientErrorId = useId()

  // Full address while focused/editing; middle-truncated when blurred so long addresses stay legible.
  const inputDisplayValue = inputFocused || !hasInput ? recipient : shortAddress(recipientTrimmed)

  // The prompt differs by variant per design: withdraw leans into "where", send is imperative.
  const title =
    variant === 'withdraw' ? 'Where do you want to unshield your USDC?' : 'Send your USDC to:'

  const canContinue = recipientValid && !destDeploymentError

  useLayoutEffect(() => {
    if (!showIdentity) return
    const el = addressFitRef.current
    if (!el || !recipientTrimmed) return

    function fitAddress() {
      const node = addressFitRef.current
      if (!node || !recipientTrimmed) return
      const style = getComputedStyle(node)
      const font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily]
        .filter(Boolean)
        .join(' ')
      setFittedAddress(truncateMiddleToWidth(recipientTrimmed, node.clientWidth, font))
    }

    fitAddress()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fitAddress)
    observer.observe(el)
    return () => observer.disconnect()
  }, [showIdentity, recipientTrimmed])

  useLayoutEffect(() => {
    if (inputFocused) inputRef.current?.focus()
  }, [inputFocused])

  function beginEdit() {
    setInputFocused(true)
  }

  function handleClear() {
    onRecipientChange('')
    setInputFocused(false)
  }

  return (
    <div className={styles.root}>
      <div
        className={[styles.card, modalStepBodyEnter, shaking && incompleteCtaShakeClass]
          .filter(Boolean)
          .join(' ')}
        onAnimationEnd={onShakeAnimationEnd}
      >
        <h1 className={`armada-text-ui-body-lg ${styles.cardTitle}`}>{title}</h1>

        <div className={styles.addressBlock}>
          <AmountFieldWarning
            id={recipientErrorId}
            visible={Boolean(recipientError)}
            message={recipientError ?? ''}
          >
            {showIdentity ? (
              <div className={styles.recognizedField}>
                <span
                  className={[styles.privacyIcon, styles.recognizedIcon, isPrivate ? styles.brandBadge : styles.privacyIconPublic].join(' ')}
                  aria-hidden
                >
                  {isPrivate ? (
                    <ArmadaLogo variant="mark" markTone="deep" className={styles.brandMark} />
                  ) : (
                    <GlobeAltIcon className={styles.privacyIconSvg} strokeWidth={1.75} />
                  )}
                </span>
                <button
                  type="button"
                  className={styles.recognizedEdit}
                  aria-label={`${identityTitle}, ${recipientTrimmed}. Edit address`}
                  onClick={beginEdit}
                >
                  <span className={styles.identityLabel} role="status">
                    {identityTitle}
                  </span>
                  <span ref={addressFitRef} className={`${styles.identityAddress} ${styles.recognizedAddress}`} title={recipientTrimmed}>
                    {fittedAddress || recipientTrimmed}
                  </span>
                </button>
                <button
                  type="button"
                  className={fieldStyles.clearButton}
                  aria-label="Clear address"
                  onClick={handleClear}
                >
                  <XMarkIcon className={fieldStyles.clearIcon} strokeWidth={2} aria-hidden />
                </button>
              </div>
            ) : (
            <TextField
              ref={inputRef}
              type="text"
              size="lg"
              surface="frostRaised"
              valueFont="mono"
              value={inputDisplayValue}
              title={recipientTrimmed || undefined}
              onChange={(e) => {
                const next = e.target.value
                // A paste (more than one character inserted) may carry a whole message — keep just the address
                // inside it. Single keystrokes pass through untouched, so typing is never silently rewritten.
                const pasted = next.length - recipient.length > 1
                onRecipientChange(pasted ? (extractAddress(next) ?? next) : next)
              }}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              placeholder="Enter address"
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              aria-label="Recipient address"
              aria-invalid={recipientInvalid || undefined}
              aria-describedby={recipientError ? recipientErrorId : undefined}
              clearable={hasInput}
              clearAriaLabel="Clear address"
              onClear={handleClear}
            />
            )}
          </AmountFieldWarning>

          {/* Empty state only: a paste row shown whenever the clipboard has content. A valid 0zk/0x is
              previewed + pastes on click; anything else shows "Not a valid address" and is disabled. */}
          {!hasInput && clipboardText ? (
            <button
              type="button"
              className={styles.clipboardPaste}
              disabled={!clipboardAddress}
              onClick={() => {
                if (clipboardAddress) onRecipientChange(clipboardAddress)
              }}
            >
              <span
                className={[
                  iconButtonStyles.button,
                  iconButtonStyles.sizeMd,
                  iconButtonStyles.frosted,
                  styles.clipboardPasteIcon,
                ].join(' ')}
                aria-hidden
              >
                <span className={iconButtonStyles.icon}>
                  <ClipboardDocumentIcon strokeWidth={1.5} />
                </span>
              </span>
              <span className={styles.clipboardPasteCopy}>
                <span className={styles.clipboardPasteLabel}>Paste from clipboard</span>
                {clipboardAddress ? (
                  <span
                    ref={clipboardAddressRef}
                    className={styles.clipboardPasteAddress}
                    title={clipboardAddress}
                  >
                    {fittedClipboardAddress || clipboardAddress}
                  </span>
                ) : (
                  <span className={styles.clipboardPasteAddressInvalid}>Not a valid address</span>
                )}
              </span>
            </button>
          ) : null}

          {/* Chain selection only applies to public 0x recipients; a 0zk transfer stays on the hub. */}
          {isPublic ? (
            <div className={styles.chainSlot}>
              <ChainSelect label="Destination chain" value={destChainId} onChange={onDestChainIdChange} />
            </div>
          ) : null}

          {destDeploymentError ? (
            <div className={styles.destError} role="alert">
              {destDeploymentError}
            </div>
          ) : null}
        </div>
      </div>

      {/* Always-visible action row — Continue stays disabled + labeled "Enter address" until valid. */}
      <div className={`${styles.buttonRow} ${modalActionRowEnter}`}>
        <Button variant="secondary" size="lg" label="Cancel" showIcon={false} onClick={onCancel} />
        <Button
          variant="primary"
          size="lg"
          label={recipientValid ? 'Continue' : 'Enter address'}
          showIcon={false}
          disabled={!canContinue}
          onClick={onContinue}
          onDisabledClick={() => {
            nudge()
            if (showIdentity) setInputFocused(true)
            else inputRef.current?.focus()
          }}
        />
      </div>

      {/* Recent recipients — hidden on mobile once a valid address is entered so the keyboard + CTAs
          own the viewport (matches the mockup); empty history renders nothing. */}
      {!(isMobile && recipientValid) ? (
        <RecentAddressList items={recentAddresses} onSelect={onSelectRecent} />
      ) : null}
    </div>
  )
}
