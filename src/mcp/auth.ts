import { clerkClient } from '@clerk/nextjs/server'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { mcpResourceUrl } from '@/mcp/http'

/*
 * Who is calling the Search Console MCP server.
 *
 * The AI app (Claude, ChatGPT, ...) sends you to sign in with Clerk, which
 * issues an OAuth access token. Clerk verifies it here and its `userId` is
 * the only identity a tool uses. Only the accounts in
 * SEARCH_CONSOLE_ALLOWED_EMAILS get any Search Console data (see google.ts).
 */

/**
 * OAuth client IDs allowed to call the server, from
 * MCP_ALLOWED_OAUTH_CLIENT_IDS (comma or space separated). Unset or `*`
 * accepts any client: the email allowlist already keeps the data to you.
 */
export function allowedOAuthClientIds(
	raw = process.env.MCP_ALLOWED_OAUTH_CLIENT_IDS,
): Set<string> | null {
	const ids = (raw ?? '')
		.split(/[\s,]+/)
		.map((id) => id.trim())
		.filter(Boolean)
	if (ids.length === 0 || ids.includes('*')) return null
	return new Set(ids)
}

export type AudienceMode = 'off' | 'log' | 'enforce'

/**
 * How strictly a token's audience (`aud`) must name this MCP server, from
 * MCP_TOKEN_AUDIENCE: "enforce" rejects a token whose audience is missing or
 * different, "log" only warns, "off" skips the check. The default is "log"
 * everywhere: Clerk's OAuth access tokens carry no `aud` claim today, so
 * enforcing it refused every token and made MCP clients ask you to sign in
 * again on each connect. Set "enforce" only once Clerk's tokens name
 * https://www.patmac.ca/api/mcp as their audience.
 */
export function audienceMode(
	raw = process.env.MCP_TOKEN_AUDIENCE,
): AudienceMode {
	const mode = raw?.trim().toLowerCase()
	if (mode === 'enforce' || mode === 'log' || mode === 'off') return mode
	return 'log'
}

/** Whether the token was issued for this server, per {@link audienceMode}. */
async function audienceAllowed(
	client: Awaited<ReturnType<typeof clerkClient>>,
	req: Request,
	token: string,
): Promise<boolean> {
	const mode = audienceMode()
	if (mode === 'off') return true
	const audience = mcpResourceUrl(req)
	try {
		await client.idPOAuthAccessToken.verify(token, { audience })
		return true
	} catch (error) {
		console.warn(
			`MCP: OAuth access token audience isn't ${audience} (${error instanceof Error ? error.message : 'verification failed'})${mode === 'log' ? '; allowed because MCP_TOKEN_AUDIENCE=log' : ''}`,
		)
		return mode === 'log'
	}
}

/** Whether a bearer token could be a Clerk OAuth access token (opaque `oat_...` or a JWT). */
export function looksLikeOAuthToken(token: string): boolean {
	if (token.length > 4096) return false
	return (
		/^oat_[A-Za-z0-9_-]+$/.test(token) ||
		/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
	)
}

export async function verifyMcpToken(
	req: Request,
	token: string | undefined,
): Promise<AuthInfo | undefined> {
	if (!token || !looksLikeOAuthToken(token)) return undefined
	if (!process.env.CLERK_SECRET_KEY) {
		console.error('MCP: CLERK_SECRET_KEY is not set')
		return undefined
	}
	const client = await clerkClient()
	const state = await client.authenticateRequest(
		new Request(req.url, { headers: { authorization: `Bearer ${token}` } }),
		{ acceptsToken: 'oauth_token' },
	)
	const auth = state.toAuth()
	if (!auth?.isAuthenticated || auth.tokenType !== 'oauth_token') {
		console.warn(
			`MCP: Clerk rejected an OAuth access token (${state.reason ?? 'no reason given'})`,
		)
		return undefined
	}
	if (!auth.userId) return undefined
	if (!(await audienceAllowed(client, req, token))) return undefined
	const allowed = allowedOAuthClientIds()
	if (allowed && (!auth.clientId || !allowed.has(auth.clientId))) {
		console.warn(
			`MCP: rejected a token from client ${auth.clientId ?? '(none)'}, which isn't in MCP_ALLOWED_OAUTH_CLIENT_IDS`,
		)
		return undefined
	}
	return {
		clientId: auth.clientId ?? 'oauth',
		extra: { userId: auth.userId },
		scopes: auth.scopes ?? [],
		token,
	}
}
