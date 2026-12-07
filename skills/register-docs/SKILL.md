---
name: register-docs
description: Use when a task adds a feature or changes what a feature does in a project that has a docs/product/ folder or a "Product documentation" section in AGENTS.md, when asked to write, update or check product or feature documentation, a feature page, the feature graph or the glossary, or when asked to write in Simplified Technical English or plain English for non-technical readers.
---

# Product documentation

`docs/product/` explains the product to a person who does not write code. A
developer or an agent reads the same pages. They are committed with the code, in
the same commit as the change they describe.

```
docs/product/
├── index.md       the product in one page, the feature list, the feature graph
├── glossary.md    one meaning for each term
└── features/
    └── <feature>.md
```

## When a page changes

A task that adds a feature, or changes what a feature does, changes its page. A
task that only changes how the code is arranged does not.

1. Open `docs/product/features/<feature>.md`. If there is none, create it from
   `.register/templates/feature.md` (the format is also below).
2. Rewrite the sections so they say what is true **now**. Do not leave the old
   text and add the new text under it.
3. Add your task id to `tasks`. Add one line at the end of "Changes":
   `- 2026-12-07: Added a cap of 50 on the fee. Task T-20261207-sz-1.`
4. If the page is new or its `depends_on` changed, rebuild the list and the graph
   in `index.md` (below). If the top of `index.md` is still the comment it came
   with, replace it with three or four sentences that say what the product is
   and who uses it.
5. Add each new term to `glossary.md`.
6. Put the page paths in your task's `docs` field, and in the memory file under
   `## Docs`. Write `none` there when you changed no page. It is never left empty.
7. Commit the pages with the code.

## The page

```markdown
---
feature: late-fees             # the file name without .md
title: Late fees
status: built                  # planned | built | removed
depends_on: [invoices, tax]    # other features this one needs
tasks: [T-20261207-sz-1]       # every task that built or changed it
---
## What it does
An invoice that is not paid on time gets a late fee.
The fee is 1.5% of the invoice total.

## How to use it
1. Open the invoice.
2. Read the amount in "Late fee".

## Rules
- The fee starts 31 days after the due date.
- A paid invoice has no fee.

## How it works (for developers)
The fee is calculated when the invoice is read. It is not stored.
The code is in `src/domain/invoice.js`.

## Changes
- 2026-12-07: Added. Task T-20261207-sz-1.
```

"What it does", "Rules" and "Changes" are always there. Leave out "How to use it"
when nobody uses the feature directly. A feature that is taken away keeps its page,
with `status: removed` and a line under "Changes".

## How to write it

These are the rules of Simplified Technical English that matter most. They make
a page that a person can read once and act on.

| Rule | Not this | This |
| --- | --- | --- |
| A sentence that tells someone to do something has 20 words or fewer. A sentence that describes has 25 or fewer. | When the invoice has been open for a period of more than thirty days past the due date, the system will proceed to add a fee. | The system adds a fee 31 days after the due date. |
| One instruction in each sentence. | Open the invoice and check the fee, then pay it. | 1. Open the invoice. 2. Read the fee. 3. Pay the invoice. |
| Use the active voice. Say who or what does it. | The fee is added by the system. | The system adds the fee. |
| Use the simple present for what the product does. | The fee will be calculated. | The system calculates the fee. |
| Start an instruction with the verb. | You should open the invoice. | Open the invoice. |
| One word has one meaning, and one thing has one name. Use the glossary's word every time. | bill, invoice and statement for the same thing | invoice |
| Use the short common word. | utilise, commence, terminate, prior to | use, start, stop, before |
| Give the number. | a short time, a small fee | 30 days, 1.5% |
| Put a condition before the instruction it controls. | Pay the invoice if it is open. | If the invoice is open, pay it. |
| One topic in each paragraph, and no more than 6 sentences. | | |
| Do not write three nouns in a row. | invoice fee calculation rule | the rule that calculates the fee on an invoice |
| No slang, no idioms, no jokes, no "simply" or "just". | Just hit pay and you're good to go. | Select "Pay". |

Code names (a file, a function, a field) go only in "How it works (for
developers)", in backticks. The other sections use the words the product shows a
person.

Say "written to Simplified Technical English rules" about these pages, not "STE100
compliant": that standard also has an approved dictionary, which is not part of
this skill.

## The glossary

```markdown
- **invoice**: A request for payment that the product sends to a customer.
- **late fee**: An amount the product adds to an invoice that is not paid on time.
```

In alphabetical order. A term is added the first time a page needs it. If a page
needs a word in a second meaning, pick another word.

## The feature list and the graph in index.md

Both are rebuilt from the feature pages. Never edit them to say something the
pages do not.

1. Read `feature`, `title`, `status` and `depends_on` from every page in
   `features/` whose status is not `removed`.
2. "Features" is one line per page, in alphabetical order:
   `- [Late fees](features/late-fees.md): Adds a fee to an invoice that is not paid on time.`
3. "Feature graph" is one mermaid block: a line for each feature, then a line for
   each dependency, both in alphabetical order.

````markdown
```mermaid
graph TD
  invoices
  late-fees
  tax
  late-fees --> invoices
  late-fees --> tax
  tax --> invoices
```
````

`late-fees --> invoices` means late fees need invoices. A name in `depends_on`
must be the `feature` of a page that exists: write that page first, even if it
only has "What it does".

## Do not

- Describe a plan, a history or a discussion. A page says what the product does now.
- Copy text from one page to another. Link to the other page.
- Put anything in `index.md` that is not on a feature page.
- Leave a page behind: if your task changed what a feature does and the page does
  not say so, the task is not finished.
