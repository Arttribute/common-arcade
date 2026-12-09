# Inline build workspace

Copilot chat uses the shared `CommonsWindow` and `CodeFileBrowser` components
from `@agent-commons/ui`. The inline window displays actual tool status and
labels code with its saved revision. A completed game-write event refreshes
the source once. It does not simulate streamed code, provision another
computer or make model calls. Pending approvals keep the existing saved source.

The card opens Studio code, or the existing computer drawer for computer tools.
Completed turns retain a source snapshot in the current conversation view.
Recovered jobs show their existing tool events too. Source previews are bounded;
the full files remain in Studio. Normal text and image-only turns keep their
compact activity disclosure.

Test Arena player setup follows the saved game's player bounds after source
changes. A new solo game trims stale extra controllers while preserving the
first player's chosen controller and strategy. Legacy browser games without
player metadata start with one controller and reconcile with the observed
bridge. Required multiplayer contracts still report an actual broken bridge.
This prevents a stale second test player from creating an unnecessary agent.
