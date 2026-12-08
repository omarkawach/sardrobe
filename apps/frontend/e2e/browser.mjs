import { startApplication } from './application.mjs'

// Optional local browser entry point. No test routes are added to the deployed app.
const app = await startApplication({ browserLogin: true, port: 4345 })
console.log(`Open this isolated local test session: ${app.loginUrl}`)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  await app.close()
  process.exit(0)
})
