import { GAME_SOURCE_LIMITS } from '@common-arcade/protocol'
import { isManagedBrowserGame, type StudioProject } from '@common-arcade/studio'
import { z } from 'zod'

export const liveGameEdits = z
  .object({
    baseRevision: z.number().int().positive(),
    edits: z
      .array(
        z
          .object({
            path: z.string().min(1).max(160),
            find: z.string().min(1).max(GAME_SOURCE_LIMITS.sourceBytes),
            replace: z.string().max(GAME_SOURCE_LIMITS.sourceBytes),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict()

/** Build a candidate in memory. The normal game write validates the full
 * document, including rules, assets and the presentation, before saving. */
export function editLiveGame(project: StudioProject, input: unknown) {
  const { baseRevision, edits } = liveGameEdits.parse(input)
  if (baseRevision !== project.revision)
    throw new Error(
      'Stale edit. Read the current project and retry against its revision.',
    )
  const document = project.document
  if (!isManagedBrowserGame(document))
    throw new Error(
      'Use arcade_write_live_game to create a managed game first.',
    )
  const files = document.files.map((file) => ({ ...file }))
  for (const { path, find, replace } of edits) {
    const file = files.find((candidate) => candidate.path === path)
    if (!file)
      throw new Error(
        `No file named ${path}. Read the project for exact paths.`,
      )
    const index = file.content.indexOf(find)
    if (index === -1 || file.content.indexOf(find, index + 1) !== -1)
      throw new Error(
        `Edit in ${path} must match exactly once. Read the file and include unique context.`,
      )
    // Replacement text is literal, including JavaScript template and dollar syntax.
    file.content =
      file.content.slice(0, index) +
      replace +
      file.content.slice(index + find.length)
    if (file.content.length > GAME_SOURCE_LIMITS.sourceBytes)
      throw new Error(`Edited file ${path} exceeds the source limit.`)
  }
  if (
    files.every(
      (file, index) => file.content === document.files[index]!.content,
    )
  )
    throw new Error('The edits did not change any source files.')
  return { ...document, files }
}
