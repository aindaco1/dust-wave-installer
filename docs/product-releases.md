# Publishing a product update

The installer catalog is reviewed at release time. Each recipe has a source repository, immutable commit, export version, file selection, fictional first-install fixtures and a predicate for owner content. The exported repository records the chosen release, public configuration and generated Git tree. The installer keeps sign-in email and provider setup state on the owner’s machine.

The first distributable candidate is v0.1.1. Its Store and Pool exports use GitHub Pages for static publishing. Pre-release development checkouts from the v0.1.0 tag have a different source baseline and require manual review.

1. Select the upstream release and inspect its code, runtime requirements, storage migrations, submodule pins and install-specific changes. Give a changed starter an unambiguous version even if the upstream product version stayed constant.
2. Freeze the preceding recipe **and its templates, transforms and fixtures**. The current recipe exposes tested earlier recipes in `previousReleases`. Rebuilding an earlier recipe must reproduce its original tree for the same public settings. A new launcher can give an existing owner a guided update when their recorded version and source commit match a listed predecessor.
3. Build the new release from the clean export. Keep sample content fictional and add new samples only for fresh installs. Use an independent GitHub account and provider sandbox to rehearse publishing and product operations before public distribution.
4. Exercise a real Git upgrade with published content, an unpublished draft where applicable, deleted samples, changed supported settings and a concurrent owner edit. A custom application file should produce a review result. Exercise restart and an existing update pull request. Record what happens to stored data, how to restore it and which releases can be rolled back.
5. Add a predecessor to the guided path only for a tested migration. Releases requiring manual data changes should explain those steps in release notes. Follow the product’s migration and backup procedure before the owner deploys the change.
6. Run the documented installer checks, then build the launcher release. Owners running an older launcher can discover a newer published GitHub release from **Check for updates**. The wizard opens a PR in the owner’s repository. The owner retains the final merge and deployment decisions.

The installer's root Platform gitlink and the four products’ gitlinks are independent. When a product adopts a later Platform commit, update the product recipe and exact package versions together. [Platform consumer adoption](https://github.com/aindaco1/dust-wave-platform/blob/main/docs/consumer-adoption.md)
