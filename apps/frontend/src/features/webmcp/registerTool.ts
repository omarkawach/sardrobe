import { installWebMCP } from '@w3c/webmcp-polyfill'

// Chrome before 160 exposes window instead of source.
export function registeredHere(tool: { source?: Window | null; window?: Window }) {
  return (tool.source ?? tool.window) === window
}

export function registerTool(tool: WebMCP.ModelContextTool) {
  installWebMCP()
  const context = document.modelContext
  if (!context?.registerTool) return

  const controller = new AbortController()
  const registration = context.registerTool(tool, { signal: controller.signal }).catch((error) => {
    if (!controller.signal.aborted) console.warn('Could not register WebMCP tool ' + tool.name, error)
  })
  context.waitForToolsUntil?.(registration)
  return () => controller.abort()
}
