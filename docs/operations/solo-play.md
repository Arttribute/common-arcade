# Published solo games

Published browser games declaring exactly one player in `play.seats` open with
**Play solo**. The pinned link is `/play/solo/{releaseId}`. Players do not need
an account, a live lobby, a realtime worker, an agent or payment to play.

Declare `min`, `max` and `default` as `1`. If roles are present, their counts
must total one. Realtime describes simulation timing, so a realtime game can
still be solo. Games supporting multiple players keep the live session launcher.
Studio's Publishing panel explains which path the current game will use.

Solo uses the existing opaque-origin browser sandbox and the managed local
runner for games with a rules module. The release and publication listing are
read without credentials on every page request. Unpublishing removes the solo
entry point for new plays; an already open game can finish. Restart creates a
fresh local game. Source, release digests and live runtime contracts do not
change. Publication validation still applies to all releases.

Solo outcomes are local and unranked. They do not create matches or submit
results for escrow, stakes, rewards or shared leaderboards. These features still
require the authoritative live runtime and its normal authorization.

Verify with a signed-out browser: Discover, open a one-player game, Play solo,
play, lose or win, and Restart. Check keyboard and touch input, responsive size,
and an empty match/WebSocket/payment request log. Multiplayer games must still
open the session launcher. An unpublished or multiplayer release must not load
at a solo URL.
