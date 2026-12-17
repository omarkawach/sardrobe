import { registeredHere } from './registerTool'
import { COLORS, OCCASIONS, SEASONS, SUBCATEGORIES_BY_CATEGORY } from '../wardrobe/domain'
import { sectionFromLocationHash } from '../wardrobe/navigation'

export const sardrobeOverview = {
  kind: 'sardrobe.site_overview',
  site: {
    name: 'Sardrobe',
    summary:
      'A private digital wardrobe for clothing cutouts, wardrobe metadata, outfits, and packing plans.',
  },
  privacy: {
    backgroundRemoval: 'Runs on the user\'s device in the browser.',
    importDrafts: 'Stay in the current browser tab until the user saves them.',
    savedData: 'Is private to the signed-in account unless its owner shares a link to their wardrobe or outfits. Visitors can view shared content and leave feedback when enabled.',
  },
  webmcp: {
    availability: 'Open the signed-in app for your wardrobe or a shared link for visitor tools.',
    appUrl: '/app/',
    agentGuideUrl: '/.well-known/sardrobe-agent-guide.md',
    capabilities: [
      'Review wardrobe items and their authenticated cutout images.',
      'Inspect and edit browser-local import drafts before the user saves them.',
      'Create and update outfits from saved wardrobe items.',
      'Create and maintain packing plans and packed state.',
    ],
    guidance:
      'Open the app, complete Google sign-in if requested, then discover the current page tools instead of assuming a fixed tool list.',
    suggestedPrompts: [
      'Find wardrobe items with missing metadata and help me complete them.',
      'Review my ready import drafts and suggest accurate details before I save them.',
      'Create an outfit from pieces I already own.',
      'Build a packing plan for my next trip.',
    ],
  },
} as const

const workflows = {
  wardrobe: 'List wardrobe_items with compact or missingOnly. Use get for details and image before inferring appearance. Patch only changed fields with wardrobe_item_mutate.',
  import: 'Upload photos in this tab first. Inspect import_drafts with image before editing. Confirm submit or discard with the user.',
  outfits: 'Use wardrobe_items with compare to inspect combinations. Pass IDs and outfitRole values to outfit_mutate. Create a variation by copying placements and swapping a piece. Confirm before replacing a composition.',
  packing: 'Get packing_plans before editing. Use checklist row IDs with packing_plan_mutate to remove or mark rows packed.',
  comments: 'Use sharing_feedback. Send a reply with send. Review requires a decision and may include a reply. Reuse the reply requestId on retries. Approval saves a new outfit.',
}

async function pageGuide({ includeLabels }: Record<string, unknown>) {
  if (typeof document === 'undefined' || !document.modelContext?.getTools) return sardrobeOverview
  const tools = (await document.modelContext.getTools())
    .filter(registeredHere)
    .map(tool => tool.name)
  const agentGuideUrl = sardrobeOverview.webmcp.agentGuideUrl
  if (location.pathname.startsWith('/s/')) {
    return {
      page: 'shared', tools, agentGuideUrl,
      guidance: 'Use list, get or image on visible wardrobe_items and outfits. Compare looks with wardrobe_items.compare before suggesting one. With commenting enabled, sharing_feedback can read pending threads, submit suggestions or reply. Use visible IDs and the visitor’s supplied name. Reuse requestId on retries. Link holders can see messages.',
    }
  }
  if (!tools.includes('wardrobe_item_mutate')) return sardrobeOverview
  const section = sectionFromLocationHash() ?? 'wardrobe'
  return {
    page: section, tools, agentGuideUrl,
    ...(includeLabels === true && {
      labels: {
        subcategories: SUBCATEGORIES_BY_CATEGORY, colors: COLORS, seasons: SEASONS, occasions: OCCASIONS,
        guidance: 'Inspect the image. Describe visible details, leave uncertain fields blank and preserve private notes. Season and occasion arrays replace existing selections.',
      },
    }),
    guidance: workflows[section === 'dashboard' ? 'wardrobe' : section],
    rules: 'Use wardrobe_items.list stylePreference as a private planning default only. Current requests take priority. Read before editing. Follow nextCursor for more matches. Get approval before deleting, replacing, submitting drafts or changing sharing. Verify changes afterward.',
  }
}

export const sardrobeOverviewTool: WebMCP.ModelContextTool = {
  name: 'sardrobe_overview',
  title: 'Learn how to use Sardrobe',
  description: 'Get Sardrobe workflows, permissions and tool guidance for this page.',
  inputSchema: {
    type: 'object',
    properties: {
      includeLabels: { type: 'boolean', description: 'Include wardrobe label choices by category.' },
    },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    untrustedContentHint: false,
  },
  execute: pageGuide,
}
