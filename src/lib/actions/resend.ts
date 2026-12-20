'use server'
import { headers } from 'next/headers'
import { Resend } from 'resend'
import type z from 'zod'
import { EmailTemplate } from '@/components/ui/email-templates/contact-email'
import { formSchema } from '../zod/schemas'

const resend = new Resend(process.env.RESEND_API_KEY)

// Best-effort limit on how often one visitor can send the contact form.
// It lives in memory, so it only counts sends seen by one server instance.
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000
const RATE_LIMIT_MAX_SENDS = 5
const RATE_LIMIT_MAX_CLIENTS = 1000
const recentSends = new Map<string, number[]>()

function isRateLimited(clientKey: string): boolean {
	const now = Date.now()
	const windowStart = now - RATE_LIMIT_WINDOW_MS
	const sends = recentSends.get(clientKey) ?? []
	const recent = sends.filter((sentAt) => sentAt > windowStart)

	if (recent.length >= RATE_LIMIT_MAX_SENDS) {
		recentSends.set(clientKey, recent)
		return true
	}

	recent.push(now)
	recentSends.set(clientKey, recent)

	if (recentSends.size > RATE_LIMIT_MAX_CLIENTS) {
		for (const [key, times] of recentSends) {
			if (times.every((sentAt) => sentAt <= windowStart)) {
				recentSends.delete(key)
			}
		}
	}

	return false
}

async function getClientKey(): Promise<string> {
	const headerList = await headers()
	const forwardedFor = headerList.get('x-forwarded-for') ?? ''
	const clientIp = forwardedFor.split(',')[0].trim()
	return clientIp || headerList.get('x-real-ip') || 'unknown'
}

export async function sendEmail(values: z.infer<typeof formSchema>) {
	const validatedFields = formSchema.safeParse(values)

	if (!validatedFields.success) {
		throw new Error(`Error sending email: invalid form`)
	}

	if (isRateLimited(await getClientKey())) {
		throw new Error('Too many messages, please try again later')
	}

	const { data, error } = await resend.emails.send({
		from: 'Contact Form <contact@contact.patmac.ca>',
		to: ['patrick@patmac.ca'],
		subject: 'Contact Form Filled Out',
		react: EmailTemplate({
			name: validatedFields.data.full_name,
			email: validatedFields.data.email,
			message: validatedFields.data.message,
		}),
		replyTo: validatedFields.data.email,
	})

	console.log('Result: ', data)

	if (error) {
		console.error('Error ', error)
		throw new Error('Error sending email: please try again later')
	}
	return data
}
