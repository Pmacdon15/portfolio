import {
	clerkDiscoveryDocument,
	configuredIssuer,
	metadataPreflight,
	notConfigured,
} from '@/mcp/oauth'

/*
 * Clerk's openid-configuration document, served from this origin for MCP clients that
 * look for it on the MCP server's own domain. Its issuer stays Clerk's.
 */
export async function GET() {
	const issuer = configuredIssuer()
	if (!issuer) return notConfigured()
	return clerkDiscoveryDocument(issuer, 'openid-configuration')
}

export const OPTIONS = metadataPreflight
