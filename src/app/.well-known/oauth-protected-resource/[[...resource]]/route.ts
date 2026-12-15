import {
	configuredIssuer,
	METADATA_CORS_HEADERS,
	metadataPreflight,
	notConfigured,
	protectedResourceMetadata,
} from '@/mcp/oauth'

/*
 * OAuth Protected Resource Metadata (RFC 9728): tells an MCP client that
 * /api/mcp is protected by this site's Clerk instance. Served at
 * /.well-known/oauth-protected-resource/api/mcp and at the bare path.
 */
export function GET(req: Request) {
	const issuer = configuredIssuer()
	if (!issuer) return notConfigured()
	return Response.json(protectedResourceMetadata(req, issuer), {
		headers: { ...METADATA_CORS_HEADERS, 'Cache-Control': 'max-age=3600' },
	})
}

export const OPTIONS = metadataPreflight
