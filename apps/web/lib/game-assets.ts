export type GameAssetRole =
  'character' | 'background' | 'sprite-sheet' | 'sound' | 'other'
export type GameAttachment = {
  fileId: string
  useInGame?: boolean
  role?: GameAssetRole
}
export type GameAsset = {
  id: string
  name: string
  role: GameAssetRole
  mimeType: string
  url: string
  sizeBytes?: number
}
