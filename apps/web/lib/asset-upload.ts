import { sessionFetch } from './session-client'
import { arcade } from './api'
import type { GameAsset } from './game-assets'

export const GAME_ASSET_ACCEPT = '.png,.jpg,.jpeg,.webp,.mp3,.wav,.ogg'

export async function uploadGameAssets(
  projectId: string,
  files: File[],
  onAdded: (asset: GameAsset) => void,
) {
  if (files.length > 20) throw new Error('Upload up to 20 files at a time.')
  const errors: string[] = []
  for (const file of files) {
    try {
      if (!/\.(png|jpe?g|webp|mp3|wav|ogg)$/i.test(file.name))
        throw new Error('Choose a PNG, JPG, WebP, MP3, WAV or Ogg file.')
      if (file.size > 4 * 1024 * 1024)
        throw new Error('Files must be 4 MB or smaller.')
      const form = new FormData()
      form.append('files', file)
      const response = await sessionFetch('/api/files/upload', {
        method: 'POST',
        body: form,
      })
      const result = await response.json()
      if (!response.ok)
        throw new Error(result.detail ?? result.message ?? 'Upload failed.')
      const uploaded = (result.data ?? result)[0]
      if (!uploaded?.fileId) throw new Error('Upload did not return a file.')
      const asset = await arcade<GameAsset>(`projects/${projectId}/assets`, {
        fileId: uploaded.fileId,
        role: /\.(mp3|wav|ogg)$/i.test(file.name) ? 'sound' : 'other',
      })
      onAdded(asset)
    } catch (error) {
      errors.push(
        `${file.name}: ${error instanceof Error ? error.message : 'Upload failed.'}`,
      )
    }
  }
  if (errors.length) throw new Error(errors.join('\n'))
}
