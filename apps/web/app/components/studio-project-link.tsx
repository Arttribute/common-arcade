'use client'

import { Loader2 } from 'lucide-react'
import Link, { useLinkStatus } from 'next/link'
import type { ComponentProps, ReactNode } from 'react'
import { warmStudioProject } from '../../lib/studio-data'
import { preloadStudioWorkspace } from './studio-workspace'

export function StudioProjectLink({
  projectId,
  ...props
}: ComponentProps<typeof Link> & { projectId: string }) {
  return (
    <Link
      {...props}
      prefetch={false}
      onNavigate={() => {
        warmStudioProject(projectId)
        preloadStudioWorkspace()
      }}
    />
  )
}

export function StudioLinkIndicator({ children }: { children?: ReactNode }) {
  const { pending } = useLinkStatus()
  return pending ? (
    <Loader2
      size={16}
      className="spin studio-link-pending"
      aria-label="Opening game"
    />
  ) : (
    children
  )
}
