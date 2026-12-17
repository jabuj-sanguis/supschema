# This fork's packages

The `main` branch of this fork is published to GitHub Packages, until its changes are in the original packages. The registry takes only packages scoped to the repository's owner, so `@supschema/core` is published as `@jabuj-sanguis/supschema-core`, with the dependencies on each other as aliases (`scripts/publish-fork.mjs`).

## Publish

Push a tag `fork-v<version>`; `.github/workflows/publish-fork.yml` tests, builds and publishes every package with that version:

```bash
git tag fork-v0.1.0
git push fork fork-v0.1.0
```

## Install

Authenticate to the registry with a token with `read:packages`, e.g. a personal access token (classic), and map the scope:

```ini
# .npmrc of the application, the token from the environment
@jabuj-sanguis:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_PACKAGES_TOKEN}
```

Install the packages under their original names, so imports stay `@supschema/*`:

```json
{
  "dependencies": {
    "@supschema/core": "npm:@jabuj-sanguis/supschema-core@0.1.0",
    "@supschema/common-types": "npm:@jabuj-sanguis/supschema-common-types@0.1.0"
  }
}
```

Every package the application uses directly needs such an entry, of one version. The packages use each other through the same aliases.

## Switch to the original packages

Once the changes are released in the original packages, replace the aliases by their versions, e.g. `"@supschema/core": "^0.1.0"`, and remove the scope from `.npmrc`. The code doesn't change.
