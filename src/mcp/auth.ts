import { clerkClient } from '@clerk/nextjs/server'
import type { AuthInfo } from '@modelcontextprotocol/server'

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
