'use client'
import { useRef, useState, type ReactNode } from 'react'
import { ImageIcon, Loader2, Sparkles, Upload, X } from 'lucide-react'
import { GAME_ASSET_ACCEPT } from '../../lib/asset-upload'
import type { GameAssetRole } from '../../lib/game-assets'

export type StudioAssetActionsProps = {
  onUpload: (files: File[]) => Promise<void>
  onGenerate: (
    prompt: string,
    role: GameAssetRole,
  ) => Promise<'created' | 'pending'>
  disabled?: boolean
  generateDisabledReason?: string
  manualApproval?: boolean
}

export function StudioAssetActions({
  children,
  empty,
  onUpload,
  onGenerate,
  disabled,
  generateDisabledReason,
  manualApproval,
}: StudioAssetActionsProps & { children: ReactNode; empty: boolean }) {
  const picker = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const locked = useRef(false)
  const [dragging, setDragging] = useState(false)
  const [working, setWorking] = useState<'upload' | 'generate' | ''>('')
  const [generateOpen, setGenerateOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [role, setRole] = useState<GameAssetRole>('character')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const busy = disabled || Boolean(working)
  async function upload(files: File[]) {
    if (busy || locked.current || !files.length) return
    locked.current = true
    setWorking('upload')
    setError('')
    setNotice('')
    try {
      await onUpload(files)
      setNotice(
        files.length === 1
          ? 'Asset saved to your project.'
          : 'Assets saved to your project.',
      )
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Upload failed.')
    } finally {
      locked.current = false
      setWorking('')
    }
  }
  return (
    <div
      className={`studio-asset-add ${dragging ? 'is-dragging' : ''}`}
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        dragDepth.current++
        if (!busy) setDragging(true)
      }}
      onDragLeave={(event) => {
        event.preventDefault()
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0
          setDragging(false)
        }
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = busy ? 'none' : 'copy'
      }}
      onDrop={(event) => {
        event.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        void upload(Array.from(event.dataTransfer.files))
      }}
    >
      <input
        ref={picker}
        type="file"
        aria-label="Upload project assets"
        accept={GAME_ASSET_ACCEPT}
        multiple
        hidden
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          void upload(files)
        }}
      />
      <div className={`studio-asset-add-controls ${empty ? 'is-empty' : ''}`}>
        {empty && (
          <>
            <ImageIcon size={30} strokeWidth={1.25} />
            <h3>Bring your game to life</h3>
            <p>Upload artwork or sound, or create a new image.</p>
          </>
        )}
        <div className="studio-asset-add-buttons">
          <button
            type="button"
            className="studio-asset-upload"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            {working === 'upload' ? (
              <Loader2 size={16} className="spin" />
            ) : (
              <Upload size={16} />
            )}
            {working === 'upload' ? 'Uploading…' : 'Upload asset'}
          </button>
          <button
            type="button"
            aria-expanded={generateOpen}
            disabled={busy}
            onClick={() => {
              setGenerateOpen(!generateOpen)
              setError('')
              setNotice('')
            }}
          >
            <Sparkles size={16} /> Generate image
          </button>
        </div>
        <small>
          {dragging
            ? 'Drop files to add them'
            : empty
              ? 'Or drop files here. Images and sounds, up to 25 MB each.'
              : 'Or drop images and sounds here.'}
        </small>
      </div>
      {generateOpen && (
        <form
          className="studio-asset-generate"
          onSubmit={async (event) => {
            event.preventDefault()
            if (
              busy ||
              locked.current ||
              generateDisabledReason ||
              !prompt.trim()
            )
              return
            locked.current = true
            setWorking('generate')
            setError('')
            setNotice('')
            try {
              const result = await onGenerate(prompt.trim(), role)
              setNotice(
                result === 'pending'
                  ? 'Review and approve the image in the conversation.'
                  : 'Image saved to your project.',
              )
              setGenerateOpen(false)
              setPrompt('')
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : 'Could not create the image.',
              )
            } finally {
              locked.current = false
              setWorking('')
            }
          }}
        >
          <header>
            <strong>Create an image</strong>
            <button
              type="button"
              aria-label="Close image generator"
              disabled={busy}
              onClick={() => setGenerateOpen(false)}
            >
              <X size={16} />
            </button>
          </header>
          <label htmlFor="studio-image-prompt">
            What would you like to create?
          </label>
          <textarea
            id="studio-image-prompt"
            autoFocus
            placeholder="A friendly space robot with a transparent background"
            maxLength={7000}
            value={prompt}
            disabled={busy}
            onChange={(event) => setPrompt(event.target.value)}
          />
          <div className="studio-asset-generate-footer">
            <label>
              Use as{' '}
              <select
                value={role}
                disabled={busy}
                onChange={(event) =>
                  setRole(event.target.value as GameAssetRole)
                }
              >
                <option value="character">Character</option>
                <option value="background">Background</option>
                <option value="other">Artwork</option>
                <option value="sprite-sheet">Sprite sheet</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={
                busy || Boolean(generateDisabledReason) || !prompt.trim()
              }
            >
              {working === 'generate' && <Loader2 size={15} className="spin" />}
              {working === 'generate'
                ? manualApproval
                  ? 'Preparing proposal…'
                  : 'Creating image…'
                : manualApproval
                  ? 'Prepare image'
                  : 'Generate'}
            </button>
          </div>
          <small>
            {generateDisabledReason ||
              (manualApproval
                ? 'Review the proposal before creating the image. Uses Commons credits.'
                : 'One image. Uses Commons credits.')}
          </small>
        </form>
      )}
      {working && (
        <p role="status" className="studio-asset-add-status">
          {working === 'upload'
            ? 'Saving files to your project…'
            : manualApproval
              ? 'Preparing your image proposal…'
              : 'Creating your image. It will appear here when ready.'}
        </p>
      )}
      {error && (
        <p role="alert" className="studio-asset-add-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="studio-asset-add-status">
          {notice}
        </p>
      )}
      {children}
    </div>
  )
}
