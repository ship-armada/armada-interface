// ABOUTME: CopyableAddress — a summary row's shortened address that copies the FULL address.
// ABOUTME: Review rows keep a copy icon; a receipt uses the underlined address itself (named with the address), with a Copy tooltip.

import { Tooltip } from '@/design'
import { shortAddress } from '@/lib/address'
import { AddressText } from '@/components/ui/AddressText'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { CopyAddressButton, type CopyAddressButtonProps } from '@/components/ui/CopyAddressButton'
import styles from './CopyableAddress.module.css'

export interface CopyableAddressProps extends CopyAddressButtonProps {
  /** `icon` sits a copy button beside the address. `link` is the receipt: the address is the control. */
  presentation?: 'icon' | 'link'
  /** Text shown on the control. Defaults to the shortened address. */
  display?: string
}

export function CopyableAddress({ address, label, copiedLabel, presentation = 'icon', display }: CopyableAddressProps) {
  if (presentation === 'link') {
    return <CopyAddressLink address={address} label={label} copiedLabel={copiedLabel} display={display} />
  }
  return (
    <span className={styles.line}>
      <AddressText address={address} />
      <CopyAddressButton address={address} label={label} copiedLabel={copiedLabel} />
    </span>
  )
}

function CopyAddressLink({
  address,
  label = 'Copy address',
  copiedLabel = 'Address copied',
  display,
}: CopyAddressButtonProps & { display?: string }) {
  const { copied, copy } = useCopyToClipboard()
  const text = display ?? shortAddress(address)
  return (
    <Tooltip variant="action" content={copied ? 'Copied' : 'Copy'}>
      {/* The address is the control, so its name carries the address too ("Copy address 0zk1qyk9...nce0") — a bare
          "Copy address" would hide which address from a screen reader. The full value stays on hover. */}
      <button
        type="button"
        className={styles.link}
        aria-label={`${copied ? copiedLabel : label} ${text}`}
        title={address}
        onClick={() => void copy(address)}
      >
        {text}
      </button>
    </Tooltip>
  )
}
