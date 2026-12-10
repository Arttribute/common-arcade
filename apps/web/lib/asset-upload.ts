import { uploadCommonsFile } from './file-upload'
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
      const uploaded = await uploadCommonsFile(file)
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
