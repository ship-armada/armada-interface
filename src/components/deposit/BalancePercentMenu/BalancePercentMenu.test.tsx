// ABOUTME: Tests for BalancePercentMenu — a keyboard pick applies the portion and hands focus back to the balance, not <body>.
// ABOUTME: (Pointer opens keep the amount field focused; jsdom can't reproduce pointer focus faithfully, so that's left to manual tests.)

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { BalancePercentMenu } from './BalancePercentMenu'

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

function renderMenu(onPick = vi.fn()) {
  render(
    <BalancePercentMenu label="Balance 10 USDC, choose a portion" onPick={onPick}>
      <span>10.00</span>
    </BalancePercentMenu>,
  )
  return { onPick, trigger: screen.getByRole('button', { name: /choose a portion/ }) }
}

describe('<BalancePercentMenu>', () => {
  it('opened from the keyboard, picking a portion applies it and returns focus to the balance', async () => {
    const { onPick, trigger } = renderMenu()
    trigger.focus()
    // Enter / Space on a button fires a click with no pointer behind it (detail 0).
    fireEvent.click(trigger, { detail: 0 })
    await settle()
    const half = screen.getByRole('menuitem', { name: '50% of balance' })
    half.focus()
    fireEvent.keyDown(half, { key: 'Enter' })
    await settle()
    expect(onPick).toHaveBeenCalledWith(0.5)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

})
