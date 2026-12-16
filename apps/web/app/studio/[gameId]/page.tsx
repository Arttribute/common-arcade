import { notFound } from 'next/navigation'
import { StudioWorkspace } from '../../components/studio-workspace'
export default async function GameStudioPage({
  params,
  searchParams,
}: {
  params: Promise<{ gameId: string }>
  searchParams: Promise<{ session?: string; agent?: string; run?: string }>
}) {
  const [{ gameId }, query] = await Promise.all([params, searchParams])
  if (!/^prj_[a-zA-Z0-9]+$/.test(gameId)) notFound()
  // Recents deep-link into a specific copilot conversation or playtest.
  return (
    <StudioWorkspace
      projectId={gameId}
      initialSession={
        typeof query.session === 'string' && typeof query.agent === 'string'
          ? { sessionId: query.session, agentId: query.agent }
          : undefined
      }
      initialRunId={typeof query.run === 'string' ? query.run : undefined}
    />
  )
}
