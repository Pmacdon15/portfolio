import {
	clerkDiscoveryDocument,
	configuredIssuer,
	metadataPreflight,
	notConfigured,
} from '@/mcp/oauth'

/*
 * Clerk's oauth-authorization-server document, served from this origin for MCP clients that
 * look for it on the MCP server's own domain. Its issuer stays Clerk's.
 */
export async function GET() {
	const issuer = configuredIssuer()
	if (!issuer) return notConfigured()
	return clerkDiscoveryDocument(issuer, 'oauth-authorization-server')
}

export const OPTIONS = metadataPreflight
