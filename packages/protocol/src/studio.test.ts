import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import vector from '../../../tests/protocol-vectors/game-source-bytes.json' with { type: 'json' }
import {
  browserGameDocumentSchema,
  emptyBrowserDocument,
  gameDocumentSchema,
  gameSourceBytes,
} from './index.js'

describe('browser game size limits', () => {
  it('counts UTF-8 file contents across files before JSON escaping', () => {
    expect(gameSourceBytes(vector.files)).toBe(vector.sourceBytes)
    const files = vector.files.map(({ path, content }) => ({
      path,
      content: content.repeat(12_000),
    }))
    const game = {
      ...emptyBrowserDocument,
      files,
      description: 'A game with a full source budget.',
      thumbnail: 'https://example.org/cover.webp',
    }
    expect(gameSourceBytes(files)).toBe(120_000)
    expect(gameDocumentSchema.safeParse(game).success).toBe(true)
    const over = gameDocumentSchema.safeParse({
      ...game,
      files: [...files, { path: 'extra.js', content: 'x' }],
    })
    expect(over.error?.issues).toMatchObject([
      { path: ['files'], message: expect.stringContaining('120,001 bytes') },
    ])
  })

  it('reports a single actionable error for one oversized file and retains the JSON Schema limit', () => {
    const result = gameDocumentSchema.safeParse({
      ...emptyBrowserDocument,
      files: [{ path: 'index.html', content: 'x'.repeat(120_001) }],
    })
    expect(result.error?.issues).toMatchObject([
      { path: ['files'], message: expect.stringContaining('Project assets') },
    ])
    expect(z.toJSONSchema(browserGameDocumentSchema)).toMatchObject({
      properties: {
        files: {
          maxItems: 60,
          items: { properties: { content: { maxLength: 120_000 } } },
        },
      },
    })
  })

  it('bounds artwork, metadata and the encoded request independently of source', () => {
    const thumbnail = 'data:image/webp;base64,' + 'A'.repeat(80_000)
    const validate = (patch: object) =>
      gameDocumentSchema.safeParse({
        ...emptyBrowserDocument,
        thumbnail,
        ...patch,
      }).error?.issues[0]
    expect(
      validate({ thumbnail: thumbnail + 'A'.repeat(10_000) })?.path,
    ).toEqual(['thumbnail'])
    expect(
      validate({ dependencies: { ['a'.repeat(50_000)]: '1.0.0' } })?.message,
    ).toContain('metadata')
    expect(
      validate({
        files: [{ path: 'index.html', content: '\n'.repeat(100_000) }],
      })?.message,
    ).toContain('request limit')
  })
})
