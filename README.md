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

Choose an app, enter your GitHub owner and new repository name, then review the site and Worker addresses. **Create local repository** produces a clean Git history. **Publish** creates a GitHub repository with the visibility you choose. Private is the default. A public repository exposes its source and content files, including the Portfolio editor draft. The generated project includes its own README and pinned dependencies.

| Product | Hosting and setup | What you receive |
| --- | --- | --- |
| Portfolio | GitHub Pages, Cloudflare Worker and D1, GitHub publishing app, Resend | Owner-branded visitor site and editor. A fictional gallery, writing sample and bio start in the draft. Publish uses the owner’s GitHub repository. |
| Scheduler | Cloudflare Worker with assets and a SQLite Durable Object, Google Calendar, Turnstile, Resend | A paused booking page with a sample meeting type. Connect the calendar and verify the schedule in admin before enabling bookings. |
| Store | GitHub Pages storefront and a Cloudflare checkout Worker, KV, Durable Object, R2, Stripe sandbox, Turnstile, Resend | A sample physical item with variants, a download and a ticket. Configure inventory and confirm test fulfillment in Store. |
| Pool | GitHub Pages campaign site and a Cloudflare pledge Worker, KV, Durable Objects, Stripe sandbox, Turnstile, Resend | One fictional campaign with two reward tiers and an update. Verify test pledging and deadline settlement in Pool. |

Use an HTTPS address where the app owns the root path. Portfolio, Store and Pool publish static files to GitHub Pages using a custom domain or the owner’s root GitHub Pages repository. Store checkout and Pool pledges go directly to their respective Cloudflare Workers and Stripe. GitHub Free supports Pages from a public repository. Serving Pages from a private repository requires an eligible paid plan. For a workers.dev address, choose the actual Worker name and your account’s registered subdomain. The wizard checks for conflicting hostnames. [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Custom domains for GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site)

Use **Continue setup** to return to a local installation. Each provider action explains its effect. Choose a verified From address for email. DNS verification can take time. For commerce, make a test payment or pledge only after the matching endpoint is registered and its signing secret installed. Use the generated project’s release instructions to replace samples and configure live operation.

## What the launcher stores

Local projects live under `~/Dust Wave Installations/<owner>/<repo>`. The private `.state` directory beside them records resume settings and resource IDs. `.sources` caches pinned public source revisions. Set `DUST_WAVE_INSTALLER_HOME` to choose another directory before starting the launcher. Each Git repository contains a versioned receipt under `.dust-wave/install.json`. The owner’s editor sign-in address stays outside this receipt.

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
