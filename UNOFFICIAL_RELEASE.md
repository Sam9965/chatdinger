# Unofficial release procedure

This branch is for fork-only packaging, not part of upstream PR #25. The extension version stays numeric (`2.0.37`); Chrome's display version uses `2.0.37-sam9965.1`. The package and GitHub prerelease tag use `sam9965-v2.0.37-r1`.

**Do not publish yet.** The upstream THIRD_PARTY_NOTICES.md explicitly requires documented distribution rights for every bundled sound and image before public release. The source MIT license alone does not cover media. Obtain permission or verify individual licenses and record each asset's creator, source URL, license, and redistribution terms in `release-media-audit.md`. Replace or remove any asset whose rights are unclear, with corresponding code/tests if needed. The workflow checks the presence of the audit record, not its legal sufficiency. A human must review it and approve publication before creating the tag.

After rights are resolved, review the exact branch contents, ensure Actions is enabled in the fork, and run `npm ci` and `npm run package`. Commit the verified audit and tag that commit:

```sh
git tag sam9965-v2.0.37-r1
git push origin sam9965-v2.0.37-r1
```

The tag-triggered workflow runs the full existing check/package command, produces an explicitly named ZIP and SHA-256 checksum, and publishes only on success to this fork as a prerelease. It never writes to the upstream repository. The public release must be described as unofficial; don't imply maintainer endorsement. Until media rights are resolved, users can inspect the PR and follow the upstream source installation instructions for private local testing.
