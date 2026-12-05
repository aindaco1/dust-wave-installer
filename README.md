# Dust Wave Installer

A local browser wizard for setting up and updating independently hosted copies of Portfolio, Scheduler, Store and Pool. The owner gets the source repository, hosting account and product admin interface. The installer can be closed after setup.

## Open the installer

Extract the archive for your operating system and open **Launch Dust Wave Installer**. It starts a local server on your computer and opens your browser. Keep the launcher window open while using the wizard. Closing it ends the session. Treat the launcher URL as private.

The archive includes Node for running the wizard. Git is needed to prepare an application. Install GitHub CLI to publish a repository, check for updates or configure GitHub. Cloudflare deployment also uses npm, and the Jekyll builds use Ruby and Bundler. GitHub builds the hosted static sites. The wizard opens the providers’ own authorization and configuration screens. An operating system may ask for approval to run a downloaded launcher script. [Git](https://git-scm.com/downloads) · [GitHub CLI](https://cli.github.com/) · [Node.js](https://nodejs.org/en/download) · [Bundler](https://bundler.io/)

To run from a source checkout, use a supported patched Node release such as 26.12.1.

```sh
git clone --recurse-submodules https://github.com/aindaco1/dust-wave-installer.git
cd dust-wave-installer
npm ci
npm start
```

## Install a product

1. Choose an app and give it a name. The installer suggests a repository and Worker name and detects this device’s time zone. Pick another zone from the list if your business uses a different one. **Check this computer** lists missing tools.
2. Choose **Create a GitHub account** if needed. Return after verifying your email, sign in, and choose **Find GitHub accounts**. Select yourself or an organization where you can create a repository. **Check repository name** checks GitHub before publishing and offers an alternative if the name is taken.
3. Connect Cloudflare and choose an account to see its active domains and its registered Workers subdomain. Select an address and check it against existing Workers and DNS records. For Scheduler, one address serves the site and booking API. For Portfolio, Pool and Store, choose a GitHub Pages site address and a separate Worker address. You can also enter addresses manually.
4. Review the setup, then choose **Create local installation**. **Publish** creates the repository in your account, checks the default branch and administrator access, and checks Actions for sites that use Pages. Private is the default. A public repository exposes its files, including Portfolio editor drafts and uploaded media. The generated repository has a clean history, its own README and pinned dependencies.

| Product | Hosting and setup | What you receive |
| --- | --- | --- |
| Portfolio | GitHub Pages, Cloudflare Worker and D1, GitHub publishing app, Resend | Owner-branded visitor site and editor. A fictional gallery, writing sample and bio start in the draft. Publish uses the owner’s GitHub repository. |
| Scheduler | Cloudflare Worker with assets and a SQLite Durable Object, Google Calendar, Turnstile, Resend | A paused booking page with a sample meeting type. Connect the calendar and verify the schedule in admin before enabling bookings. |
| Store | GitHub Pages storefront and a Cloudflare checkout Worker, KV, Durable Object, R2, Stripe sandbox, Turnstile, Resend | A sample physical item with variants, a download and a ticket. Configure inventory and confirm test fulfillment in Store. |
| Pool | GitHub Pages campaign site and a Cloudflare pledge Worker, KV, Durable Objects, Stripe sandbox, Turnstile, Resend | One fictional campaign with two reward tiers and an update. Verify test pledging and deadline settlement in Pool. |

Use an HTTPS address where the app owns the root path. Portfolio, Store and Pool publish static files to GitHub Pages using a custom domain or the owner’s root GitHub Pages repository. Store checkout and Pool pledges go directly to their respective Cloudflare Workers and Stripe. GitHub Free supports Pages from a public repository. Serving Pages from a private repository requires an eligible paid plan. For a workers.dev address, choose the actual Worker name and your account’s registered subdomain. The wizard checks for conflicting hostnames. [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Custom domains for GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site)

## Connect the app’s services

Choose **Continue setup** to reopen an installation. The service panels are specific to that app.

- **Resend, all four apps.** Authorize your Resend team, then choose a sending domain or add one you control. Review the outgoing mail records. The installer can add missing records in Cloudflare and request verification. If another provider hosts DNS, open the domain in Resend for assisted setup or copy the displayed records. Once verified, choose a From address. You can send a test message to the installation owner and check its delivery status. Deployment can create a sending-only key restricted to the verified domain. [Resend domains](https://resend.com/domains)
- **Stripe, Store and Pool.** Create or select a sandbox and enter its test keys. The installer identifies the account and checks access to the app’s checkout resources. After Worker deployment, configure the webhook to subscribe to the app’s events and install its signing secret. Run a sample purchase or pledge with a Stripe test card, then follow the endpoint link to confirm a successful delivery. Live payment activation is a separate step in the generated app’s release instructions. [Stripe testing](https://docs.stripe.com/testing)
- **Google Calendar, Scheduler.** A single calendar owner can use Google’s Personal mode onboarding. Workspace or shared installations can use the guided Internal or External setup. The installer supplies the exact redirect URI. If Google Cloud CLI is signed in, you can select a project, check Calendar API status and enable it from the wizard. You can also complete those steps in the linked Console. Import the web client JSON on your computer or enter the client details manually. After deployment, open Scheduler admin, connect your Google account, choose the calendars, and verify the connection. [Google Auth Platform setup](https://support.google.com/cloud/answer/15544987)

Use the generated project’s release instructions to replace samples and configure live operation.

## What the launcher stores

Local projects live under `~/Dust Wave Installations/<owner>/<repo>`. The private `.state` directory beside them records resume settings, the selected account ID and resource IDs. Reconnect to Cloudflare after restarting the launcher. The discovery token stays in the launcher session. `.sources` caches pinned public source revisions. Set `DUST_WAVE_INSTALLER_HOME` to choose another directory before starting the launcher. Each Git repository contains a versioned receipt under `.dust-wave/install.json`. The owner’s editor sign-in address stays outside this receipt.

The launcher listens on loopback. Its API requires the private token issued for that launch. Provider credentials entered in the wizard stay local until the chosen action sends them to the intended provider. Worker deployment passes secrets through a temporary private file. GitHub and Wrangler manage their own local login sessions. Enabling the commerce Worker deployment workflow explicitly stores a separate Cloudflare token in the owner’s GitHub Actions secrets.

## Update an installation

Open **Check for updates** and choose the owner and repository. Use GitHub sign-in for a private repository. The check reconstructs the installed baseline from the reviewed product export and looks for code changes. Owner content, deleted samples and supported commerce settings survive eligible updates. Custom code, dependencies, unknown files, and conflicting settings are listed for review. An eligible update creates a branch and pull request. The owner reviews the checks and controls the merge and deployment.

Each starter release pairs a product revision with exact Platform pins. The first launcher ships one reviewed version of each product. New upstream releases need an installer recipe and a validated migration from the preceding export. A newer available launcher or product release appears in the update check when GitHub release metadata is available. Product storage, encryption keys and deployment identities stay with the owner. [Maintaining product releases](docs/product-releases.md) For releases with data migrations, follow that product’s explicit backup and recovery procedure.

## Development and release

```sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
npm run test:installs
npm run test:upgrades
npm run bundle
node launcher/check-bundle.mjs
```

The browser contract suite uses controlled provider responses. The local installation suite exercises the actual wizard, Git and source recipes in a temporary directory. It downloads pinned source unless `DUST_WAVE_SOURCE_MIRRORS` points at a directory containing the four corresponding Git repositories. The bundle check opens an extracted launcher, reads its catalog and verifies its checksum. Release tags run the desktop archive workflow and prepare a draft release.

Product modules are consumed from immutable Git submodules. The installer uses Dust Wave Platform for bounded request and response reading, subprocess control and server shutdown. The workflow design draws on EveryApp’s guided setup and resource ownership model. Hosting, authentication and publishing belong to each installed product. [Dust Wave Platform](https://github.com/aindaco1/dust-wave-platform) · [EveryApp](https://github.com/every-app/every-app)

The Portfolio recipe uses a curated export of R. Barela’s site code and original fictional starter assets. The source repository has no declared reuse license at its pinned revision. A public distribution should carry the rights holder’s chosen terms. Product and dependency notices stay with their respective owners.
