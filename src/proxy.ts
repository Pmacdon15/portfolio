import { clerkMiddleware } from '@clerk/nextjs/server'
import {
	type NextFetchEvent,
	type NextRequest,
	NextResponse,
} from 'next/server'

/*
 * Clerk on every request, as in the other patmac.ca apps. No page is
 * protected here: the MCP route checks its own bearer token. Until the Clerk
 * keys are set, Clerk is skipped so the portfolio itself keeps working.
 */
const withClerk = clerkMiddleware()

export function proxy(req: NextRequest, event: NextFetchEvent) {
	if (
		!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
		!process.env.CLERK_SECRET_KEY
	) {
		return NextResponse.next()
	}
	return withClerk(req, event)
}

export const config = {
	matcher: [
		'/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|pptx?)).*)',
		'/(api|trpc)(.*)',
	],
}
