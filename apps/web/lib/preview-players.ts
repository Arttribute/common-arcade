import { isBrowserGame, type GameDocument } from '@common-arcade/studio'

export function defaultPreviewPlayers(game: GameDocument): number {
  return isBrowserGame(game) ? (game.play?.seats.default ?? 1) : 2
}

/** Reconcile setup after a generated game changes its player contract. */
export function reconcilePreviewPlayers<
  T extends { seatId: string; label: string },
>(
  current: T[],
  game: GameDocument,
  create: (index: number) => T,
  exposed: { id: string; label: string }[] = [],
): T[] {
  const limits = isBrowserGame(game) ? game.play?.seats : undefined
  if (limits && exposed.length && exposed.length < limits.min)
    throw new Error(
      `This game requires ${limits.min} players, but its game code exposes ${exposed.length}. Ask Copilot to repair the player bridge.`,
    )
  const desired = limits
    ? Math.max(
        limits.min,
        Math.min(limits.max, current.length || limits.default),
      )
    : exposed.length || current.length || defaultPreviewPlayers(game)
  const count = exposed.length ? Math.min(desired, exposed.length) : desired
  return Array.from({ length: count }, (_, index) => {
    const controller = current[index] ?? create(index)
    const seat = exposed[index]
    return seat
      ? { ...controller, seatId: seat.id, label: seat.label }
      : controller
  })
}
