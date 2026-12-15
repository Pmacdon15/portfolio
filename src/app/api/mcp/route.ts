import { createMcpHandler } from 'mcp-handler'
import { verifyMcpToken } from '@/mcp/auth'
import { mcpRoute } from '@/mcp/http'
import { registerSearchConsoleTools, SERVER_OPTIONS } from '@/mcp/server'

/*
 * /api/mcp: the read-only Google Search Console MCP server.
 *
 * Auth is a Clerk OAuth access token in `Authorization: Bearer ...`. Without
 * one, the 401 points the client at
 * /.well-known/oauth-protected-resource/api/mcp, which sends it to Clerk to
 * sign in with Google. Each tool then reads Search Console with that user's
 * own Google token, held by Clerk, once their email is allowed.
 */
const handler = createMcpHandler((server) => {
	registerSearchConsoleTools(server)
}, SERVER_OPTIONS)
const route = mcpRoute(handler, verifyMcpToken)

export { route as DELETE, route as GET, route as OPTIONS, route as POST }
