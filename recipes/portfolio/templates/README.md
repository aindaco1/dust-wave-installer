# Your portfolio

The public site starts with your name and an empty gallery. Open the editor at `/admin/` to see the fictional draft project, writing sample and sample bio. Replace or remove the samples and uncheck the sample portfolio setting before publishing. Saving a draft writes to the repository. Anyone who can read the repository can see saved drafts and uploads, including through Git history.

## Run locally

Use Node 26.12.1 or later on the 26.x line, Git, Ruby 3.3 and Bundler. From a recursive clone, run:

```sh
git submodule update --init --recursive
npm ci
bundle install
npm run dev
```

Open the visitor site at http://127.0.0.1:4321 and its local editor at http://127.0.0.1:4322/admin/. Local changes stay in .local/.

## Host and publish

Use GitHub Pages with the Actions build source and a hostname where the site owns the root path. The Pages workflow builds the published catalog with its production validation. The editor origin is configured in admin/config.json.

Deploy the editor API to the configured Worker hostname. Create its D1 session database, set its ID in worker/wrangler.jsonc, and apply migrations. Create your own private GitHub App with repository contents read/write and Actions read, and install it on this repository. Set EDITOR_EMAILS (your comma-separated private sign-in roster), GITHUB_APP_CLIENT_ID, GITHUB_APP_INSTALLATION_ID, GITHUB_APP_PRIVATE_KEY (PKCS#8), RESEND_API_KEY (sending access for your domain), and EMAIL_FROM on the Worker. Use the Worker secret prompts. The private sign-in roster is separate from the optional public contact email in the editor.

```sh
npx wrangler d1 migrations apply DB --remote --config worker/wrangler.jsonc
npx wrangler deploy --config worker/wrangler.jsonc
```

Sign in through /admin/, save, preview and publish a replacement project. A publishing commit triggers the Pages workflow. Keep the last published catalog and working draft together when recovering the repository.
