// ABOUTME: Hover/focus tooltip — centered (short copy) or rich (title, description, bullets). Matches armada-crowdfund.
// ABOUTME: Wrap the trigger (e.g. info icon button); popover is positioned above the trigger.

import { cloneElement, isValidElement, useState, useId, type ReactElement, type ReactNode, type KeyboardEvent } from 'react'
import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react'
import styles from './Tooltip.module.css'

/** Same gap the CSS anchor used: `bottom: calc(100% + 8px)`. */
const TOOLTIP_GAP_PX = 8

interface TooltipSimpleProps {
  variant: 'centered'
  content: string
  children: ReactNode
}

interface TooltipRichProps {
  variant: 'rich'
  /** Optional heading — omit when the trigger's own label already says what it's about. */
  title?: string
  description?: string
  bullets?: string[]
  children: ReactNode
}

export type TooltipProps = TooltipSimpleProps | TooltipRichProps

export function Tooltip(props: TooltipProps) {
  const [visible, setVisible] = useState(false)
  const tooltipId = useId()

  const show = () => setVisible(true)
  const hide = () => setVisible(false)
  const { refs, floatingStyles, isPositioned, placement: resolvedPlacement } = useFloating({
    open: visible,
    placement: 'top',
    strategy: 'absolute',
    middleware: [offset(TOOLTIP_GAP_PX), flip({ padding: TOOLTIP_GAP_PX }), shift({ padding: TOOLTIP_GAP_PX })],
    whileElementsMounted: autoUpdate,
  })

  const [side, align = 'center'] = resolvedPlacement.split('-')

  // Focus is already on the trigger inside (the wrapper isn't a Tab stop), so Escape just closes the tip.
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setVisible(false)
  }

  return (
    <span
      className={styles.wrapper}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={handleKeyDown}
      ref={refs.setReference}
    >
      {/* The trigger inside (a button) is the Tab stop, and its focus bubbles up to show the tip; it also carries the
          description, which on the wrapper never reached a screen reader. */}
      {describedByTip(props.children, visible ? tooltipId : undefined)}

      {visible && (
        <span
          id={tooltipId}
          ref={refs.setFloating}
          style={{ ...floatingStyles, visibility: isPositioned ? 'visible' : 'hidden' }}
          className={[
            styles.tooltip,
            styles.tail,
            isPositioned && styles.enter,
            props.variant === 'centered' ? styles.centered : styles.rich,
          ]
            .filter(Boolean)
            .join(' ')}
          role="tooltip"
          data-side={side}
          data-align={align}
        >
          {props.variant === 'centered' && (
            <p className={styles.centeredText}>{props.content}</p>
          )}

          {props.variant === 'rich' && (
            <>
              {props.title ? <p className={styles.title}>{props.title}</p> : null}
              {props.description && (
                <p className={styles.description}>{props.description}</p>
              )}
              {props.bullets && props.bullets.length > 0 && (
                <ul className={styles.bulletList}>
                  {props.bullets.map((b, i) => (
                    <li key={i} className={styles.bulletItem}>
                      <span className={styles.bulletDot} aria-hidden="true" />
                      <span className={styles.bulletText}>{b}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </span>
      )}
    </span>
  )
}

/** The trigger (the one child, a button) carries `aria-describedby`, merged with any description it already has. */
function describedByTip(children: ReactNode, tipId: string | undefined): ReactNode {
  if (!isValidElement(children)) return children
  const trigger = children as ReactElement<{ 'aria-describedby'?: string }>
  const describedBy = [trigger.props['aria-describedby'], tipId].filter(Boolean).join(' ')
  return cloneElement(trigger, { 'aria-describedby': describedBy || undefined })
}
