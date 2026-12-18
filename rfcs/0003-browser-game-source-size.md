# RFC 0003. Browser game source size

Studio used to count the whole serialized document as source. Adding a required
thumbnail could make a working game impossible to publish.

## Interoperability and migration

For browser games, sum the UTF-8 byte lengths of `files[].content` before JSON
escaping. Accept up to 120,000 bytes across at most 60 files. JSON Schema
describes the per-file upper bound. Clients must also check the aggregate.
The document shape and digest inputs stay unchanged. Existing drafts and
releases need no migration. Update readers that revalidate releases alongside
writers so larger documents can also be played.

## Safety and diagnostics

The JSON metadata excluding `files` remains bounded at 120,000 bytes, including
the thumbnail, which retains its 90,000-character limit. The compact project
creation request including its `document` wrapper must fit in 256 KiB. This
keeps escaped content bounded. Existing request and project storage checks
still apply. Report the source byte count and limit on `files` without logging
source or artwork.

## Verification

Use `tests/protocol-vectors/game-source-bytes.json` to check multibyte text and
escaping. Test the exact limit, one byte over, independent metadata and request
limits, and preview, save and publication with a large thumbnail.
