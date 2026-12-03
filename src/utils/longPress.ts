export interface LongPressPoint {
  clientX: number
  clientY: number
  target: EventTarget | null
}

/**
 * Creates touch long-press handlers that invoke `onTrigger` after `delayMs`
 * of stationary touch, while suppressing the trailing click on finger lift.
 */
export function createLongPressHandlers(
  onTrigger: (pt: LongPressPoint, event: PointerEvent) => void,
  delayMs = 450,
) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let startX = 0
  let startY = 0
  let pointerId: number | null = null
  let firedAt = 0

  function clear() {
    if (timer != null) {
      clearTimeout(timer)
      timer = null
    }
    pointerId = null
  }

  function onPointerDown(e: PointerEvent) {
    if (e.pointerType !== 'touch') return
    clear()
    pointerId = e.pointerId
    startX = e.clientX
    startY = e.clientY
    const target = e.target
    timer = setTimeout(() => {
      timer = null
      firedAt = Date.now()
      onTrigger({ clientX: startX, clientY: startY, target }, e)
    }, delayMs)
  }

  function onPointerMove(e: PointerEvent) {
    if (timer == null || e.pointerId !== pointerId) return
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
      clear()
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (e.pointerId === pointerId) clear()
  }

  function consumeSuppressedClick(): boolean {
    if (firedAt && Date.now() - firedAt < 450) {
      firedAt = 0
      return true
    }
    return false
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
    consumeSuppressedClick,
    cancel: clear,
  }
}
