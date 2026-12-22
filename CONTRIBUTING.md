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
