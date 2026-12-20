const contentSecurityPolicy = [
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
	"object-src 'none'",
].join('; ')

const securityHeaders = [
	{ key: 'Content-Security-Policy', value: contentSecurityPolicy },
	{ key: 'X-Frame-Options', value: 'DENY' },
	{ key: 'X-Content-Type-Options', value: 'nosniff' },
	{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
	{
		key: 'Permissions-Policy',
		value: 'camera=(), microphone=(), geolocation=()',
	},
	{
		key: 'Strict-Transport-Security',
		value: 'max-age=63072000; includeSubDomains',
	},
]

/** @type {import('next').NextConfig} */
const nextConfig = {
	reactCompiler: true,
	typedRoutes: true,
	poweredByHeader: false,
	async headers() {
		return [{ source: '/:path*', headers: securityHeaders }]
	},
}

export default nextConfig
