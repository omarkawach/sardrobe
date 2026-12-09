# Sardrobe development

## UI and styling

- Follow the existing Sardrobe design system. A new feature must look like part of this application, including public sharing pages.
- Before styling, inspect `apps/frontend/src/styles/app.css`, the token cascade in `apps/frontend/src/styles/base/tokens.css` and `apps/frontend/src/styles/closet/shared-refinement.css`, and the existing component for the same interaction. Later refinement rules override earlier legacy styles.
- Use the existing `--sardrobe-font-family`, `--sardrobe-font-family-heading`, and `--sardrobe-font-family-data` tokens in the same roles as the surrounding application. Do not introduce font families, font imports, decorative type treatments, or oversized landing-page typography for application galleries.
- Reuse `@sardrobe/react-components` for buttons, fields, dialogs, and other existing primitives. Match Sardrobe's current card surfaces, spacing, hairlines, corner radii, icons, and responsive behavior.
- Use existing semantic color and surface tokens. Do not establish a separate cream, sepia, luxury, editorial, or showroom theme. Support the site's light and dark themes rather than forcing a theme on a feature.
- Do not add eyebrows, all-caps kicker labels, invented taglines, marketing filler, or fashion buzzwords. Use plain functional labels and the user's actual saved names and descriptions. If a description is empty, omit it instead of inventing one.
- Use the existing padded route wrapper, `ClosetPanel`, and `ClosetSectionHeader` for application pages. Match the Wardrobe/Packing panel bounds and compact control sizes; never mount a full-bleed page panel directly against the sidebar.
- Derive shared gallery titles and display names from the owner’s current Sardrobe name. Do not add separate gallery identity fields or a gallery description. Anonymous links must omit the owner’s name from public responses and presentation.
- Keep sharing controls in the user account menu. Do not add share icons to outfit cards or the outfit editor, or wrap existing editor header controls in new layout containers.
- Put gallery sharing in the user account menu. Do not duplicate Comments in that menu. Owner comment review belongs on the Comments page; do not stack a comments dialog over sharing settings.
- Shared wardrobes and outfits should behave like a client's photo gallery shared with their stylist: the user's images are prominent, descriptions are accessible, filtering and full-screen browsing are straightforward, and the experience works on mobile and desktop without recipient sign-in.
- Do not add decorative hangers, simulated cabinets, runway scenery, staging gradients, or unrelated hero sections. Make the user's clothes and saved outfit compositions look good through proportion, framing, image quality, and the established gallery design.
- Keep the shared gallery compact and content-first. Do not consume the first screen with promotional heroes, repeated labels, status badges such as "A private viewing", or ornamental empty space.
- Use regular weight (400) for interactive labels, including buttons, navigation, search fields, filters, and form labels. Do not reintroduce semibold control text in local overrides.
- Use Sardrobe’s soft outlines and compact small controls. Keep infrequent comment actions in a row menu; do not turn message actions into large form buttons. Respect target spacing and clear icon/text contrast without forcing dark outlines or oversized visible controls.
- Use a compact thread list beside the selected conversation on desktop, with list-to-thread navigation on narrow screens. Group the selected item or outfit photo with its name in the conversation header. Separate thread rows with soft outlines and a selected background; do not add left accent stripes. Keep date and thread options in the conversation header. Pair Approve and Decline beside the suggested outfit; declining keeps the thread in Resolved. Offer permanent "Delete conversation" separately after a suggestion has been reviewed, with confirmation that replies will also be deleted. Present visitor comments as incoming message bubbles and owner replies as outgoing bubbles; general comments stay text-only. Keep the composer always visible at the bottom of the conversation and scroll messages independently; sending appends to reply history instead of replacing earlier replies. Sent replies are immutable: do not expose reply editing or clearing through UI, API, or WebMCP. Use explicit review outcomes such as "Added to outfits" and "Declined", not standalone status icons or item names beside the author.
- Keep action buttons visibly identifiable at rest. Check control boundaries, keyboard focus, and touch targets in addition to automated text-contrast checks; a passing Axe scan does not establish visual affordance.
- Inspect the rendered result against the existing app at desktop and mobile sizes. Verify keyboard navigation, focus, contrast, and overflow. Passing a build or a screenshot capture alone does not establish design quality.

## Scope and verification

- Visitor feedback must use only pieces visible through the current share link. Visitors cannot edit the owner’s wardrobe or saved outfits. Keep feedback available to its owner after link revocation; account deletion removes it.
- Visitors see only pending feedback; approved, declined, and resolved threads remain available to the owner. Mark required visitor fields visibly and programmatically.
- Owner review states and replies must persist. Approving an outfit suggestion must save it atomically and remain safe to retry without creating duplicate outfits.
- Keep private notes, packing plans, account details, and unrelated images outside shared responses. Share only the explicitly selected wardrobe/outfit scope. Descriptions are shared content; private notes are not.
- Keep changes on the requested feature branch. Do not create a PR until the user asks for one.
- Follow `CONTRIBUTING.md`, including schema-first migrations and meaningful regression checks.
