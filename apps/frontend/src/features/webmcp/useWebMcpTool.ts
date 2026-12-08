import { installWebMCP } from '@w3c/webmcp-polyfill'
import { useEffect, useRef } from 'react'

type SardrobeWebMcpTool = Omit<WebMCP.ModelContextTool, 'execute'> & {
  handler: WebMCP.ToolExecuteCallback
}

// WebMCP unregisters tools when the registration signal is aborted. Keeping the
// handler in a ref lets each static tool definition read current React state.
export function useWebMcpTool({ handler, ...definition }: SardrobeWebMcpTool) {
  const handlerRef = useRef(handler)
  handlerRef.current = handler
  const definitionRef = useRef(definition)

  useEffect(() => {
    installWebMCP()
    const modelContext = document.modelContext
    if (!modelContext) return undefined

    const controller = new AbortController()
    const tool: WebMCP.ModelContextTool = {
      ...definitionRef.current,
      execute: (args, options) => handlerRef.current(args, options),
    }

    void modelContext.registerTool(tool, { signal: controller.signal }).catch((error) => {
      if (!controller.signal.aborted) console.warn(`Could not register WebMCP tool ${tool.name}.`, error)
    })

    return () => controller.abort()
  }, [])
}
