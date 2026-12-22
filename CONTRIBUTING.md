# Contributing

Bug reports and ideas are welcome. **Open an issue before writing code**, so we can agree on the approach first.
Report security problems privately: see [SECURITY.md](SECURITY.md).

## Run the tests

You need Node 22 or later (24 for the mobile project).

    cd server && npm ci && npm test
    cd desktop && npm ci && npm test
    cd client && npm ci && npm run build

Keep changes small, add a test for a bug you fix, and explain in the pull request what you tested and on which system.

## License

Linger is licensed under AGPL-3.0-only, and contributions are accepted under the same license.

## Make a release

1. Set the same version in `desktop/package.json`, `mobile/package.json` and `server/package.json`, and update `CHANGELOG.md`.
2. Tag that commit on `main` and push the tag: `git tag v0.2.0 && git push origin v0.2.0`.

GitHub then tests and builds every platform, and publishes the release only if all of them pass.
