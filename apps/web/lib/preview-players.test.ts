import { expect, it } from 'vitest'
import type { GameDocument } from '@common-arcade/studio'
import {
  defaultPreviewPlayers,
  reconcilePreviewPlayers,
} from './preview-players'

const solo: GameDocument = {
  kind: 'browser',
  title: 'Solo',
  description: '',
  entryFile: 'index.html',
  files: [],
  play: {
    mode: 'realtime',
    seats: { min: 1, max: 1, default: 1 },
    maxDecisionsPerSecond: 10,
  },
}
const create = (index: number) => ({
  seatId: `seat-${index + 1}`,
  label: `Player ${index + 1}`,
  kind: 'human',
  strategy: 'Keep my selected strategy.',
})
it('drops the stale second controller after Copilot replaces a two-player draft with a solo game', () => {
  const first = create(0)
  expect(reconcilePreviewPlayers([first, create(1)], solo, create)).toEqual([
    first,
  ])
  expect(
    reconcilePreviewPlayers([first, create(1)], solo, create, [
      { id: 'solo-1', label: 'Pilot' },
    ]),
  ).toEqual([{ ...first, seatId: 'solo-1', label: 'Pilot' }])
})
it('uses one player for undeclared browser drafts and follows an explicit legacy bridge', () => {
  if (solo.kind !== 'browser') throw new Error('Browser fixture required')
  const legacy = { ...solo, play: undefined }
  expect(defaultPreviewPlayers(legacy)).toBe(1)
  expect(
    reconcilePreviewPlayers([create(0), create(1)], legacy, create, [
      { id: 'only', label: 'Only player' },
    ]),
  ).toHaveLength(1)
  expect(
    reconcilePreviewPlayers([create(0)], legacy, create, [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ]),
  ).toHaveLength(2)
})
it('preserves a valid multiplayer setup and still detects a broken required multiplayer bridge', () => {
  if (solo.kind !== 'browser') throw new Error('Browser fixture required')
  const multi = {
    ...solo,
    play: { ...solo.play!, seats: { min: 2, max: 4, default: 2 } },
  }
  const chosen = [create(0), create(1), create(2)]
  expect(reconcilePreviewPlayers(chosen, multi, create)).toEqual(chosen)
  expect(() =>
    reconcilePreviewPlayers(chosen, multi, create, [
      { id: 'one', label: 'One' },
    ]),
  ).toThrow('repair the player bridge')
})
