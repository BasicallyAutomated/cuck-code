---
title: Work on a server, and sign in again
summary: Open the same work from this window, a phone or another computer, and what to do when the server signs you out.
category: work
keywords: server, home server, network, lan, phone, sign in, signed out, password, certificate, fingerprint, restart
features: code
related: getting-started, use-claude-code-inside
updated: 2026-11-23
order: 40
---

## One computer does the work

{appName} can run on one computer, such as a home server, and be opened from others:

- **From a phone or another browser:** on the server, turn on **Settings › Open on my network** with a password.
  Open the address it shows, and enter the password once.
- **From a desktop window:** in **Settings › Where this window works**, choose **Connect to a server…**, check that
  the certificate fingerprint matches the one the server shows, and enter its password.

## Staying signed in

A sign-in lasts 30 days. Restarting or updating the server does not sign anyone out. You are signed out when:

- the 30 days are up;
- someone changes or removes the server's password (a change made from a phone keeps that phone signed in);
- the server's page is turned off, or switched between HTTPS and plain HTTP;
- you choose to sign out.

## When the server signs you out

{appName} says **Signed out of** the server instead of showing an error on every page. Choose **Sign in again** and
enter the password. A desktop window keeps the certificate you checked, so you only need the password. Your work on
the server is still there.

## When the certificate changed

If the server presents a different certificate from the one you checked, the window sends it nothing and says so.
If you changed the certificate yourself, choose **Check the new certificate** and compare the new fingerprint.
If you did not, something else may be answering in its place: use this computer until you know why.

## When the engine is not answering

The pages say the app's engine is not answering. Check that the server, or the app on it, is running, then try
again.
