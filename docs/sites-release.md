# Update an existing private ChatGPT Site

Use this workflow only for an existing single-owner installation. Keep its owner, domain, D1, R2, access policy and papers intact. GitHub is the source of truth. The native Sites repository is a release mirror. No direct GitHub integration or automatic deployment is required.

## Release a pinned commit

1. Merge the change on GitHub and record its full SHA. Run `npm test` and `npm run build` at that commit. For self-hosted changes also run `npm run build:selfhost` and the TeX integration test on Debian or Ubuntu.
2. Use the current account’s native Sites source workflow to open a clean checkout of the original Site. Verify owner-only access. Never copy Site configuration or credentials into GitHub.
3. From the GitHub working tree, preview the mirror changes, inspect them, then apply the same SHA. Staging copies application files, migrations and the build entry. It preserves bindings, rejects changes to published migrations and records SITES_SOURCE_COMMIT. Self-hosted credentials, configuration and containers stay out of the release.

~~~sh
SHA="$(git rev-parse HEAD)"
node tools/stage-sites.mjs "$SHA" "$NATIVE_SITE_CHECKOUT"
node tools/stage-sites.mjs "$SHA" "$NATIVE_SITE_CHECKOUT" --apply
~~~

4. Package the mirror with the official Sites workflow. Build with `node src/build.mjs` into dist using the existing .openai/hosting.json. Review migration requirements and prepare backups and rollback before deploying new migrations. Serve browser compiler assets from the same Site.
5. Save and deploy privately. Wait for success, verify the URL and sole owner, then record both SHAs and the version in a private deployment log outside Git. Never make code, data or the Site public to bypass authentication.

For later updates, specify the GitHub SHA and original Site. Keep release credentials in memory and pass them through supported secure channels. Exclude them from arguments, logs, repositories and build output. Never transfer private data between deployments.

Keep release logs outside Git. Check migration compatibility before rollback and preserve persistent data.
