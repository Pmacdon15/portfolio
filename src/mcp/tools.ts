import { z } from 'zod'
import { type GoogleAccess, searchConsole, sitePath } from '@/mcp/google'

/*
 * The Search Console tools. Every one only reads, with the signed-in user's
 * own Google access, so it sees exactly the properties that Google account
 * can see in Search Console.
 */

export type ToolResult = {
	/** One or two sentences for the model. */
	summary: string
	/** The same result as data. */
	data: Record<string, unknown>
	isError?: boolean
}

const siteUrl = z
	.string()
	.trim()
	.min(1)
	.max(2048)
	.describe(
		"The Search Console property exactly as list_sites shows it: 'sc-domain:example.com' for a domain property or 'https://www.example.com/' for a URL-prefix property.",
	)

const date = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
	.describe('A date as YYYY-MM-DD, in Pacific Time like Search Console.')

// ------------------------------------------------------------------ whoami

export const whoamiInputSchema = z.object({})

export async function whoami(access: GoogleAccess): Promise<ToolResult> {
	return {
		data: { email: access.email, googleLinked: true },
		summary: `Signed in as ${access.email}, with read-only Search Console access through Google.`,
	}
}

// -------------------------------------------------------------- list_sites

export const listSitesInputSchema = z.object({})

type SiteEntry = { siteUrl: string; permissionLevel: string }

export async function listSites(access: GoogleAccess): Promise<ToolResult> {
	const { siteEntry = [] } = await searchConsole<{ siteEntry?: SiteEntry[] }>(
		access.token,
		'/webmasters/v3/sites',
	)
	const sites = [...siteEntry].sort((a, b) =>
		a.siteUrl.localeCompare(b.siteUrl),
	)
	return {
		data: { sites },
		summary: sites.length
			? `${sites.length} Search Console propert${sites.length === 1 ? 'y' : 'ies'}:\n${sites.map((s) => `- ${s.siteUrl} (${s.permissionLevel})`).join('\n')}`
			: 'This Google account has no Search Console properties.',
	}
}

// -------------------------------------------------------- search_analytics

const DIMENSIONS = [
	'date',
	'query',
	'page',
	'country',
	'device',
	'searchAppearance',
	'hour',
] as const

export const searchAnalyticsInputSchema = z.object({
	aggregationType: z
		.enum(['auto', 'byPage', 'byProperty'])
		.optional()
		.describe(
			'How results are grouped: by property or by page. Default auto.',
		),
	dataState: z
		.enum(['final', 'all', 'hourly_all'])
		.optional()
		.describe(
			"'final' (default) is settled data only; 'all' adds the last couple of days, which can still change; 'hourly_all' is needed for the hour dimension.",
		),
	dimensions: z
		.array(z.enum(DIMENSIONS))
		.max(4)
		.optional()
		.describe(
			'What to group rows by, e.g. ["query"], ["page"], ["date"] or ["query","page"]. Leave out for one total row.',
		),
	endDate: date
		.optional()
		.describe('Last day, YYYY-MM-DD. Default yesterday.'),
	filters: z
		.array(
			z.object({
				dimension: z.enum([
					'query',
					'page',
					'country',
					'device',
					'searchAppearance',
				]),
				expression: z.string().min(1).max(4096),
				operator: z
					.enum([
						'equals',
						'notEquals',
						'contains',
						'notContains',
						'includingRegex',
						'excludingRegex',
					])
					.default('equals'),
			}),
		)
		.max(10)
		.optional()
		.describe(
			"Rows must match all of these, e.g. {dimension:'page', operator:'contains', expression:'/blog/'}. Country is a 3-letter code like 'can'; device is DESKTOP, MOBILE or TABLET.",
		),
	rowLimit: z
		.number()
		.int()
		.min(1)
		.max(25000)
		.default(100)
		.describe('Most rows to return (1 to 25000). Default 100.'),
	siteUrl,
	startDate: date
		.optional()
		.describe('First day, YYYY-MM-DD. Default 28 days before endDate.'),
	startRow: z
		.number()
		.int()
		.min(0)
		.default(0)
		.describe('Rows to skip, for paging.'),
	type: z
		.enum(['web', 'image', 'video', 'news', 'discover', 'googleNews'])
		.default('web')
		.describe('Which search results. Default web.'),
})

type AnalyticsRow = {
	keys?: string[]
	clicks: number
	impressions: number
	ctr: number
	position: number
}

const day = (d: Date) => d.toISOString().slice(0, 10)

/** The default range: the 28 days ending yesterday. */
export function defaultRange(now = new Date()) {
	const end = new Date(now)
	end.setUTCDate(end.getUTCDate() - 1)
	const start = new Date(end)
	start.setUTCDate(start.getUTCDate() - 27)
	return { endDate: day(end), startDate: day(start) }
}

export async function searchAnalytics(
	access: GoogleAccess,
	args: unknown,
): Promise<ToolResult> {
	const input = searchAnalyticsInputSchema.parse(args)
	const fallback = defaultRange()
	const endDate = input.endDate ?? fallback.endDate
	let startDate = input.startDate
	if (!startDate) {
		const start = new Date(`${endDate}T00:00:00Z`)
		start.setUTCDate(start.getUTCDate() - 27)
		startDate = day(start)
	}
	const dimensions = input.dimensions ?? []
	const { rows = [], responseAggregationType } = await searchConsole<{
		rows?: AnalyticsRow[]
		responseAggregationType?: string
	}>(access.token, `${sitePath(input.siteUrl)}/searchAnalytics/query`, {
		aggregationType: input.aggregationType,
		dataState: input.dataState,
		dimensionFilterGroups: input.filters?.length
			? [{ filters: input.filters, groupType: 'and' }]
			: undefined,
		dimensions,
		endDate,
		rowLimit: input.rowLimit,
		startDate,
		startRow: input.startRow,
		type: input.type,
	})
	const table = rows.map((row) => ({
		...Object.fromEntries(dimensions.map((d, i) => [d, row.keys?.[i]])),
		clicks: row.clicks,
		ctr: Math.round(row.ctr * 10000) / 100,
		impressions: row.impressions,
		position: Math.round(row.position * 10) / 10,
	}))
	const totals = rows.reduce(
		(sum, row) => ({
			clicks: sum.clicks + row.clicks,
			impressions: sum.impressions + row.impressions,
		}),
		{ clicks: 0, impressions: 0 },
	)
	return {
		data: {
			dimensions,
			endDate,
			responseAggregationType,
			rows: table,
			siteUrl: input.siteUrl,
			startDate,
			type: input.type,
		},
		summary: rows.length
			? `${rows.length} row(s) for ${input.siteUrl}, ${startDate} to ${endDate} (${input.type}). These rows total ${totals.clicks} clicks and ${totals.impressions} impressions. ctr is a percentage.${rows.length === input.rowLimit ? ' There may be more rows: raise rowLimit or page with startRow.' : ''}`
			: `No Search Console data for ${input.siteUrl} from ${startDate} to ${endDate}.`,
	}
}

// ------------------------------------------------------------- inspect_url

export const inspectUrlInputSchema = z.object({
	languageCode: z
		.string()
		.max(20)
		.optional()
		.describe("Language for Google's messages, e.g. 'en-US'."),
	siteUrl,
	url: z
		.url()
		.max(2048)
		.describe('The full page URL to inspect. It must belong to siteUrl.'),
})

export async function inspectUrl(
	access: GoogleAccess,
	args: unknown,
): Promise<ToolResult> {
	const input = inspectUrlInputSchema.parse(args)
	const { inspectionResult } = await searchConsole<{
		inspectionResult?: {
			inspectionResultLink?: string
			indexStatusResult?: {
				verdict?: string
				coverageState?: string
				lastCrawlTime?: string
				googleCanonical?: string
				userCanonical?: string
			}
		}
	}>(access.token, '/v1/urlInspection/index:inspect', {
		inspectionUrl: input.url,
		languageCode: input.languageCode,
		siteUrl: input.siteUrl,
	})
	const index = inspectionResult?.indexStatusResult
	return {
		data: { inspectionResult: inspectionResult ?? {}, url: input.url },
		summary: index
			? `${input.url}: ${index.verdict ?? 'no verdict'}, ${index.coverageState ?? 'coverage unknown'}${index.lastCrawlTime ? `, last crawled ${index.lastCrawlTime}` : ''}${index.googleCanonical && index.googleCanonical !== input.url ? `. Google's canonical is ${index.googleCanonical}` : ''}.`
			: `Google returned no index status for ${input.url}.`,
	}
}

// ----------------------------------------------------------- list_sitemaps

export const listSitemapsInputSchema = z.object({
	siteUrl,
	sitemapIndex: z
		.url()
		.optional()
		.describe("Only the sitemaps listed in this sitemap index file's URL."),
})

type Sitemap = {
	path: string
	lastSubmitted?: string
	lastDownloaded?: string
	isPending?: boolean
	isSitemapsIndex?: boolean
	warnings?: string
	errors?: string
	contents?: { type: string; submitted?: string; indexed?: string }[]
}

export async function listSitemaps(
	access: GoogleAccess,
	args: unknown,
): Promise<ToolResult> {
	const input = listSitemapsInputSchema.parse(args)
	const query = input.sitemapIndex
		? `?sitemapIndex=${encodeURIComponent(input.sitemapIndex)}`
		: ''
	const { sitemap = [] } = await searchConsole<{ sitemap?: Sitemap[] }>(
		access.token,
		`${sitePath(input.siteUrl)}/sitemaps${query}`,
	)
	return {
		data: { siteUrl: input.siteUrl, sitemaps: sitemap },
		summary: sitemap.length
			? `${sitemap.length} sitemap(s) for ${input.siteUrl}:\n${sitemap
					.map(
						(s) =>
							`- ${s.path}: last read ${s.lastDownloaded ?? 'never'}, ${s.errors ?? 0} error(s), ${s.warnings ?? 0} warning(s)${s.isPending ? ', pending' : ''}`,
					)
					.join('\n')}`
			: `No sitemaps submitted for ${input.siteUrl}.`,
	}
}
