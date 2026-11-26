// ABOUTME: SettingsModal — the Settings overlay (opened from the topbar gear). Renders over the dashboard like the tx flows: logo + centered "Settings" title + close chrome on the amber-blur FlowModalOverlay backdrop.
// ABOUTME: Content: Private wallet (incl. Restore from backup) / Notes (only when a token needs merging) / Preferences / History / Advanced; auxiliary dialogs open via local state.

import { useEffect, useState, type ChangeEvent } from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { XMarkIcon } from '@heroicons/react/24/outline'
import { ArmadaLogo, Button, FlowModalOverlay } from '@/design'
import { useFlowExit } from '@/components/flow/useFlowExit'
import { Card } from '@/components/ui'
import {
  ClearHistoryDialog,
  RecoverySecretExportDialog,
  ResetWalletDialog,
} from '@/components/settings'
import { useShieldedWallet } from '@/hooks/useShieldedWallet'
import { useNoteCounts } from '@/hooks/useNoteCounts'
import { useMergeNotes } from '@/hooks/useMergeNotes'
import { MERGE_SUGGEST_NOTE_COUNT, mergeTokenSymbol, type MergeToken } from '@/lib/shielded/merge-intent'
import { lockReasonAtom, openModalAtom, restoreEntryAtom } from '@/state/ui'
import { preferencesAtom, type AutoLockMinutes } from '@/state/preferences'
import { txNoticeStyleAtom, type TxNoticeStyle } from '@/state/txNotices'
import {
  activeShieldedWalletIdAtom,
  autoLockDeadlineAtom,
  shieldedUsdcSpendableAtom,
  yieldSharesAtom,
} from '@/state/wallet'
import { historyRecoveryAtom, historyRecoveryTriggerAtom } from '@/state/history'
import { clearHistoryCheckpoint } from '@/lib/shielded/history-checkpoint'
import { cleanEnv, getNetworkMode } from '@/config/network'
import styles from './SettingsModal.module.css'

const APP_VERSION = cleanEnv(import.meta.env.VITE_APP_VERSION as string | undefined)

const AUTO_LOCK_OPTIONS: ReadonlyArray<AutoLockMinutes> = [5, 15, 30]
// Where a tx's outcome is announced; a tx in flight always shows in the header pill.
const TX_NOTICE_STYLE_OPTIONS: ReadonlyArray<{ value: TxNoticeStyle; label: string }> = [
  { value: 'toast', label: 'Pop-up' },
  { value: 'pill', label: 'In the header' },
]

export function SettingsModal() {
  const [openModal, setOpenModal] = useAtom(openModalAtom)
  const isOpen = openModal === 'settings'

  const { state, lock } = useShieldedWallet()
  const [prefs, setPrefs] = useAtom(preferencesAtom)
  const setLockReason = useSetAtom(lockReasonAtom)
  const setRestoreEntry = useSetAtom(restoreEntryAtom)
  const [txNoticeStyle, setTxNoticeStyle] = useAtom(txNoticeStyleAtom)
  const [exportOpen, setExportOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false)
  const activeWalletId = useAtomValue(activeShieldedWalletIdAtom)
  const recovery = useAtomValue(historyRecoveryAtom)
  const setTrigger = useSetAtom(historyRecoveryTriggerAtom)

  const walletUnlocked = state?.status === 'unlocked'
  const isScanning = recovery.state === 'scanning'

  // Tokens spread across enough notes to block spends — each gets a "Merge" (note consolidation).
  const usdcBalance = useAtomValue(shieldedUsdcSpendableAtom)
  const sharesBalance = useAtomValue(yieldSharesAtom)
  const noteCounts = useNoteCounts(isOpen && walletUnlocked, `${usdcBalance ?? ''}:${sharesBalance ?? ''}`)
  const { openMerge } = useMergeNotes()
  const fragmented = (['usdc', 'shares'] as const)
    .map((token: MergeToken) => ({ token, notes: noteCounts?.[token] ?? 0 }))
    .filter(({ notes }) => notes >= MERGE_SUGGEST_NOTE_COUNT)

  // Route the close through useFlowExit so the overlay fades + the panel sinks before unmounting.
  // The atom stays set (isOpen true) until the animation completes; reduced motion closes instantly.
  const { exiting, requestClose: close } = useFlowExit(() => setOpenModal(null))

  function handleRescan() {
    // Re-scan: drop the per-wallet checkpoint so useHistoryRecovery walks from the hub deploy
    // block again, then bump the epoch to fire the effect. The user's existing rows stay in
    // place; the dedup guard inside runScanAndPersist prevents duplicates.
    if (activeWalletId) clearHistoryCheckpoint(activeWalletId)
    setTrigger((prev) => ({ id: prev.id + 1, silent: false }))
  }

  if (!isOpen) return null

  return (
    <FlowModalOverlay label="Settings" exiting={exiting} onClose={close}>
      <div className={[styles.shell, exiting && styles.shellExiting].filter(Boolean).join(' ')}>
        <header className={styles.header}>
          <div className={styles.logoSlot}>
            <ArmadaLogo variant="mark" markTone="white" className={styles.logo} />
          </div>
          <div className={styles.titleWrap}>
            <h1 className={styles.title}>Settings</h1>
          </div>
          <button type="button" className={styles.close} onClick={close} aria-label="Close">
            <XMarkIcon className={styles.closeIcon} strokeWidth={1.5} aria-hidden />
          </button>
        </header>

        <div className={styles.body}>
          <Card className={styles.section}>
            <h3 className={styles.sectionTitle}>Private wallet</h3>
            <ul className={styles.rows}>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Status</div>
                <div className={styles.rowValue}>
                  {state?.status === 'unlocked' ? 'Unlocked' : state?.status === 'locked' ? 'Locked' : 'No wallet'}
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Lock now</div>
                <div className={styles.rowAction}>
                  <Button
                    variant="secondary"
                    size="sm"
                    showIcon={false}
                    label="Lock"
                    onClick={() => {
                      // Record why it locked (state/ui::lockReasonAtom) before locking.
                      setLockReason('manual')
                      lock()
                    }}
                    disabled={!walletUnlocked}
                  />
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Recovery secret</div>
                <div className={styles.rowAction}>
                  <Button
                    variant="secondary"
                    size="sm"
                    showIcon={false}
                    label="Export"
                    onClick={() => setExportOpen(true)}
                    disabled={!walletUnlocked}
                  />
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Restore from backup</div>
                <div className={styles.rowAction}>
                  {/* Opens the restore modal (backup file or recovery secret) in Settings' place. Only while locked or
                      with no wallet: restoring while signed in would swap the active wallet out from under the user. */}
                  <Button
                    variant="secondary"
                    size="sm"
                    showIcon={false}
                    label="Restore…"
                    onClick={() => {
                      setRestoreEntry({ view: 'restore' })
                      setOpenModal('restore')
                    }}
                    disabled={walletUnlocked}
                  />
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Reset private wallet</div>
                <div className={styles.rowAction}>
                  <Button
                    variant="secondary"
                    size="sm"
                    showIcon={false}
                    label="Reset…"
                    onClick={() => setResetOpen(true)}
                    disabled={!state}
                  />
                </div>
              </li>
            </ul>
          </Card>

          {fragmented.length > 0 ? (
            <Card className={styles.section}>
              <h3 className={styles.sectionTitle}>Notes</h3>
              <ul className={styles.rows}>
                {fragmented.map(({ token, notes }) => (
                  <li key={token} className={styles.row}>
                    <div className={styles.rowLabel}>
                      {`${mergeTokenSymbol(token)} — ${notes} notes`}
                      <div className={styles.rowSubLabel}>
                        Spread across many small notes, larger withdrawals and vault actions can fail.
                        Merging combines them into fewer notes for a small fee.
                      </div>
                    </div>
                    <div className={styles.rowAction}>
                      <Button
                        variant="secondary"
                        size="sm"
                        showIcon={false}
                        label="Merge"
                        onClick={() => openMerge({ token })}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card className={styles.section}>
            <h3 className={styles.sectionTitle}>Preferences</h3>
            <ul className={styles.rows}>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Auto-lock after</div>
                <div className={styles.rowAction}>
                  <select
                    aria-label="Auto-lock timer"
                    className={styles.select}
                    value={prefs.autoLockMinutes}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                      setPrefs({ ...prefs, autoLockMinutes: Number(e.target.value) as AutoLockMinutes })
                    }
                  >
                    {AUTO_LOCK_OPTIONS.map(min => (
                      <option key={min} value={min}>
                        {min} minutes
                      </option>
                    ))}
                  </select>
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Time until auto-lock</div>
                <div className={styles.rowValue}>
                  <AutoLockCountdown />
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Show transaction updates</div>
                <div className={styles.rowAction}>
                  <select
                    aria-label="Transaction updates"
                    className={styles.select}
                    value={txNoticeStyle}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setTxNoticeStyle(e.target.value as TxNoticeStyle)}
                  >
                    {TX_NOTICE_STYLE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            </ul>
          </Card>

          <Card className={styles.section}>
            <h3 className={styles.sectionTitle}>History</h3>
            <ul className={styles.rows}>
              <li className={styles.row}>
                <div className={styles.rowLabel}>
                  Re-scan history from chain
                  <div className={styles.rowSubLabel}>
                    Re-fetches your shielded-pool activity from the hub chain. Useful if records
                    seem to be missing — chain history is the source of truth.
                  </div>
                </div>
                <div className={styles.rowAction}>
                  <Button
                    variant="secondary"
                    size="sm"
                    showIcon={false}
                    label={isScanning ? 'Scanning…' : 'Re-scan'}
                    onClick={handleRescan}
                    disabled={!walletUnlocked || isScanning}
                  />
                </div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>
                  Clear local history
                  <div className={styles.rowSubLabel}>
                    Removes the local activity log. Your wallet and funds are untouched. Chain
                    history is rebuilt automatically on the next scan.
                  </div>
                </div>
                <div className={styles.rowAction}>
                  <Button
                    variant="secondary"
                    size="sm"
                    showIcon={false}
                    label="Clear…"
                    onClick={() => setClearHistoryOpen(true)}
                    disabled={!walletUnlocked}
                  />
                </div>
              </li>
            </ul>
          </Card>

          <Card className={styles.section}>
            <h3 className={styles.sectionTitle}>Advanced</h3>
            <ul className={styles.rows}>
              <li className={styles.row}>
                <div className={styles.rowLabel}>Network</div>
                <div className={styles.rowValue}>{getNetworkMode()}</div>
              </li>
              <li className={styles.row}>
                <div className={styles.rowLabel}>App version</div>
                <div className={styles.rowValue}>{APP_VERSION ?? 'dev'}</div>
              </li>
            </ul>
          </Card>
        </div>
      </div>

      <RecoverySecretExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      <ResetWalletDialog open={resetOpen} onClose={() => setResetOpen(false)} />
      <ClearHistoryDialog open={clearHistoryOpen} onClose={() => setClearHistoryOpen(false)} />
    </FlowModalOverlay>
  )
}

/**
 * Live countdown to the next auto-lock. Reads `autoLockDeadlineAtom` (written by `useAutoLock`
 * on each user-activity reset). Ticks every 10s — finer-grained ticking isn't useful at minute
 * granularity. Returns '—' when no timer is armed (wallet missing/locked).
 */
function AutoLockCountdown() {
  const deadline = useAtomValue(autoLockDeadlineAtom)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (deadline == null) return
    const t = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => window.clearInterval(t)
  }, [deadline])
  if (deadline == null) return <>—</>
  const remaining = Math.max(0, deadline - now)
  if (remaining <= 0) return <>Locking now…</>
  const minutes = Math.ceil(remaining / 60_000)
  return <>{minutes === 1 ? 'Less than a minute' : `${minutes} minutes`}</>
}
