import { isBrowserGame, type GameDocument } from '@common-arcade/studio'

/** Simulation tempo (realtime/turn-based) is independent of player count. */
export function supportsSoloPlay(document: GameDocument): boolean {
  if (!isBrowserGame(document)) return false
  const play = document.play
  return Boolean(
    play &&
    play.seats.min === 1 &&
    play.seats.max === 1 &&
    play.seats.default === 1 &&
    (!play.roles ||
      play.roles.reduce((sum, role) => sum + role.count, 0) === 1),
  )
}
