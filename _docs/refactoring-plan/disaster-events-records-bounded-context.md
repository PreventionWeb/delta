# Disaster Events + Disaster Records — bounded-context decision

**Decided 2026-11-30.** Step 3 of the DE + DR refactor planning. Inputs: the refreshed Herbrand model
(`docs/behaviour-analysis-3`), graph insights, and
[disaster-events-records-behaviour-gaps.md](disaster-events-records-behaviour-gaps.md).

## Decision

One bounded context, **`app/domains/disaster-events/`** (per ADR-009 nesting), containing two aggregates:

- **`DisasterEvent`**: fields, hazardous-event and DE causality links (persisted via the existing
  `event-causality` context), spatial footprint, attachments, links.
- **`DisasterRecord`**: fields, the link to its disaster event (DR owns it), and its children (breakdown
  entries, sector relations, human effects).

Also inside the context:

- The DE **cost totals** become a projection maintained in the same context from DR children.
- The **cross-aggregate approval rules** become domain services in the context:
  - a disaster event can't be validated or published without an approved linked record;
  - the last approved record of an approved event can't be deleted (and, after G17, unlinked).

  They plug into `validation-workflow`, which already lists `DE`/`DR` entity types.

`event-causality` and `validation-workflow` stay separate contexts.

Left for step 4 (target schema / ER): whether assessments, declarations and responses are separate
aggregates or `DisasterEvent` children, and where human-effects custom config (tenant-level) lives.

## Why not two contexts

DE and DR depend on each other in both directions:

- DE validate/publish reads DR approval statuses.
- DR delete/unlink reads the DE's status.
- Both write the record→event link (DR form and DE form).
- DR children write DE cost totals.

Two contexts would need ports in both directions, which is a dependency cycle. The graph agrees:

- DE core and DR core form **separate aggregate clusters**, so two aggregates.
- They are joined by the cost-rollup decision cluster (`compose-disaster-event` +
  `compose-record-breakdown` + `recalculate-disaster-event-costs`) and by the shared approval cluster,
  so one consistency boundary.

## Scope rule: same behaviour, no schema change

The refactor delivers the current behaviour on restructured code, plus the security fixes from the gap
list. Schema changes happen only if a security fix truly cannot be done in application code; none of the
current security gaps needs one. Step 4 is therefore a mapping of the **current** tables onto the two
aggregates, not a redesign.

Deferred schema options (outside this refactor, decided 2026-11-30):

- Consolidate DE's four attachment tables (`disaster_event_attachment` + assessment, declaration and
  response attachment tables) into one table with a stage discriminator.
- Unify DE's normalized attachment tables and DR's JSONB `attachments` column.
- Delete or retire the orphaned `event` supertype row / legacy `disaster_event.disaster_event_id` column
  (G10, G11).

## Consequences

- The context is large (about 29k lines of legacy surface), so roadmap intents must stay small (HE lesson: 6d-1 was
  too big).
- The context name mirrors `hazardous-events`; `DisasterRecord` is the second aggregate, not a separate
  context.
