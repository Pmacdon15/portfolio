import { mcpResourceUrl, publicOrigin } from '@/mcp/http'

/*
 * OAuth discovery for MCP clients. The authorization server is this site's
 * Clerk instance (its Frontend API, with dynamic client registration on); the
 * MCP endpoint is the protected resource.
 */

/**
 * The scopes an MCP client asks Clerk for: who signed in, plus
 * `offline_access` so the client gets a refresh token and stays linked. The
 * Google Search Console scope isn't here: Clerk asks Google for it when you
 * sign in with Google (an additional scope on Clerk's Google connection).
 */
export const MCP_SCOPES = ['profile', 'email', 'offline_access'] as const

/** The Clerk Frontend API URL (the OAuth issuer) encoded in a publishable key. */
export function clerkIssuer(publishableKey: string) {
	try {
		const encoded = publishableKey
			.replace(/^pk_(test|live)_/, '')
			.replace(/-/g, '+')
			.replace(/_/g, '/')
		const host = atob(
			encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '='),
		)
			.replace(/\$$/, '')
			.trim()
		if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || host.includes('..')) {
			return null
		}
		return `https://${host}`
	} catch {
		return null
	}
}

export function configuredIssuer() {
	const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
	return publishableKey ? clerkIssuer(publishableKey) : null
}

export const METADATA_CORS_HEADERS: Record<string, string> = {
	'Access-Control-Allow-Headers': '*',
	'Access-Control-Allow-Methods': 'GET, OPTIONS',
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Max-Age': '86400',
	'X-Content-Type-Options': 'nosniff',
}

export function metadataPreflight() {
	return new Response(null, { headers: METADATA_CORS_HEADERS, status: 204 })
}

/**
 * Protected Resource Metadata (RFC 9728) for the MCP endpoint, with this
 * site's own icon as `logo_uri`.
 */
export function protectedResourceMetadata(req: Request, issuer: string) {
	const origin = publicOrigin(req)
	return {
		authorization_servers: [issuer],
		bearer_methods_supported: ['header'],
		logo_uri: `${origin}/favicon.ico`,
		resource: mcpResourceUrl(req),
		resource_name: 'Search Console',
		scopes_supported: [...MCP_SCOPES],
	}
}

export function notConfigured() {
	return Response.json(
		{ error: "Sign-in isn't configured for this deployment." },
		{ headers: METADATA_CORS_HEADERS, status: 503 },
	)
}

/**
 * One of Clerk's discovery documents, served from this origin for clients
 * that look for the authorization server on the MCP server's own domain.
 * Its `issuer` stays Clerk's.
 */
export async function clerkDiscoveryDocument(
	issuer: string,
	document: 'oauth-authorization-server' | 'openid-configuration',
) {
	try {
		const res = await fetch(`${issuer}/.well-known/${document}`, {
			headers: { accept: 'application/json' },
			redirect: 'error',
			signal: AbortSignal.timeout(10_000),
		})
		if (!res.ok) throw new Error(`Clerk answered ${res.status}`)
		return Response.json(await res.json(), {
			headers: {
				...METADATA_CORS_HEADERS,
				'Cache-Control': 'max-age=3600',
			},
		})
	} catch (error) {
		console.error(`Couldn't fetch Clerk's ${document} document`, error)
		return Response.json(
			{ error: "The sign-in server didn't answer. Try again shortly." },
			{ headers: METADATA_CORS_HEADERS, status: 502 },
		)
	}
}
