# Dust Wave Installer

Set up Portfolio, Scheduler, Store or Pool in your own GitHub and Cloudflare accounts. Once your site is online, use its **admin dashboard** to manage it.

**[Open Dust Wave Installer in your browser](https://codespaces.new/aindaco1/dust-wave-installer?quickstart=1)**

## Set up a site

1. Sign in to GitHub or [create an account](https://github.com/signup). For this private release, use an account with read access to the installer repository. Choose **Create codespace** or resume the one you used before. GitHub prepares the setup tools in a private online workspace.
2. Open the installer link in the workspace’s **.local/OPEN-INSTALLER.md** start file. Choose an app, name the site, and approve the GitHub connection. The wizard uses your signed-in account, suggests a repository name and detects your time zone. Check the suggested admin email or enter the address you want to use.
3. Connect Cloudflare. Choose from your domains or an available provider address, then review where the site will live. Most owners can leave the repository and Worker names as suggested. For sites on GitHub Pages, a public repository works on GitHub Free. Private Pages requires an eligible plan. Before choosing a public repository, review [what people can see on GitHub](#what-people-can-see-on-github).
4. Confirm creation. The installer creates the repository on GitHub and shows its actual name and link. Complete the service steps for your app to deploy it. Open the **admin dashboard** and bookmark it. The repository’s About section also links to the dashboard. Use it for bookings, orders, campaigns or portfolio edits.

You can stop the Codespace after setup. GitHub and Cloudflare keep hosting your site. To resume an unfinished installation, reopen the same Codespace. Deleting it removes its setup progress and workspace credentials. GitHub applies your account’s Codespaces allowances and charges. [Manage Codespaces](https://github.com/codespaces) · [GitHub Codespaces billing](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)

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

## Optional desktop setup

For an editable copy on your own computer, extract the desktop archive and open **Launch Dust Wave Installer**. It includes Node for the wizard. The desktop path uses Git, GitHub CLI, npm, and Ruby and Bundler for the builds that require them. It keeps projects under `~/Dust Wave Installations/<owner>/<repo>`. To run from source, clone this repository with its submodules and run `npm ci` followed by `npm start` with a supported patched Node release. [Desktop releases](https://github.com/aindaco1/dust-wave-installer/releases)

## What people can see on GitHub

Anyone can read files saved to a public GitHub repository, even before they appear on your website. Editing or deleting a file can leave an earlier version visible in Git history.

- **Pool.** Saving a campaign draft or uploading campaign media can make it visible on GitHub before you publish. Email addresses entered as campaign report recipients can also appear there. [Pool FAQ](https://thepool.fund/docs/#who-can-see-my-campaign-draft-on-github)
- **Store.** A product saved as a draft can already be readable on GitHub, along with catalog media uploaded to the repository. The product file can also contain the email addresses you enter for daily reports. Paid download files are delivered from the store’s private R2 bucket.
- **Portfolio.** Saving a draft writes it to GitHub. Uploaded images, videos and PDFs can be readable there before you publish them on the site.
- **Scheduler.** Public configuration includes the site’s display name and time zone. Scheduler stores bookings in the owner’s Cloudflare account and keeps calendar credentials with the Worker.

For Store and Pool reports, choose a project email address you are comfortable sharing publicly.

## Where setup information goes

The browser option keeps working copies, private resume settings and resource IDs inside the owner’s Codespace. The desktop option keeps this data on the owner’s computer. Both use the same product releases and setup steps. Public installation receipts live in each generated repository at `.dust-wave/install.json`. The admin email and provider credentials stay outside that receipt.

The start link authorizes the current installer session. Keep it private. GitHub manages the workspace sign-in. GitHub publishing requires an additional device approval for the owner’s repositories. The wizard sends service credentials to the chosen providers; Worker deployment uses a temporary private file. Enabling the commerce Worker deployment workflow explicitly saves a separate Cloudflare token in the owner’s GitHub Actions secrets.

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
