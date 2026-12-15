# Search Console MCP

A read-only Google Search Console connector for Claude (or any MCP client) at
`https://www.patmac.ca/api/mcp`. It reads every property your Google account can
see in Search Console, with no third-party service in between.

## Tools

| Tool | What it reads |
| --- | --- |
| `whoami` | Who is signed in and whether Google is linked |
| `list_sites` | Every Search Console property, with its exact `siteUrl` |
| `search_analytics` | Clicks, impressions, CTR and position, by query, page, date, country, device or search appearance, with filters |
| `inspect_url` | Index status, coverage, last crawl and canonical for one URL |
| `list_sitemaps` | Submitted sitemaps with their errors and warnings |

## How sign-in works

1. Claude connects to `/api/mcp`, gets a 401, and follows
   `/.well-known/oauth-protected-resource/api/mcp` to this site's Clerk instance.
2. You sign in to Clerk with Google. Clerk's Google connection asks Google for
   the extra scope `https://www.googleapis.com/auth/webmasters.readonly`.
3. Clerk issues Claude an OAuth token for this site and keeps your Google token,
   refreshing it as needed. This app stores no tokens.
4. Each request verifies the Clerk token and that its audience is this MCP
   server (`https://www.patmac.ca/api/mcp`, registered as an MCP server in Clerk).
   Each tool call then checks that your verified email is in
   `SEARCH_CONSOLE_ALLOWED_EMAILS`, asks Clerk for a current Google token
   (`getUserOauthAccessToken`) and calls the Search Console API with it.

## Setup

### Google Cloud

1. In the project that holds your OAuth client, enable the **Google Search
   Console API**.
2. On the OAuth consent screen (Data access), add the scope
   `https://www.googleapis.com/auth/webmasters.readonly`.
3. Set the app's publishing status to **In production**. In Testing mode Google
   expires refresh tokens after 7 days, so you'd have to sign in again weekly.
   An unverified app in production works for you; Google shows an "unverified
   app" warning on the consent screen that you can click through.
4. Create (or reuse) a **Web application** OAuth client and add the redirect URI
   that Clerk shows in its Google connection settings as an authorized redirect
   URI.

### Clerk

1. Create a Clerk application for this site (production instance on
   `patmac.ca`, with the DNS records Clerk asks for).
2. Sign-in: turn on **Google**, with **custom credentials** (the client ID and
   secret from Google Cloud), and add the scope
   `https://www.googleapis.com/auth/webmasters.readonly` under its scopes.
3. Register `https://www.patmac.ca/api/mcp` as an MCP server on the instance
   (Clerk then turns on CIMD client registration and the audience claim), so
   Claude can register itself and its tokens name this server.
4. Optional: restrict sign-ups to your own email.

### Vercel environment variables (Production and Preview)

Until the two Clerk keys are set, Clerk is skipped: the portfolio pages work as
before and the MCP answers that sign-in isn't configured.


| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key (needed at build time, so redeploy after setting it) |
| `CLERK_SECRET_KEY` | Clerk secret key |
| `SEARCH_CONSOLE_ALLOWED_EMAILS` | Your Google email; comma separated for more than one. Unset means nobody gets data |
| `MCP_ALLOWED_OAUTH_CLIENT_IDS` | Optional: only these Clerk OAuth client IDs may connect |
| `MCP_TOKEN_AUDIENCE` | Optional: `enforce`, `log` or `off`. Default `log`: Clerk's access tokens have no `aud` claim yet, so `enforce` (the token's audience must be `https://www.patmac.ca/api/mcp`) refuses every sign-in. Set `enforce` only once Clerk's tokens carry that audience |
| `NEXT_PUBLIC_SITE_URL` | Optional: the origin clients connect to, if it isn't the request's own host |

### Claude

Add a custom connector with the URL `https://www.patmac.ca/api/mcp`, connect, and
sign in with Google, allowing **View Search Console data**.

If you ever untick the Search Console permission, or Google shows "missing
scope", disconnect the connector and connect again.
