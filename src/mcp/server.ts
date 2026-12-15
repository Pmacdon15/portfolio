import type {
	AuthInfo,
	McpServer,
	StandardSchemaWithJSON,
	ToolAnnotations,
} from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
	AccessError,
	type GoogleAccess,
	GoogleApiError,
	googleAccess,
} from '@/mcp/google'
import {
	inspectUrl,
	inspectUrlInputSchema,
	listSitemaps,
	listSitemapsInputSchema,
	listSites,
	listSitesInputSchema,
	searchAnalytics,
	searchAnalyticsInputSchema,
	type ToolResult,
	whoami,
	whoamiInputSchema,
} from '@/mcp/tools'

/*
 * The Search Console MCP server: its name, instructions and tools. Standard
 * MCP only, so any MCP client can use it. Every tool is read-only.
 */

const SITE_ORIGIN = (
	process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://www.patmac.ca'
).replace(/\/+$/, '')

export const MCP_INSTRUCTIONS = `You are connected to Google Search Console through the user's own read-only connector. It can read every Search Console property their Google account can see, and it never changes anything.

- Call list_sites first to get each property's exact siteUrl ('sc-domain:example.com' for a domain property, 'https://www.example.com/' for a URL-prefix one) and pass it unchanged to the other tools.
- search_analytics gives clicks, impressions, CTR (a percentage) and average position, grouped by query, page, date, country, device or search appearance. Dates are YYYY-MM-DD in Pacific Time; by default it covers the 28 days ending yesterday, and the last two or three days only show with dataState 'all'.
- inspect_url shows whether Google has indexed a page, when it was last crawled and which canonical Google chose.
- list_sitemaps shows the submitted sitemaps and their errors and warnings.
- If a tool says Google isn't linked or the scope is missing, tell the user to disconnect and reconnect the connector and sign in with Google, allowing Search Console access.`

export const SERVER_OPTIONS = {
	capabilities: {
		prompts: { listChanged: false },
		resources: { listChanged: false },
		tools: { listChanged: false },
	},
	instructions: MCP_INSTRUCTIONS,
	serverInfo: {
		icons: [
			{
				mimeType: 'image/x-icon',
				sizes: ['48x48'],
				src: `${SITE_ORIGIN}/favicon.ico`,
			},
		],
		name: 'search-console',
		title: 'Search Console',
		version: '1.0.0',
		websiteUrl: SITE_ORIGIN,
	},
}

/** The verified caller's Clerk user id, from the token only, or null. */
export function userIdFrom(authInfo: AuthInfo | undefined): string | null {
	const userId = authInfo?.extra?.userId
	return typeof userId === 'string' && userId ? userId : null
}

const text = (value: string) => ({ text: value, type: 'text' as const })

export function respond(result: ToolResult) {
	return {
		content: [
			text(result.summary),
			text(JSON.stringify(result.data, null, 2)),
		],
		structuredContent: result.data,
		...(result.isError ? { isError: true } : {}),
	}
}

function failure(summary: string, error: string) {
	return respond({ data: { error }, isError: true, summary })
}

/** Runs a tool for the verified caller with their Google access; errors become readable tool errors. */
export async function run(
	authInfo: AuthInfo | undefined,
	tool: (access: GoogleAccess) => Promise<ToolResult>,
	getAccess: (userId: string) => Promise<GoogleAccess> = googleAccess,
) {
	const userId = userIdFrom(authInfo)
	if (!userId) {
		return failure(
			'Not signed in. Reconnect the connector and sign in.',
			'unauthorized',
		)
	}
	try {
		return respond(await tool(await getAccess(userId)))
	} catch (error) {
		if (error instanceof AccessError)
			return failure(error.message, error.code)
		if (error instanceof z.ZodError) {
			return failure(
				`Invalid input: ${error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`,
				'invalid_input',
			)
		}
		if (error instanceof GoogleApiError) {
			const hint =
				error.status === 403
					? ' Check the siteUrl with list_sites: this Google account may not have access to that property.'
					: error.status === 401
						? ' Reconnect the connector and sign in with Google again.'
						: ''
			return failure(
				`Google Search Console said: ${error.message}.${hint}`,
				`google_${error.status}`,
			)
		}
		console.error('MCP: tool failed', error)
		return failure(
			'Something went wrong reading Search Console. Try again shortly.',
			'internal_error',
		)
	}
}

const READ_ONLY: ToolAnnotations = {
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: true,
	readOnlyHint: true,
}

type ToolDefinition = {
	name: string
	title: string
	description: string
	inputSchema: StandardSchemaWithJSON
	handler: (access: GoogleAccess, args: unknown) => Promise<ToolResult>
}

export const TOOLS: ToolDefinition[] = [
	{
		description:
			'Who is signed in, and whether their Google account is linked with Search Console access.',
		handler: whoami,
		inputSchema: whoamiInputSchema,
		name: 'whoami',
		title: 'Who am I',
	},
	{
		description:
			"List every Search Console property this Google account can see, with its exact siteUrl and the account's permission level.",
		handler: listSites,
		inputSchema: listSitesInputSchema,
		name: 'list_sites',
		title: 'List sites',
	},
	{
		description:
			'Search performance for a property: clicks, impressions, CTR and average position, optionally grouped by query, page, date, country, device or search appearance, and filtered.',
		handler: searchAnalytics,
		inputSchema: searchAnalyticsInputSchema,
		name: 'search_analytics',
		title: 'Search analytics',
	},
	{
		description:
			"Inspect one URL in Google's index: whether it's indexed, coverage state, last crawl, canonical, mobile usability and rich results.",
		handler: inspectUrl,
		inputSchema: inspectUrlInputSchema,
		name: 'inspect_url',
		title: 'Inspect URL',
	},
	{
		description:
			'List the sitemaps submitted for a property, with when Google last read each and its errors and warnings.',
		handler: listSitemaps,
		inputSchema: listSitemapsInputSchema,
		name: 'list_sitemaps',
		title: 'List sitemaps',
	},
]

export function registerSearchConsoleTools(server: McpServer) {
	for (const tool of TOOLS) {
		server.registerTool(
			tool.name,
			{
				annotations: { title: tool.title, ...READ_ONLY },
				description: tool.description,
				inputSchema: tool.inputSchema,
				title: tool.title,
			},
			(args: unknown, ctx) =>
				run(ctx.http?.authInfo, (access) => tool.handler(access, args)),
		)
	}
}
