import type { AuthInfo } from '@modelcontextprotocol/server'
import {
	clientIp,
	createRateLimiter,
	type RateLimiter,
	type RateLimitResult,
	rateLimitHeaders,
	tooManyRequests,
} from '@/lib/rate-limit'
import { MCP_SCOPES } from '@/mcp/oauth'

/*
 * The HTTP edge of the Search Console MCP server, the same as the Blogs
 * app's: bearer auth that points clients at the protected resource metadata,
 * CORS on every answer, rate limits, and plain JSON answers for clients that
 * don't take event streams.
 */

export const MCP_PATH = '/api/mcp'
export const PROTECTED_RESOURCE_METADATA_PATH =
	'/.well-known/oauth-protected-resource'

/** The production origin, which Clerk has registered as the MCP server's audience. */
export const PRODUCTION_ORIGIN = 'https://www.patmac.ca'

/**
 * The origin clients connect to: NEXT_PUBLIC_SITE_URL when it's set, then
 * www.patmac.ca in production (so the resource matches the audience Clerk
 * puts in its tokens, whichever host the request used), and otherwise the
 * host the request came in on, so previews and local runs match their own URL.
 */
export function publicOrigin(req: Request) {
	const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim()
	if (siteUrl) return new URL(siteUrl).origin
	if (process.env.VERCEL_ENV === 'production') return PRODUCTION_ORIGIN
	return new URL(req.url).origin
}

/** The URL of the MCP server, as clients connect to it. */
export function mcpResourceUrl(req: Request) {
	return `${publicOrigin(req)}${MCP_PATH}`
}

/** Where this endpoint's protected resource metadata lives (RFC 9728). */
export function resourceMetadataUrl(req: Request) {
	return `${publicOrigin(req)}${PROTECTED_RESOURCE_METADATA_PATH}${MCP_PATH}`
}

const ALLOWED_HEADERS = [
	'Authorization',
	'Content-Type',
	'Accept',
	'Mcp-Session-Id',
	'Mcp-Protocol-Version',
	'Mcp-Method',
	'Mcp-Name',
	'Last-Event-ID',
].join(', ')

export const MCP_CORS_HEADERS: Record<string, string> = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': ALLOWED_HEADERS,
	'Access-Control-Expose-Headers':
		'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version, Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset',
	'Access-Control-Max-Age': '86400',
	'X-Content-Type-Options': 'nosniff',
}

/** The response with CORS headers. Auth is a bearer token, never a cookie, so any origin may call. */
export function withCors(response: Response) {
	const headers = new Headers(response.headers)
	for (const [name, value] of Object.entries(MCP_CORS_HEADERS)) {
		headers.set(name, value)
	}
	return new Response(response.body, {
		headers,
		status: response.status,
		statusText: response.statusText,
	})
}

const VALID_HEADER_LIST = /^[A-Za-z0-9!#$%&'*+.^_`|~,\s-]+$/

/** The CORS preflight answer. */
export function preflight(req: Request) {
	const response = withCors(new Response(null, { status: 204 }))
	const requested = req.headers.get('access-control-request-headers')
	if (
		requested &&
		requested.length <= 512 &&
		VALID_HEADER_LIST.test(requested)
	) {
		response.headers.set('Access-Control-Allow-Headers', requested)
		response.headers.set('Vary', 'Access-Control-Request-Headers')
	}
	return response
}

/** The bearer token from `Authorization`, however the client cased "Bearer". */
export function bearerToken(req: Request) {
	const header = req.headers.get('authorization')?.trim()
	return header?.match(/^bearer\s+(\S+)$/i)?.[1]
}

/**
 * 401 with `WWW-Authenticate: Bearer`, naming the resource metadata and the
 * scopes to ask for. A rejected token also gets `error="invalid_token"`.
 */
export function unauthorized(req: Request, invalidTokenReason?: string) {
	const params = [
		...(invalidTokenReason
			? [
					'error="invalid_token"',
					`error_description="${invalidTokenReason.replace(/["\\]/g, '')}"`,
				]
			: []),
		`resource_metadata="${resourceMetadataUrl(req)}"`,
		`scope="${MCP_SCOPES.join(' ')}"`,
	]
	return Response.json(
		invalidTokenReason
			? { error: 'invalid_token', error_description: invalidTokenReason }
			: {
					error: 'unauthorized',
					error_description:
						'Sign in to use the Search Console connector.',
				},
		{
			headers: { 'WWW-Authenticate': `Bearer ${params.join(', ')}` },
			status: 401,
		},
	)
}

const STREAMABLE_ACCEPT = 'application/json, text/event-stream'

/**
 * Streamable HTTP wants a POST to accept JSON and event streams. A client
 * that only takes JSON is still served, with a plain JSON answer.
 */
async function negotiate(req: Request) {
	if (req.method !== 'POST') return { jsonOnly: false, request: req }
	const accept = (req.headers.get('accept') ?? '').toLowerCase()
	const takesStream = accept.includes('text/event-stream')
	if (takesStream && accept.includes('application/json')) {
		return { jsonOnly: false, request: req }
	}
	const headers = new Headers(req.headers)
	headers.set('accept', STREAMABLE_ACCEPT)
	const request = new Request(req.url, {
		body: await req.arrayBuffer(),
		headers,
		method: req.method,
		signal: req.signal,
	})
	return { jsonOnly: !takesStream, request }
}

/** The JSON-RPC messages in a finished event stream. */
export function messagesFromEventStream(stream: string): unknown[] {
	return stream
		.split(/\r?\n\r?\n/)
		.map((event) =>
			event
				.split(/\r?\n/)
				.filter((line) => line.startsWith('data:'))
				.map((line) => line.slice('data:'.length).replace(/^ /, ''))
				.join('\n'),
		)
		.filter((data) => data.length > 0)
		.map((data) => JSON.parse(data))
}

/** An event-stream answer as a plain JSON one. */
async function asJson(response: Response) {
	const type = response.headers.get('content-type') ?? ''
	if (!type.startsWith('text/event-stream')) return response
	const messages = messagesFromEventStream(await response.text())
	const headers = new Headers(response.headers)
	for (const name of ['content-type', 'cache-control', 'connection']) {
		headers.delete(name)
	}
	if (messages.length === 0) {
		return new Response(null, { headers, status: 202 })
	}
	headers.set('content-type', 'application/json')
	return new Response(
		JSON.stringify(messages.length === 1 ? messages[0] : messages),
		{ headers, status: response.status },
	)
}

export type McpHandler = (req: Request) => Promise<Response>
export type VerifyToken = (
	req: Request,
	token: string,
) => Promise<AuthInfo | undefined>

/** Which app is calling, for the logs. Never the token. */
export function callerLabel(req: Request) {
	const agent = req.headers.get('user-agent')?.replace(/\s+/g, ' ').trim()
	return agent ? agent.slice(0, 120) : 'no user agent'
}

export type McpRateLimits = {
	/** Requests without a usable token, per IP, checked before any Clerk call. */
	unauthenticated: RateLimiter
	/** Requests per signed-in user. */
	user: RateLimiter
}

export function defaultMcpRateLimits(): McpRateLimits {
	return {
		unauthenticated: createRateLimiter({ limit: 20, windowMs: 60_000 }),
		user: createRateLimiter({ limit: 120, windowMs: 60_000 }),
	}
}

function rateLimited(result: RateLimitResult) {
	return withCors(
		tooManyRequests(result, {
			error: 'rate_limited',
			error_description: `Too many requests. Try again in ${result.resetSeconds} seconds.`,
		}),
	)
}

/**
 * The MCP route: CORS, rate limits, bearer auth, then the MCP handler with
 * the verified auth on `req.auth`, where mcp-handler reads it.
 */
export function mcpRoute(
	handler: McpHandler,
	verifyToken: VerifyToken,
	limits: McpRateLimits = defaultMcpRateLimits(),
) {
	return async function route(req: Request): Promise<Response> {
		if (req.method === 'OPTIONS') return preflight(req)

		const ip = clientIp(req)
		const blocked = limits.unauthenticated.peek(ip)
		if (!blocked.allowed) return rateLimited(blocked)

		const token = bearerToken(req)
		if (!token) {
			limits.unauthenticated.consume(ip)
			console.info(
				`MCP: ${req.method} without a bearer token, asked to sign in (${callerLabel(req)})`,
			)
			return withCors(unauthorized(req))
		}

		let authInfo: AuthInfo | undefined
		try {
			authInfo = await verifyToken(req, token)
		} catch (error) {
			console.error("MCP: couldn't verify the access token", error)
		}
		if (!authInfo) {
			limits.unauthenticated.consume(ip)
			console.warn(`MCP: access token refused (${callerLabel(req)})`)
			return withCors(
				unauthorized(
					req,
					'The access token is invalid or has expired.',
				),
			)
		}

		const userId = authInfo.extra?.userId
		const usage = limits.user.consume(
			typeof userId === 'string' ? userId : `client:${authInfo.clientId}`,
		)
		if (!usage.allowed) return rateLimited(usage)

		const { request, jsonOnly } = await negotiate(req)
		Object.assign(request, { auth: authInfo })
		const answer = await handler(request)
		const response = withCors(jsonOnly ? await asJson(answer) : answer)
		for (const [name, value] of Object.entries(rateLimitHeaders(usage))) {
			response.headers.set(name, value)
		}
		return response
	}
}
