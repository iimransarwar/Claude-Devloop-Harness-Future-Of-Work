# Writing the Design section

The Design section answers "how will this be built?" for someone who has only
the spec folder and the repository. The acceptance criteria say what must be
true; the Design says how the parts make it true. A builder who reads both
should not have to invent a name, a state, a rule or a number.

Write decisions, not code. Name a function and give its inputs, outputs and
errors; do not write its body. A rule the tests already pin down is stated
once, where it belongs, and referred to elsewhere.

## How deep, by size

| Size | What the section holds |
| - | - |
| full | Every part. Approaches, Architecture and Behaviour always apply; Architecture and Behaviour each hold at least one diagram. Any other part that truly does not apply says `None: <why>` (a back-end job has no Screens). |
| standard | The parts the change touches, written as fully as for a full spec; `Unchanged` under the others. A bug fix gives the ways to fix it under Approaches and the behaviour before and after under Behaviour. |
| lite | The whole section is one line: `None: <why>`, for example `None: renames a module; no behaviour, data or interface changes.` |

The harness holds a full spec to this at approval. For standard and lite it
checks only that the template's text is gone and that each diagram would
draw; the depth is yours to get right.

## The parts

### Approaches
Two or three real ways to build it, from what the repository already does.
For each: two or three lines on how it would work, then what it costs (time,
complexity, new dependencies) and what it risks. End with the one the person
picked and one line on why each other lost. An option nobody would choose is
not an option: leave it out.

Weigh each against these warning signs, and name the one that applies:
building your own where a proven piece exists (authentication, cryptography,
a parser, a scheduler); a new service, queue, cache or datastore before the
load calls for one; optimising before a measurement says where the time
goes; a new dependency for what the repository or the standard library
already does; complexity the change does not need now; versions that do not
work together.

Count in each cost how well the builder, an agent working from this spec
alone, can build it and prove it: whether it follows patterns the repository
already uses, how much it generates or hides (code generation, heavy
configuration, behaviour wired up by convention), and whether a mistake
shows as a clear error a check can catch. When two approaches are close,
the one whose behaviour a check that fails now can pin down wins.

### Architecture
The parts the change adds or touches, and what each one is responsible for.
Mark which parts are new, which change and which are only used. Say where the
boundaries are: what may call what, and what must never reach past a
boundary (a page never queries the database directly, say). Draw it.

### Data model
For each entity or record: its fields, each with a type, whether it is
required, its allowed values or range, and its default. Give the keys, the
uniqueness rules, how it relates to the others, and what happens to related
records when one is deleted. Say which fields hold personal data. Draw it
when there is more than one entity. For a change, give only what changes,
and say how existing rows are migrated or why none need to be.

### Behaviour
How the main flows run. For a record with a lifecycle, every state, every
move between states, what triggers each move, and who may trigger it. For a
flow across parts or systems, the order of calls and what each returns. For a
decision with branches, each branch and its condition. Draw each one that a
builder would otherwise have to piece together from the text.

### Interfaces
Everything another part, system or test relies on, written exactly as it
will be called:

- a route: method, path, parameters, request body, responses with their
  status codes, and the error for each failure;
- a function: name, parameters with types, return type, and what it throws;
- a command: its name, arguments, output, and exit codes;
- a message or event: its name, its fields, who sends it, and who receives
  it;
- a file: its path, format, and the fields in it.

Use a table when there are more than three.

### Screens
Each screen, page, email or printed output a person sees. Sketch it as text
in a fenced block: where each field, button and message sits, with the names
the tests use. Write out every message the person can see, word for word, or
mark it `(checked by a person)` in the criteria. If there is a mock-up,
link it and still write the sketch, so the folder stands on its own.

```text
+---------------------------------------------+
| Request leave                               |
| Leave type      (o) Annual  ( ) Personal    |
| First day       [2027-02-01]                |
| Last day        [2027-02-05]                |
| Note            [______________________]    |
|                                             |
| [ Submit ]   [ Cancel ]                     |
| ! The last day is before the first day      |
+---------------------------------------------+
```

### Failure and edge cases
A list of what can go wrong or arrive unexpectedly, each with what the
system does and what the person is told:

- input that is empty, too long, wrongly formatted, or from someone not
  allowed;
- the same request twice;
- two people acting on the same record at once;
- a dependency that is down, slow or answers with an error;
- a step that fails half way, and what is left behind.

Each case that matters has a criterion.

### Security and performance
Who may do each action, by role. How data is protected in storage and on
the wire, and what must never be logged. Every limit as a number: sizes,
time-outs, rates, how many at once, how long kept. Say which numbers are
guesses and mark them.

### Glossary
Each term from the domain that the spec uses, with the one meaning it has
here. Add any word that two people could read two ways, such as "request",
"approval", "user" or "closed".

## Diagrams

Diagrams are mermaid blocks: a fence line with `mermaid` after the opening
backticks, the diagram, and a closing fence line. Pick the kind by what the
reader needs to see:

| To show | Use |
| - | - |
| the parts and what may call what | `flowchart LR`, or `C4Context` / `C4Container` for systems and services |
| records, their fields and relations | `erDiagram` |
| the states a record moves through | `stateDiagram-v2` |
| the order of calls across parts or systems | `sequenceDiagram` |
| a decision with branches | `flowchart TD` |
| a set of types and how they inherit or compose | `classDiagram` |

Rules that keep diagrams useful:

- one diagram, one idea; split a diagram with more than about fifteen boxes;
- the names in a diagram are the names in the text, the Interfaces and the
  tests, spelt the same;
- every state in a state diagram is reached by a criterion, and every arrow
  has its trigger;
- a diagram adds to the text and never replaces it: a rule (who may approve)
  is written in words as well;
- put a label in double quotes when it holds punctuation, such as
  `A["Submit (draft)"]`.

The first line of each diagram must name its kind; the harness refuses an
approval while a diagram is unclosed, empty or of no known kind. It cannot
check the rest. If the session can draw mermaid (a preview, an artifact, a
mermaid command), draw each diagram once.

A state diagram for a leave request that a manager decides:

```mermaid
stateDiagram-v2
  [*] --> Submitted: employee submits
  Submitted --> Approved: manager approves
  Submitted --> Rejected: manager rejects with a reason
  Submitted --> Withdrawn: employee withdraws
  Approved --> [*]
  Rejected --> [*]
  Withdrawn --> [*]
```

A sequence for one exchange with another system:

```mermaid
sequenceDiagram
  participant App
  participant Payroll as Payroll API
  App->>Payroll: POST /employees (new starter)
  alt accepted
    Payroll-->>App: 201 with employee id
  else rejected
    Payroll-->>App: 422 with the field at fault
    App->>App: mark the starter "needs attention"
  end
```

An entity diagram:

```mermaid
erDiagram
  LEAVE_REQUEST ||--o{ ATTACHMENT : holds
  LEAVE_REQUEST {
    uuid id PK
    string status
    datetime submitted_at
  }
  ATTACHMENT {
    uuid id PK
    uuid request_id FK
    string file_name
  }
```

## Marking guesses

Whenever the spec decides something the person did not, mark it where it is
decided, by what a wrong guess would cost:

- `[ASSUMED high: …]`: a wrong guess builds the wrong thing, breaks a check,
  loses or exposes data, or has to be torn out later. The approval dialog
  shows these word for word, and the approved message repeats them.
- `[ASSUMED medium: …]`: a wrong guess means rework inside one part.
- `[ASSUMED low: …]`: a wrong guess is cheap to change later.

A guess the person must make before anything is built is not an assumption:
it is `[NEEDS CLARIFICATION: …]`, which refuses approval until it is
answered.
