import { registerTool } from './registerTool'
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

  useEffect(() => registerTool({
    ...definitionRef.current,
    execute: (args, options) => handlerRef.current(args, options),
  }), [])
}
