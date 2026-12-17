import source from '../../../../skills/sardrobe/SKILL.md?raw'

export function GET() {
  return new Response(source, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } })
}
