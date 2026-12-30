# Deploying Oddbird

[Oddbird](../README.md) · [Local setup](../CONTRIBUTING.md#local-development) · [Architecture](architecture.md)

The production Worker follows `main` through [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/). [GitHub Actions](../.github/workflows/ci.yml) runs a separate read-only check on pull requests using loopback addresses. It receives no deployment secrets.

## Deployment boundaries

| Location               | Settings                                                                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker build           | `NODE_VERSION=26.15.1`, `SKIP_DEPENDENCY_INSTALL=1`, `PUBLIC_CONVEX_URL` and `PUBLIC_CONVEX_SITE_URL`                                                                   |
| Worker build secrets   | `CONVEX_DEPLOY_KEY` for the intended production deployment                                                                                                              |
| Worker runtime secrets | Optional OCR credentials and model selection from [.env.example](../.env.example)                                                                                       |
| Convex deployment      | `SITE_URL` set to the deployed app origin and a unique, stable `BETTER_AUTH_SECRET`. Optional `RESEND_API_KEY` and `EMAIL_FROM` enable [account email](#account-email). |

Convex supplies the public client URL and HTTP actions URL. Both URLs are compiled into the app. Keep the deployment key, auth secret and provider credentials out of public variables, Git, CI logs and issue reports.

## Choosing the OCR provider and model

Oddbird sends each scan directly to Anthropic by default. Only `ANTHROPIC_API_KEY` is needed. The server chooses one provider for every OCR mode. It never retries through the other provider, even if both keys exist. If the selected key is missing or the provider name is invalid, players can still enter clues by hand.

| `OCR_PROVIDER`       | Key                  | Optional model override | Default model                 |
| -------------------- | -------------------- | ----------------------- | ----------------------------- |
| `anthropic` or unset | `ANTHROPIC_API_KEY`  | `ANTHROPIC_MODEL`       | `claude-sonnet-5-6`           |
| `openrouter`         | `OPENROUTER_API_KEY` | `OPENROUTER_MODEL`      | `anthropic/claude-sonnet-5.6` |

Choose a model that accepts images and structured JSON output. Set these private variables in `.env.local` and restart `vp dev` for local use. For production, open the **oddbird** Worker in Cloudflare, add or edit a **Secret** under **Settings → Variables and Secrets**, then select **Deploy**. Worker secrets survive GitHub deployments.

To switch to OpenRouter, set its key and `OCR_PROVIDER=openrouter`. To switch back, set `OCR_PROVIDER=anthropic` or remove the provider override. Keep API keys out of source control and public variables.

## Account email

Set `RESEND_API_KEY` and `EMAIL_FROM` in your Convex deployment settings. Use a Resend sending key and a sender on a verified domain, such as `Oddbird <hello@example.com>`. Keep `SITE_URL` set to the app origin. Reopen the sign-in sheet to see the email options. Password sign-in works without these settings.

See the [account guide](guide.md#account-email) for sign-in, verification and password recovery.

## Workers Builds

1. Set the production branch to `main` and the root directory to `/`. Keep production credentials out of previews and untrusted branches.
2. Use `pnpm install --frozen-lockfile && pnpm exec vp run ci` as the build command.
3. Use `pnpm exec vp run --no-cache deploy:production` as the deploy command. The [deployment script](../scripts/deploy-production.sh) checks the branch and Convex target, updates the backend, publishes the checked Worker and verifies the site, guest session and redirect.
4. Keep the Worker domain attached in Cloudflare. The automated deployment leaves domain management to the dashboard.

The production script and legacy redirect are specific to this installation. For a separate installation, choose your own Worker and domain in [cloudflare.config.ts](../cloudflare.config.ts), update the origin in [the redirect](../src/hooks.server.ts) and [its test](../tests/domain.test.ts), and replace the target URL checks and verification URLs in the deployment script before publishing.

## Usage warnings

Each release checks the current deployment's [Convex usage](https://docs.convex.dev/production/usage-limits). The build log warns at 0.05 GB in a day or 0.6 GB in a month for either database I/O or egress, and at 50,000 calls in a day or 600,000 in a month. The check runs only at deploy time. It never blocks a release. To check between deployments, run `vp exec convex deployment usage --deployment <target> --json | vp exec node scripts/usage.mjs`.

Convex also supports ongoing warnings configured per deployment. Run `vp exec convex deployment usage-limits list --deployment <target>` to see them. The native thresholds use whole units. Warnings leave the service running. Review [team usage and plan allowances](https://docs.convex.dev/production/state/limits) separately if other projects share the account.

## Local verification

`vp run deploy:check` builds the Worker and performs a deployment dry run. `vp preview` serves that build locally. A dry run does not publish a Worker or deploy Convex functions.
