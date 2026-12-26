# Publishing the extension to the Visual Studio Marketplace

**Status: set up on 2026-12-12.** The publisher `amahallawy`, its Trusted
Publishing policy and the `MARKETPLACE_PUBLISH` variable exist, and 0.4.0 was
the first version published. The listing is
<https://marketplace.visualstudio.com/items?itemName=amahallawy.jawab>.
The steps below are kept for reference, in case any of it has to be redone.

The release workflow sends each release's `.vsix` to the Marketplace once the
three one-time steps below are done. They need the owner's Microsoft account,
so nobody else (and no agent) can do them. The reasoning is in
[AgDR-0007](agdr/AgDR-0007-marketplace-publishing.md).

No token or password goes into this repository at any point. Microsoft retired
the access tokens older guides describe on 2026-12-01; the workflow uses
GitHub's trusted publishing instead.

## One-time setup (owner)

1. **Create the publisher.** Open <https://marketplace.visualstudio.com/manage>,
   sign in with a Microsoft account and choose **Create publisher**.
   - **ID:** `amahallawy`. It must match `publisher` in `vscode/package.json`
     exactly, and it cannot be changed afterwards.
   - **Name:** what people see on the listing, for example `Ahmed Mahallawy`.
2. **Add a Trusted Publishing policy.** On the publisher's page open the
   **Trusted Publishing** tab and add a GitHub policy:
   - Repository owner: `amahallawy`
   - Repository: `jawab`
   - Workflow file: `release.yml`
   - Environment: leave empty
3. **Turn the publish step on.** In the GitHub repository: Settings > Secrets
   and variables > Actions > **Variables** > New repository variable, name
   `MARKETPLACE_PUBLISH`, value `true`. It is a variable, not a secret: it
   holds nothing sensitive.

## What happens on a release

Pushing a tag `vX.Y.Z` runs `release.yml`:

1. **Installer** builds and tests the installer and the `.vsix`.
2. **Publish release** creates the GitHub release with both files.
3. **Publish to the Marketplace** (only with the variable on) publishes that
   same `.vsix`. The Marketplace then checks it, which can take a few minutes
   before the listing shows the new version.

The first release after the setup creates the listing. Nothing already
released is published retroactively by the workflow.

## If the Marketplace step fails

The GitHub release is already out and is not affected.

- **Re-run the job** from the workflow run's page. The Marketplace refuses a
  version it already has, so a re-run cannot publish twice.
- **Or upload by hand:** on the publisher's page choose **New extension >
  Visual Studio Code** and upload `jawab-X.Y.Z.vsix` from the GitHub release.
  This also works for listing a version that was released before the setup.

To turn publishing off again, set `MARKETPLACE_PUBLISH` to anything else or
delete it.

## The listing's content

- Text: `vscode/README.md` and `CHANGELOG.md`.
- Name, description, categories, keywords, banner colour and links:
  `vscode/package.json`.
- Icon: `assets/icons/icon-256.png`.
- Screenshots: `docs/images/vscode.png` and, in Arabic,
  `docs/images/vscode-ar.png`, shown through their `main`-branch URLs. Refresh
  them with `npm run test:vscode -- --screenshot=docs/images/vscode.png` and
  `npm run test:vscode -- --arabic --screenshot=docs/images/vscode-ar.png`,
  which take them from the real extension in a throwaway VS Code profile. Then
  crop off the title bar, which says "[Extension Development Host]".
