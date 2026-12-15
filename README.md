# Dust Wave Installer

Install Scheduler, Store, Pool or Portfolio in your own GitHub and Cloudflare accounts. Each installation has its own public repository and admin dashboard.

**[Download Dust Wave Installer](https://github.com/aindaco1/dust-wave-installer/releases/latest)**

Choose the disk image for Apple silicon Macs, the x64 setup executable for Windows or the amd64 Debian package for Debian and Ubuntu. Windows may show a publisher warning because the executable is unsigned. Each release includes SHA-256 checksums.

## Set up a site

1. Download your installer under **Assets** on the release page. On macOS, open the disk image and drag Dust Wave Installer to Applications. On Windows, open the setup executable. On Debian or Ubuntu, open the Debian package in your software installer. Launch **Dust Wave Installer** and choose an app.
2. Name your site and choose **Sign in with GitHub**. Your usual browser opens GitHub. Enter the short code shown in the installer and approve **Dust Wave Installer**. When you return, the installer shows your verified GitHub account and fills in the owner and email when available. New users can create an account on GitHub. [Create a GitHub account](https://github.com/signup)
3. Choose **Sign in with Cloudflare** and approve the matching code in your browser. The installer selects a sole account or asks which one to use, then looks up its domains and free Worker address. The wizard suggests a repository name, detects your time zone and checks for address conflicts. Review the settings and choose **Create public repository**. Anyone can read files and their history, including Portfolio drafts and uploads and Store or Pool draft content. [What people can see on GitHub](#what-people-can-see-on-github)
4. Follow the service steps for your app and choose **Deploy app**. GitHub Actions runs the build in your repository. Use **Continue setup** to return to the installation, check progress, or finish a DNS change. When the installer verifies the site, open and bookmark its **admin** link. Replace the sample content and check settings there before sharing your site.

GitHub approval covers public repositories and workflows, profile, email and organization membership. It can apply to other public repositories you manage. The installer keeps your sign-in in memory until you quit or the grant expires. To withdraw approval, open your authorized OAuth apps on GitHub. [Manage authorized GitHub apps](https://github.com/settings/applications)

| Product | Hosting and setup | What you receive |
| --- | --- | --- |
| Scheduler | Cloudflare Worker with assets and a SQLite Durable Object, Google Calendar, Turnstile, Resend | A paused booking page with a sample meeting type. Connect the calendar and verify the schedule in admin before enabling bookings. |
| Store | GitHub Pages storefront and a Cloudflare checkout Worker, KV, Durable Object, R2, Stripe sandbox, Turnstile, Resend | A sample physical item with variants, a download and a ticket. Configure inventory and confirm test fulfillment in Store. |
| Pool | GitHub Pages campaign site and a Cloudflare pledge Worker, KV, Durable Objects, Stripe sandbox, Turnstile, Resend | One fictional campaign with two reward tiers and an update. Verify test pledging and deadline settlement in Pool. |
| Portfolio | GitHub Pages, Cloudflare Worker and D1, GitHub publishing app, Resend | Owner-branded visitor site and editor. A fictional gallery, writing sample and bio start in the draft. Publish uses the owner’s GitHub repository. |

Use an HTTPS address where the app owns the root path. Portfolio, Store and Pool publish static files to GitHub Pages using a custom domain or the owner’s root GitHub Pages repository. Store checkout and Pool pledges go directly to their respective Cloudflare Workers and Stripe. GitHub Free supports Pages from a public repository. Serving Pages from a private repository requires an eligible paid plan. For a workers.dev address, choose the actual Worker name and your account’s registered subdomain. The wizard checks for conflicting hostnames. [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Custom domains for GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site)

## Connect the app’s services

Choose **Continue setup** to reopen an installation. The service panels are specific to that app.

- **Cloudflare, all four apps.** Your browser asks you to approve Cloudflare Wrangler. The installer then lists your accounts and looks up your domains and Worker address. For a custom GitHub Pages address, the installer shows the CNAME to copy when DNS needs a manual change.
- **Resend, all four apps.** Choose **Connect Resend** and approve your team in the browser. The installer detects approval, lists the team’s domains and suggests an editable sender when one domain is verified for sending. When several qualify, choose one. You can also add a domain you control. Review the outgoing mail records. The installer can add missing records in Cloudflare and request verification. If another provider hosts DNS, open the domain in Resend for assisted setup or copy the displayed records. Once verified, choose a From address. You can send a test message to the installation owner and check its delivery status. Deployment can create a sending-only key restricted to the verified domain. [Resend domains](https://resend.com/domains)
- **Stripe, Store and Pool.** Create or select a sandbox. Paste the test keys separately or import both from text or a local file. The installer identifies the account and checks access to the app’s checkout resources. After Worker deployment, configure the webhook to subscribe to the app’s events and install its signing secret. Run a sample purchase or pledge with a Stripe test card, then follow the endpoint link to confirm a successful delivery. Live payment activation is a separate step in the generated app’s release instructions. [Stripe setup guide](docs/stripe-setup.md) · [Stripe testing](https://docs.stripe.com/testing)
- **Google Calendar, Scheduler.** A single calendar owner can use Google’s Personal mode onboarding. Workspace or shared installations can use the guided Internal or External setup. The installer supplies the exact redirect URI. In the optional local source workflow, if Google Cloud CLI is signed in, you can select a project, check Calendar API status and enable it from the wizard. You can also complete those steps in the linked Console. Import the web client JSON on your computer or enter the client details manually. After deployment, open Scheduler admin, connect your Google account, choose the calendars, and verify the connection. [Google Auth Platform setup](https://support.google.com/cloud/answer/15544987)

Use the generated project’s release instructions to replace samples and configure live operation.

## Other ways to run the installer

The browser version runs in a private GitHub Codespace. Open **.local/OPEN-INSTALLER.md** in that workspace and follow its launch link. The browser wizard supports a choice of public or private repositories. On GitHub Free, choose public for an app that uses Pages. Resume the same Codespace to continue setup, and stop it between sessions to manage usage. [Open browser setup](https://codespaces.new/aindaco1/dust-wave-installer?quickstart=1) · [Codespaces billing](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces)

For an editable local checkout, use the optional source launcher with Git, GitHub CLI, npm and the build tools required by your app. Clone this repository with submodules, run `npm ci` and then `npm start` on a supported patched Node release. This workflow keeps projects under `~/Dust Wave Installations/<owner>/<repo>`.

## What people can see on GitHub

Anyone can read files saved to a public GitHub repository, even before they appear on your website. Editing or deleting a file can leave an earlier version visible in Git history.

- **Pool.** Saving a campaign draft or uploading campaign media can make it visible on GitHub before you publish. Email addresses entered as campaign report recipients can also appear there. [Pool FAQ](https://thepool.fund/docs/#who-can-see-my-campaign-draft-on-github)
- **Store.** A product saved as a draft can already be readable on GitHub, along with catalog media uploaded to the repository. The product file can also contain the email addresses you enter for daily reports. Paid download files are delivered from the store’s private R2 bucket.
- **Portfolio.** Saving a draft writes it to GitHub. Uploaded images, videos and PDFs can be readable there before you publish them on the site.
- **Scheduler.** Public configuration includes the site’s display name and time zone. Scheduler stores bookings in the owner’s Cloudflare account and keeps calendar credentials with the Worker.

For Store and Pool reports, choose a project email address you are comfortable sharing publicly.

## Where setup information goes

The native app keeps private resume settings and resource IDs on your computer. GitHub keeps the generated public repository. The Codespaces workflow keeps its working copy and private resume settings inside your Codespace. Public installation receipts live in each generated repository at `.dust-wave/install.json`. The admin email and provider credentials stay outside that receipt.

Native deployment sends the Cloudflare setup token and Worker settings to an encrypted GitHub Actions environment restricted to one protected setup tag. Keep the installer open through verification. If you close it, reopen the installation to finish removing that environment and its credentials. In the Codespaces or source workflow, the start link authorizes the current installer session. Keep it private. GitHub publishing uses an additional device approval, and Worker deployment uses a temporary private file. Enabling the commerce Worker deployment workflow explicitly saves a separate Cloudflare token in the owner’s GitHub Actions secrets.

## Update Dust Wave Installer

Version 0.5.0 adds signed updates from the public GitHub releases. If you have version 0.4.0 or earlier, download and install the newer desktop app once. Your installation records are kept in the app’s data directory. [Download Dust Wave Installer](https://github.com/aindaco1/dust-wave-installer/releases/latest)

The installer checks for new versions at startup, at most once every 24 hours. To check manually, select the circled down-arrow in the top-right corner of the installer window. Hover over it to see **Check for Installer Updates…**. In versions 0.5.0 and 0.5.1, use the Help menu to get the newer installer. Review the available version and finish any active site setup before choosing to install and restart. The installer verifies the update signature before installing it. On Debian or Ubuntu, the system may ask for your administrator password.

## Resume setup

Reopen Dust Wave Installer and choose **Continue setup** if you closed the app during deployment. This verifies the installation and removes its temporary GitHub Actions credentials. Bookmark the admin address to manage the site.

## Update an installed site

In the desktop app, open **Check for site updates** and choose the owner and repository. Use GitHub sign-in for a private repository. The check reconstructs the installed baseline from the reviewed product export and looks for code changes. Owner content, deleted samples and supported commerce settings survive eligible updates. Custom code, dependencies, unknown files, and conflicting settings are listed for review. An eligible update creates a branch and pull request. The owner reviews the checks and controls the merge and deployment.

Each installer release includes one tested version of each app. Its release notes list all four versions. Fresh installations and site update checks use those same versions. Updating the installer keeps deployed sites on their existing versions until their owners choose to update. Each starter pins its product and Platform revisions. A new app version becomes available after its recipe and upgrade path have been tested and shipped in an installer release. Product storage, encryption keys and deployment identities stay with the owner. [Maintaining product releases](docs/product-releases.md) For releases with data migrations, follow that product’s explicit backup and recovery procedure.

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

The browser contract suite uses controlled provider responses. The local installation suite exercises the actual wizard, Git and source recipes in a temporary directory. It downloads pinned source unless `DUST_WAVE_SOURCE_MIRRORS` points at a directory containing the four corresponding Git repositories. The bundle check opens an extracted launcher, reads its catalog and verifies its checksum. See the [Tauri packaging instructions](scripts/native/README.md) for native packages. The optional source launcher uses separate `launcher-v*` tags. The [native build history](scripts/native/README.md#source-for-earlier-releases) links older downloads to their source commits.

Product modules are consumed from immutable Git submodules. The installer uses Dust Wave Platform for bounded request and response reading, subprocess control and server shutdown. The workflow design draws on EveryApp’s guided setup and resource ownership model. Hosting, authentication and publishing belong to each installed product. [Dust Wave Platform](https://github.com/aindaco1/dust-wave-platform) · [EveryApp](https://github.com/every-app/every-app)

The Portfolio recipe uses a curated export of R. Barela’s site code and original fictional starter assets. The rights holder approved redistribution of the reviewed code in this starter. The original artist’s writing, artwork and media are excluded. Product and dependency notices stay with their respective owners.
