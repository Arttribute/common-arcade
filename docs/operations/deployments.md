# Deployment flow

AWS deploys are manual during bootstrap. The workflow assumes a short-lived AWS
role through GitHub OIDC and targets a protected GitHub environment.

1. Run `diff` for `development` or `staging`.
2. Review the synthesized templates and change set.
3. Run `deploy` with the exact confirmation input.
4. Verify `/healthz`, logs, alarms, and rollback behavior.
5. Promote the same commit; do not rebuild mutable production artifacts.

Vercel previews come from the Git integration. Production promotion remains
protected in Vercel until the web surface has a verified control API endpoint.

## Staging realtime tests

The staging realtime task and its load balancer are provisioned only while
staging realtime is enabled. The same public URL returns
`503 staging_realtime_paused` while asleep. The wake operation waits for
CloudFront and the task's `/healthz` endpoint before handing off to a test.

With AWS credentials for the staging stack, run a test and shut down the
runtime when the test exits.

```sh
scripts/staging-realtime.sh run -- sh -c 'curl -fsS "$ARCADE_STAGING_URL/healthz"'
```

For a shared manual session, use `scripts/staging-realtime.sh wake`, then run
`scripts/staging-realtime.sh sleep` after the last tester is done.

## Web Analytics

The web app mounts `@vercel/analytics/next` once in its root layout to track page
views across all routes, including client-side navigation. No additional
environment variables are required; local development does not send page views.

1. Open the `common-arcade` project in Vercel, select **Analytics**, and enable
   Web Analytics.
2. Deploy the web app through the normal deployment flow after enabling it.
3. Visit the deployed site and navigate between pages. In the browser Network
   panel, verify that the analytics script loads and page-view requests to
   `/_vercel/insights/view` succeed.
4. Confirm visits appear in the project's Analytics dashboard. Browser blockers
   may prevent analytics requests, so disable them for this verification.

See the [Vercel Web Analytics quickstart](https://vercel.com/docs/analytics/quickstart).

## Commons service delegation

The live Arcade website currently uses the `development` ControlPlane stack.
Confirm the Vercel `ARCADE_API_URL` against the stack's `StudioApiUrl` before
selecting a deployment stage; the website's production target does not imply
an AWS stack named `production`.

Commons client-credentials tokens identify the Agent Commons service by `azp`
(client ID), and may omit `sub`. Both the control API and realtime gateway
allowlist must include that client ID. Client IDs are public identifiers;
client secrets belong only in runtime secret stores. Verify delegated project
access and rejection of access-key management after a deployment.
