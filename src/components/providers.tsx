'use client'

import { ClerkProvider } from '@clerk/nextjs'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type React from 'react'

const queryClient = new QueryClient()

export function Providers({ children }: { children: React.ReactNode }) {
	const app = (
		<QueryClientProvider client={queryClient}>
			{children}
		</QueryClientProvider>
	)
	// Clerk is skipped until its keys are set, so the site keeps working.
	if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return app
	return <ClerkProvider>{app}</ClerkProvider>
}
