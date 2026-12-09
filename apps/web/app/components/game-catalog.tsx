'use client'
import type { GameManifest } from '@common-arcade/protocol'
import { useState } from 'react'
import Link from 'next/link'
import { Search, Users } from 'lucide-react'
import { legacyGameCovers } from '../lib/legacy-game-covers'
import { GameArtwork } from './game-artwork'
import { Tab, Tabs } from './ui/tabs'
import { Select, SelectOption } from './ui/select'
import { offersPaidHosting } from '../../lib/host-payments'
import { SwitchField } from './ui/switch'
import { PageHeader } from './page-header'

export function GameCatalog({
  games: catalog,
  initialPaidOnly = false,
}: {
  games: (GameManifest & { isFeatured?: boolean; publishedAt?: string })[]
  initialPaidOnly?: boolean
}) {
  const games = catalog.map((game) => ({
    ...game,
    metadata: {
      ...game.metadata,
      thumbnail: game.metadata.thumbnail || legacyGameCovers[game.metadata.id],
    },
  }))
  const [players, setPlayers] = useState('all')
  const [paidOnly, setPaidOnly] = useState(initialPaidOnly)
  const [query, setQuery] = useState(''),
    [mode, setMode] = useState('all'),
    [order, setOrder] = useState('newest')
  const filtered = games.filter(
    (g) =>
      (!paidOnly || offersPaidHosting(g)) &&
      (players === 'all' ||
        (players === 'solo' ? g.spec.seats.max === 1 : g.spec.seats.max > 1)) &&
      (mode === 'all' || g.spec.mode === mode) &&
      `${g.metadata.title} ${g.metadata.summary} ${g.metadata.tags.join(' ')}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  const visible = filtered.sort((a, b) => {
    if (order === 'az') return a.metadata.title.localeCompare(b.metadata.title)
    if (order === 'za') return b.metadata.title.localeCompare(a.metadata.title)
    // Games without a publish date (built-in examples) sort after dated ones.
    const byDate = (a.publishedAt ?? '').localeCompare(b.publishedAt ?? '')
    if (!a.publishedAt !== !b.publishedAt) return a.publishedAt ? -1 : 1
    return order === 'oldest' ? byDate : -byDate
  })
  const featured = games.filter((game) => game.isFeatured)
  return (
    <>
      <PageHeader
        title="Explore the arcade"
        description="New worlds, friendly rivals, and games made by people and agents."
      />
      <div className="catalog shell">
        {!paidOnly &&
          !query &&
          mode === 'all' &&
          players === 'all' &&
          featured.length > 0 && (
            <section className="catalog-featured" aria-label="Featured games">
              {featured.map((game) => (
                <Link
                  key={game.metadata.id}
                  href={`/games/${game.metadata.id}`}
                  className="feature-game"
                >
                  <GameArtwork
                    title={game.metadata.title}
                    src={game.metadata.thumbnail}
                    mode={game.spec.mode}
                  />
                  <div>
                    <h2>{game.metadata.title}</h2>
                    <p>{game.metadata.summary}</p>
                  </div>
                </Link>
              ))}
            </section>
          )}
        <div className="catalog-toolbar">
          <label className="catalog-search">
            <Search size={16} aria-hidden />
            <input
              type="search"
              aria-label="Search games"
              placeholder="Search games"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Tabs
            value={mode}
            onValueChange={setMode}
            ariaLabel="Game type"
            className="catalog-filters"
          >
            {[
              ['all', 'All games'],
              ['realtime', 'Real time'],
              ['turn-based', 'Turn based'],
              ['simultaneous', 'Simultaneous'],
              ['hybrid', 'Hybrid'],
            ]
              .filter(
                ([id]) => id === 'all' || games.some((g) => g.spec.mode === id),
              )
              .map(([id, label]) => (
                <Tab key={id} value={id!}>
                  {label}
                </Tab>
              ))}
          </Tabs>
          <Select
            value={players}
            onValueChange={setPlayers}
            ariaLabel="Players"
          >
            <SelectOption value="all" title="All players" />
            <SelectOption value="solo" title="Solo" />
            <SelectOption value="multiplayer" title="Multiplayer" />
          </Select>
          <Select value={order} onValueChange={setOrder} ariaLabel="Sort games">
            <SelectOption value="newest" title="Newest" />
            <SelectOption value="oldest" title="Oldest" />
            <SelectOption value="az" title="Name: A–Z" />
            <SelectOption value="za" title="Name: Z–A" />
          </Select>
        </div>
        <SwitchField
          checked={paidOnly}
          onCheckedChange={setPaidOnly}
          label="Games with paid hosting"
        />
        {paidOnly && (
          <p className="field-hint">
            Published games that offer stakes or sponsored prizes. Available
            networks are checked when you host.
          </p>
        )}
        <section className="catalog-grid" aria-label="Games">
          {visible.map((game) => (
            <Link
              className="catalog-card"
              href={`/games/${game.metadata.id}`}
              key={game.metadata.id}
            >
              <GameArtwork
                title={game.metadata.title}
                src={game.metadata.thumbnail}
                mode={game.spec.mode}
              />
              <div className="catalog-card-info">
                <div>
                  <h3>{game.metadata.title}</h3>
                  <p>{game.metadata.summary}</p>
                </div>
              </div>
              <div className="catalog-card-meta">
                <span>{game.spec.mode.replaceAll('-', ' ')}</span>
                <span>
                  <Users size={12} />
                  {game.spec.seats.min === game.spec.seats.max
                    ? game.spec.seats.max
                    : `${game.spec.seats.min}–${game.spec.seats.max}`}{' '}
                  {game.spec.seats.max === 1 ? 'player · Solo' : 'players'}
                </span>
              </div>
            </Link>
          ))}
        </section>
        {!visible.length && (
          <div className="catalog-empty">
            <Search size={26} />
            <h2>
              {games.length
                ? 'No games found'
                : 'The next great game could be yours.'}
            </h2>
            <p>
              {games.length
                ? 'Try a different name or game type.'
                : 'Create a game in Studio and share it with the arcade.'}
            </p>
            {games.length ? (
              <button
                className="secondary"
                onClick={() => {
                  setPlayers('all')
                  setQuery('')
                  setMode('all')
                  setPaidOnly(false)
                }}
              >
                Clear filters
              </button>
            ) : (
              <Link className="primary" href="/studio">
                Create a game
              </Link>
            )}
          </div>
        )}
      </div>
    </>
  )
}
