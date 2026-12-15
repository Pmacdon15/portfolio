import { clerkClient } from '@clerk/nextjs/server'

/*
 * Google Search Console access for the signed-in Clerk user.
 *
 * You sign in to Clerk with Google, and Clerk's Google connection asks Google
 * for the read-only Search Console scope as an additional scope. Clerk keeps
 * the Google tokens and refreshes them, so this app stores none: each tool
 * call asks Clerk for a current Google access token.
 */

export const SEARCH_CONSOLE_API = 'https://searchconsole.googleapis.com'

/** Either Google scope that can read Search Console. */
const SEARCH_CONSOLE_SCOPES = [
	'https://www.googleapis.com/auth/webmasters.readonly',
	'https://www.googleapis.com/auth/webmasters',
]

/** A problem the caller can act on, said in one sentence. */
export class AccessError extends Error {
	constructor(
		message: string,
		readonly code: string,
	) {
		super(message)
	}
}

/** The emails allowed to read Search Console, from SEARCH_CONSOLE_ALLOWED_EMAILS. */
export function allowedEmails(raw = process.env.SEARCH_CONSOLE_ALLOWED_EMAILS) {
	return new Set(
		(raw ?? '')
			.split(/[\s,]+/)
			.map((email) => email.trim().toLowerCase())
			.filter(Boolean),
	)
}

export type GoogleAccess = { token: string; email: string }

/**
 * A current Google access token with the Search Console scope for this Clerk
 * user, once their verified email is on the allowlist. Fails closed: with no
 * allowlist, nobody gets data.
 */
export async function googleAccess(userId: string): Promise<GoogleAccess> {
	const allowed = allowedEmails()
	if (allowed.size === 0) {
		throw new AccessError(
			'Search Console access is turned off: SEARCH_CONSOLE_ALLOWED_EMAILS is not set on this deployment.',
			'not_configured',
		)
	}
	const client = await clerkClient()
	const user = await client.users.getUser(userId)
	const email = user.emailAddresses
		.filter((address) => address.verification?.status === 'verified')
		.map((address) => address.emailAddress.toLowerCase())
		.find((address) => allowed.has(address))
	if (!email) {
		throw new AccessError(
			"This account isn't allowed to read Search Console data here.",
			'forbidden',
		)
	}
	const { data } = await client.users.getUserOauthAccessToken(
		userId,
		'google',
	)
	if (data.length === 0) {
		throw new AccessError(
			'No Google account is linked. Disconnect the connector, reconnect, and sign in with Google.',
			'google_not_linked',
		)
	}
	const granted = data.find((t) =>
		t.scopes?.some((scope) => SEARCH_CONSOLE_SCOPES.includes(scope)),
	)
	if (!granted) {
		throw new AccessError(
			"Google didn't grant Search Console access. Sign in with Google again and allow 'View Search Console data'.",
			'missing_scope',
		)
	}
	return { email, token: granted.token }
}

/** A Google API error, with Google's own message. */
export class GoogleApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message)
	}
}

/** Calls the Search Console API and returns its JSON. */
export async function searchConsole<T>(
	token: string,
	path: string,
	body?: unknown,
): Promise<T> {
	const res = await fetch(`${SEARCH_CONSOLE_API}${path}`, {
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: {
			accept: 'application/json',
			authorization: `Bearer ${token}`,
			...(body === undefined
				? {}
				: { 'content-type': 'application/json' }),
		},
		method: body === undefined ? 'GET' : 'POST',
		signal: AbortSignal.timeout(30_000),
	})
	const json = (await res.json().catch(() => ({}))) as {
		error?: { message?: string }
	}
	if (!res.ok) {
		throw new GoogleApiError(
			json.error?.message ?? `Google answered ${res.status}`,
			res.status,
		)
	}
	return json as T
}

/** A Search Console property in a URL path: `sc-domain:example.com` or a URL prefix. */
export function sitePath(siteUrl: string) {
	return `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`
}
