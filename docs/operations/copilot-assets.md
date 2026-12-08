# Copilot models and game assets

Studio uses GPT-6.2 Sol for new agents and runs without an explicit model
selection. The model picker retains Astra and other configured models.
`ARCADE_AGENT_MODEL_PROVIDER` and `ARCADE_AGENT_MODEL_ID` override the default.
The picker obtains the effective default from the control API.
The web composer enables game asset roles only when that API advertises its
image model. During a gradual deployment, older APIs continue to receive plain
file references, and an absent asset-list route does not surface an error.

## Uploaded assets

### Studio workspace

Studio opens with the playable game filling the canvas. A small file picker
switches between the game, artwork, sound and source. Files, notes, history and
settings open as collapsible panels. The copilot starts as a compact composer
and can expand into a conversation or minimize completely. The Assets gallery
shows project artwork and sound together.

Switching views keeps the game frame mounted and pauses any automatic AI
playtest. Collapsing chat preserves drafts and attachments. Browsing assets
makes no generation calls. Editing an asset drafts a prompt; the normal
approval and cost controls apply when sent.

Project assets has **Upload asset** and **Generate image** actions, including a
drop zone. Uploads save directly to the project without a copilot turn. Image
generation accepts a short description and a role, reuses the existing copilot
job and its approval mode, and stays in the gallery. Manual image proposals show
the description and a **Create image** action. Adding artwork does not restart
the playable game or clear a chat draft.

PNG, JPEG, WebP, MP3, WAV and Ogg uploads are limited to 4 MB each. Files can
also be attached in the composer; choose **Reference only** there for documents
and material the game should not host.

When the request starts, Arcade authorizes the original Library file as the
signed-in caller and copies game assets into its existing S3-compatible object
store. Content is deduplicated per owner. Project membership determines who
can list, attach or remove assets. Source bytes and signed Library URLs are
never inserted into model context or game source.

The Project panel lists active assets. Copilot reads their exact stable URLs;
game proposals and writes must reference them in HTML, JavaScript or CSS.
Published games use those same URLs. Opaque asset URLs are playable resources,
so use Reference only for private chat material. Removing an asset from a
project preserves immutable bytes used by earlier revisions and releases.

Images and sounds are delivered directly by object storage through short-lived
signed redirects. The stable Arcade URL is cached for five minutes, shorter
than the signed URL lifetime. Actual object responses can be cached immutably.
This avoids proxying media bodies through Lambda and Vercel. Set
`ARCADE_ASSETS_BUCKET` to use a separate bucket; otherwise Arcade uses its
existing recordings bucket and permissions.

## Generated artwork and costs

The scoped `arcade_generate_asset` tool uses GPT Image 2.6 Sunburst, medium
quality, one image per call. Characters and sprite sheets request transparent
PNG. It can transform project images using their authorized Library originals.
Pass `replaceAssetId` for a replacement; the original remains in revision
history and stops being required in future source.

The native manual/read-only/automatic modes also govern image generation.
Manual mode creates a proposal before buying artwork. Read-only mode cannot
generate artwork. The copilot instructions reserve generation for requested
new artwork or image edits and reuse existing assets for gameplay changes.

Each build has a persisted generation counter and an estimated provider-cost
budget. Defaults are two images and $0.25. Requests are quoted before creation;
missing prices fail closed. Creation POSTs are never automatically replayed
after an uncertain response. Completed identical operations reuse the saved
result. Actual usage is settled by the existing Commons media billing service;
the estimated budget is not a hard limit on the final provider charge or on
text-model usage.

Configuration:

- `ARCADE_IMAGE_MODEL_KEY`, default `openai:image:gpt-image-2.6-sunburst`.
- `ARCADE_MAX_IMAGES_PER_BUILD`, default `2`, maximum `4`.
- `ARCADE_IMAGE_BUDGET_USD`, default `0.25`, estimated provider image cost.

Ordinary gameplay uses saved rules and assets and makes no model calls. Agent
playtesting is a separate, explicit feature with its own usage.

## Login continuity

Keep `ARCADE_SESSION_SECRET` stable across deployments. Session refreshes are
coordinated across browser tabs before API requests fan out, and overlapping
refreshes within a server instance share one result. Credentials remain in the
encrypted HttpOnly cookie, never in browser storage. Public media and discovery
documents never read or renew an ambient session. Identity outages return a
retryable state without clearing the cookie; only an expired/invalid session or
confirmed ended grant clears it. Logout waits for any renewal before deleting
the browser session. The client does not automatically replay API mutations.

## Rollout checks

1. Deploy the Commons Image 2.6 catalog support before enabling new artwork.
2. Verify the effective Studio default and an actual Sol copilot turn.
3. Upload original artwork, choose a game role, build and inspect both source
   and the rendered result. Reopen and revise it without losing the asset.
4. Generate one medium-quality image and verify its exact model, saved asset,
   Library provenance and billed usage. Verify the quote and per-build caps.
5. Check a published free game from a signed-out second browser. Verify old
   releases still load their assets after a project removes one.
