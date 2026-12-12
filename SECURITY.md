# Security

## Reporting a vulnerability

Please report it privately, not in a public issue: open the repository's **Security** tab
and choose **Report a vulnerability**.

Say what is affected, how to reproduce it and what an attacker gains. Never include real
tokens, passwords, keys or cookies.

This is a small volunteer project. Expect an answer within a couple of weeks. We make no
promise about when a fix will be ready.

## Supported versions

Only `main` and the latest release of the `@kiffcollective/bouncer-*` packages.

## What matters most here

Bouncer decides who someone is and what they may do, so the most useful reports concern:

- signing in as someone else, or creating an account without an invitation;
- becoming the administrator of someone else's deployment;
- getting an access token or API key without consent, or using one for another app;
- passing a `can()` check without the permission;
- reading another organization's data or usage in the auth or billing server;
- making a server fetch addresses it should not (for example during outside sign-in).

If you run your own copy: create the administrator account as soon as you have set the
setup token, remove the token afterwards, and keep your copy up to date.
