# Check the stack: what each dependency is, and what might fail

Run this at step 3, before the interview. What you find shapes the questions
and the approaches, and the person hears at the start, not in the middle of
the build, what might fail.

## What to check

Every dependency the change adds, pins, upgrades or newly relies on: a
library, a framework, a runtime or language version, a build or test tool, a
CI action, a container image, a service's SDK or API version. One the
repository already has and the change only uses as before needs no row,
unless the change runs into a known limit of the version in use.

For each one, find out, from a page you read in this session:

1. **Latest stable release**, and its date. Not a pre-release, beta or
   release candidate.
2. **Known vulnerabilities** in the version the change would use, and in the
   latest: each advisory's ID (CVE or GHSA), its severity, and the first
   version that fixes it.
3. **What it must work with**: the runtime and framework versions it
   supports, its peer dependencies, and the versions the repository already
   pins. Name each conflict, and the newest version that has none.
4. **Support and the road ahead**: maintained (the date of its last
   release), deprecated, or end of life (the date); a next major version
   already announced that breaks what this change would use; a licence
   change.
5. **Do and don't for this version**, from its own documentation: the
   recommended way to do what this change does, the patterns it warns
   against, the configuration the change needs (and any default that is
   unsafe), and what broke since the version the repository has now.

## How to find it: never from memory

Your training data is out of date for versions, advisories and support
dates. Look each fact up and cite the page you read:

- The package registry first, with read-only commands: `npm view <pkg>
  version time engines peerDependencies deprecated`, `pip index versions
  <pkg>`, `cargo search <crate>`, `go list -m -versions <module>`, `gem list
  <gem> --remote --exact`.
- The ecosystem's own audit, where the repository has a lock file and the
  tool is installed: `npm audit --omit=dev`, `pip-audit`, `cargo audit`,
  `govulncheck ./...`. Never install a tool to run it.
- The web, with `WebSearch` to find the page and `WebFetch` to read it: the
  project's release notes and changelog, its documentation and migration
  guides, osv.dev and the GitHub Advisory Database for advisories,
  endoflife.date for support dates.

These only read. In the spec phase never install, upgrade, run `npm audit
fix` or change a lock file.

When a search finds nothing, or two sources disagree, say so in the row. A
fact you could not confirm is `[NEEDS CLARIFICATION: …]` when it decides the
design, or `[ASSUMED high|medium|low: …]` when it does not. Never fill a
cell with what you expect to be true.

## Push back

Do not write a weak choice down quietly. Ask the person, with
`AskUserQuestion`, one dependency per question, when the version chosen (or
the one the repository has):

- is a major version or more behind the latest stable;
- has an advisory its version does not fix;
- does not work with something it meets;
- is deprecated, unmaintained, or reaches end of life within the life of
  this change;
- would be used in a way its documentation warns against.

Each question gives what you found, with the source; what might fail, and
when; and the options, the one you recommend first. Latest is not always
right: when the latest breaks something the repository pins, recommend the
newest version that works with it, and say what moving later will take. A
person who keeps the weaker choice has decided: write the decision in the
row, and the risk under `## Risks and assumptions`.

## Where it goes in the spec

- **`## Stack`**: the table, one row per dependency, then the do's and
  don'ts for each one. Each row links the pages read and gives the date you
  checked (YYYY-MM-DD); approval is refused while a row has no link or no
  date, or the template's row or do-and-don't line is left in. With no
  dependency in play, the section is one line: `None: <why>`.
- **`## Risks and assumptions`**: each thing that might fail later, with what
  sets it off (an end-of-life date, a major version on the way, an advisory
  with no fix yet, a pinned version that blocks an upgrade) and what it would
  cost.
- **`### Approaches`**: the trade-offs between stacks: what each choice wins
  and what it gives up (how long it is supported, what moving later costs,
  what it must work with, what the builder can check).

A row, filled:

```markdown
| examplelib | 4.2.0 | 4.3.1 (2026-10-14) | GHSA-xxxx-xxxx-xxxx (high), fixed in 4.2.3 | Node 20 and later; the repository has Node 22 | maintained | 4.2.3, the person chose the fix over 4.3 | https://github.com/example/examplelib/releases https://osv.dev/list?q=examplelib 2026-12-01 |
```

`examplelib` and its facts are made up to show the shape; look up your own.
