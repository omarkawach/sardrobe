import { createHash } from 'node:crypto'
import { agentGuideUrl } from '../../../skills/guide'
import { frontmatter } from '../../../skills/sardrobe/SKILL.md'
import source from '../../../skills/sardrobe/SKILL.md?raw'

export function GET() {
  const { name, description } = frontmatter
  if (name !== 'sardrobe' || typeof description !== 'string' || !description.trim() || description.length > 1024) {
    throw new Error('Invalid Sardrobe skill metadata')
  }

  return Response.json({
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills: [{
      name,
      type: 'skill-md',
      description,
      url: agentGuideUrl,
      digest: 'sha256:' + createHash('sha256').update(source).digest('hex'),
    }],
  })
}
