# Studio · Mobile Scenery and Desktop release metadata

Check capabilities in the same checkout and mode that will prepare and review the release.
Existing payloads stay valid. These are additive fields, independent of Premium authorization.

## Mobile · NS-007

Require `data.mobileScenery.capability === "mobile.scenery.v1"` before sending scenery.
In each scenery work replace the required hair field with `"content": "scenery"`.
Omit hair and characterId entirely. Keep the key, scene, title, alt, portrait,
landscape, tags, palette and light. A character still uses the original format
with hair and no content field. Never infer scenery from missing hair in a request.
For an old CLI keep the scenery draft local. Do not invent a hair value.

The API returns the same distinction. Scenery is searchable by title, tags,
theme, palette and light and excluded by a specific hair filter.
Apply migration 0011 before importing. In storage only, NULL hair represents scenery.
Existing rows are unchanged. Before rolling back readers, restore the previous
catalog and database backup together. Never fabricate character attributes.

## Desktop · Native v1 and Premium v2

Check `data.releaseMetadata.capability === "desktop.releaseMetadata.v1"`.
Add the following optional fields inside the existing edition.json release object.

```json
{
  "description": "A quiet lake beneath the mountains.",
  "themes": ["Nature", "Fantasy"]
}
```

Use a plain English description, 1–300 characters under the same editorial rules
as titles. Omit blank fields. Send only owner-approved, distinct values from
`data.releaseMetadata.themes`, in the chosen order. Use Mythology, not Myth.
Omit themes if none were selected. Refresh the dictionary on unknown keys and
repeat review after edits. Keep Vision notes, confidence and suggestions private.
The CLI cannot infer owner intent from a string. Approval of the exact reviewed
package remains mandatory. If unsupported, retain the fields locally and show
that they will be omitted. Never downgrade Premium to Native.

Fixtures and regressions are in app/tests/studio.test.mjs (one and four works),
desktop-contract.test.mjs and desktop-studio.test.mjs (v1 and v2). Desktop topics
extend the Theme filter alongside Character and Scenery. The viewer displays the
release description and topics. Alt text remains specific to each work.
