# Example: a finished spec and its features

A small web app (Node, Express, a SQL database, tests with a test runner
under `tests/`) gains a password reset. This is a new feature, so the size is
full: three rounds of questions, 5 to 15 criteria, and every Design part with
its diagrams. The names, paths and
commands below are an example; use the ones your repository has.

## specs/password-reset/SPEC.md

The spec is shown inside a four-backtick fence so its own diagrams can use
the usual three.

````markdown
# password-reset
Kind: new feature · Size: full
Related specs: login (the session and password hashing), email-verify (sending mail, token table)

## Intent
A user who has forgotten their password can set a new one from a link sent
to their email address, without help from support. Nobody else can use that
link, and asking for one does not reveal whether an address has an account.

## Context
- Sign-in lives in src/auth/login.ts; passwords are hashed with the helper in
  src/auth/hash.ts (reused, not changed).
- Mail goes through src/mail/send.ts; in tests it is replaced by the fake in
  tests/helpers/mail.ts, which records what was sent.
- email-verify already keeps single-use tokens in the tokens table
  (src/db/tokens.ts): this spec adds a "reset" kind beside "verify".
- Routes are registered in src/routes.ts; tests drive them with the request
  helper in tests/helpers/app.ts. One test file runs with
  `npm test -- tests/password-reset.test.ts`.

## Stack
None: the reset reuses the hashing, mail and token code the service already
has (Context); no dependency is added, pinned or upgraded.

## Constraints
- The reset link must not show whether an address has an account (same page
  and the same answer time for a known and an unknown address).
- Tokens are stored hashed, as email-verify stores its tokens.
- No change to the login form or the session cookie.
- Works with the existing mail settings; no new service.

## Out of scope
- Changing a password while signed in (a separate spec).
- Text messages or other channels for the link.
- Locking an account after repeated reset requests.

## Acceptance criteria
1. Asking for a reset for a known address sends one email holding a link with a token.
2. Asking for a reset for an unknown address sends no email and shows the same confirmation page as for a known one.
3. Opening a valid link shows a form for a new password.
4. Submitting the form with a new password of at least 12 characters changes the password: the new one signs in and the old one does not.
5. A new password shorter than 12 characters is refused with a message, and the password is unchanged.
6. A link used once is refused on a second use.
7. A link older than 60 minutes is refused.
8. Asking for a second reset makes the first link invalid.
9. The email's wording and the confirmation page read clearly to a non-technical user (checked by a person).

## Design

### Approaches
1. **A "reset" kind in the existing tokens table** (picked). email-verify
   already issues, hashes, expires and spends single-use tokens there; reset
   adds a kind and reuses all of it. Cost: one column value and a query on
   (user, kind). Risk: a bug in the shared token code now affects both flows,
   which the existing email-verify tests guard.
2. **A signed, self-contained link** (a token that carries the user and the
   expiry, signed with a server key). No table rows, but a link cannot be
   spent once or replaced by a newer one without keeping state anyway, so
   criteria 6 and 8 would bring the table back. Lost for that reason.
3. **A separate reset_tokens table.** The same as 1 with duplicated code and
   a second migration. Lost: nothing gained over 1.

### Architecture
New: `src/auth/reset.ts` (the four handlers and the rules). Changed:
`src/routes.ts` (registers them), `src/db/tokens.ts` (the "reset" kind and
`replaceTokens`). Used as they are: `hash.ts`, `send.ts`, the session code.
The handlers never touch the tokens table directly: they go through
`tokens.ts`.

```mermaid
flowchart LR
  Browser -->|forms| Routes["src/routes.ts"]
  Routes --> Reset["src/auth/reset.ts (new)"]
  Reset --> Tokens["src/db/tokens.ts (changed)"]
  Reset --> Hash["src/auth/hash.ts"]
  Reset --> Mail["src/mail/send.ts"]
  Tokens --> DB[("tokens table")]
```

### Data model
The tokens table gains a value, not a column: `kind` may now be `"reset"` as
well as `"verify"`.

| Field | Type | Rule |
| - | - | - |
| id | uuid | primary key |
| user_id | uuid | the account; required |
| kind | text | `"verify"` or `"reset"` |
| token_hash | text | SHA-256 of the token; the token itself is never stored |
| expires_at | timestamp | issued_at + 60 minutes for `"reset"` |
| spent_at | timestamp, null | set when the link is used or replaced |

No migration: existing rows are all `"verify"`.

### Behaviour
A reset link's life:

```mermaid
stateDiagram-v2
  [*] --> Issued: reset requested for a known address
  Issued --> Spent: new password set (criterion 4)
  Issued --> Replaced: a newer reset requested (criterion 8)
  Issued --> Expired: 60 minutes pass (criterion 7)
  Spent --> [*]
  Replaced --> [*]
  Expired --> [*]
```

Asking for a reset:

```mermaid
sequenceDiagram
  actor User
  participant Reset as reset.ts
  participant Tokens as tokens.ts
  participant Mail as send.ts
  User->>Reset: POST /reset (email)
  alt known address
    Reset->>Tokens: replaceTokens(userId, "reset")
    Tokens-->>Reset: new token
    Reset->>Mail: send reset email with the link
  else unknown address
    Reset->>Reset: send nothing
  end
  Reset-->>User: 200, the same confirmation page either way
```

### Interfaces
| Route | Takes | Answers |
| - | - | - |
| `GET /reset` | nothing | 200, the request form |
| `POST /reset` | `email` | 200, the confirmation page `reset-sent`, for any address |
| `GET /reset/:token` | the token in the path | 200 with the new-password form; 410 with `reset-invalid` for a spent, replaced, expired or unknown token |
| `POST /reset/:token` | `password` | 303 to `/login` on success; 400 with `reset-form` and "Use at least 12 characters" for a short one; 410 as above |

`replaceTokens(userId: string, kind: "reset"): Promise<string>` in
`src/db/tokens.ts` spends every unspent token of that kind for the user and
returns a new one.

### Screens
```text
reset-sent                          reset-form
+-------------------------------+   +--------------------------------+
| Check your email              |   | Choose a new password          |
| If an account uses that       |   | New password [______________]  |
| address, we have sent a link. |   | [ Save password ]              |
| It works for 60 minutes.      |   | ! Use at least 12 characters   |
+-------------------------------+   +--------------------------------+
```

### Failure and edge cases
- An unknown address: no email, the same page (criterion 2).
- A second request: the first link stops working (criterion 8).
- Mail sending fails: the page is the same; the failure is logged without
  the address or token. [ASSUMED medium: the person would rather a silent
  retry by the user than an error that reveals the address exists]
- Two tabs submit the same link: the first wins; the second gets 410.

### Security and performance
- Tokens: 32 random bytes, URL-safe; stored as SHA-256 only; compared in
  constant time.
- The request logger leaves out the path of `/reset/:token`.
- No rate limit in this change (out of scope). [ASSUMED high: support will
  accept reset spam until the lockout spec lands]

### Glossary
- **Reset link**: the URL in the email, holding one token.
- **Spent**: used once, or replaced by a newer reset; refused from then on.

## Risks and assumptions
Mark each guess where the spec makes it: the word ASSUMED, then high, medium
or low for what a wrong guess would cost, a colon and the guess, all in square
brackets. The approval dialog lists them, the high ones word for word.
- Assumed: every account has a verified email address (true since email-verify; older accounts were migrated then).
- Risk: the answer time could still differ for unknown addresses if mail sending is slow; criterion 2 checks the page, not the timing.
- Risk: a token left in server logs. The request logger must not log the path of the reset route.

## Notes for the reviewer
- Criterion 9 is checked by a person: read the email text in src/mail/templates/reset.txt and the page in src/views/reset-sent.html.
- The paths that matter: src/auth/reset.ts (new), src/db/tokens.ts, src/routes.ts.
- This is wrong if a token is ever stored or logged in plain text.
- First-reader check: 5 guesses; 3 answered from the code (token length, the logger's skip list, the 303 target), 1 settled as an assumption (mail failure), 1 answered by the person (no rate limit yet: criterion list unchanged).
````

## specs/password-reset/features.json

Every criterion but 9 is covered. Each `check` runs one named test and exits
0 only when that test passes. Before anything is built each one fails because
the route or the behaviour is missing (a 404, an email not sent), not
because of a typo or a missing test file.

```json
[
  {
    "id": "reset-email-known",
    "description": "a reset for a known address sends one email with a token link",
    "check": "npm test -- tests/password-reset.test.ts -t 'sends one email for a known address'",
    "criteria": [1],
    "dependsOn": []
  },
  {
    "id": "reset-email-unknown",
    "description": "an unknown address gets no email and the same page",
    "check": "npm test -- tests/password-reset.test.ts -t 'unknown address'",
    "criteria": [2],
    "dependsOn": []
  },
  {
    "id": "reset-form",
    "description": "a valid link shows the new-password form",
    "check": "npm test -- tests/password-reset.test.ts -t 'valid link shows the form'",
    "criteria": [3],
    "dependsOn": ["reset-email-known"]
  },
  {
    "id": "reset-sets-password",
    "description": "a long enough password is set; a short one is refused",
    "check": "npm test -- tests/password-reset.test.ts -t 'sets the new password'",
    "criteria": [4, 5],
    "dependsOn": ["reset-form"]
  },
  {
    "id": "reset-link-single-use",
    "description": "a used, expired or replaced link is refused",
    "check": "npm test -- tests/password-reset.test.ts -t 'refuses a spent link'",
    "criteria": [6, 7, 8],
    "dependsOn": ["reset-form"]
  }
]
```

## What the self-check reported (step 11)

- Kind new feature, size full: 9 criteria (5 to 15), all binary.
- 8 criteria covered by 5 features; criterion 9 checked by a person and
  listed for the reviewer.
- 5 checks run: each fails because the reset route answers 404 or no email
  is sent.
- Design: every part filled; three diagrams (architecture, the link's
  states, the request sequence), each drawn once in a preview.
- The names in the diagrams, the Interfaces table and the tests agree
  (`reset-sent`, `reset-form`, `reset-invalid`, `replaceTokens`).
- First-reader check run: 5 guesses, all settled.
- One high-impact assumption for the person to confirm: "support will
  accept reset spam until the lockout spec lands".
- No open question. Ready for the person to read and run `/devloop approve`.
