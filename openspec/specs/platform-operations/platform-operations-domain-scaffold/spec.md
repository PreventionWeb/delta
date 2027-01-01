# platform-operations-domain-scaffold Specification

## Purpose

Establishes the empty ADR-009 / ADR-010 bounded-context directory layout under
`app/domains/platform-operations/` with zero framework or runtime code.

## Requirements

### Requirement: Platform Operations bounded-context directory layout

`app/domains/platform-operations/` SHALL contain the ADR-009 / ADR-010 layer directories (`domain/`, `application/use-cases/`, `application/ports/`, `application/dto/`, `infrastructure/`, `presentation/web/`), tracked in git via `.gitkeep` files, with zero production code or framework imports added in this scaffold step.

#### Scenario: All six layer directories exist with .gitkeep placeholders

- **WHEN** the repository tree under `app/domains/platform-operations/` is inspected
- **THEN** `.gitkeep` files SHALL exist at `domain/.gitkeep`, `application/use-cases/.gitkeep`, `application/ports/.gitkeep`, `application/dto/.gitkeep`, `infrastructure/.gitkeep`, and `presentation/web/.gitkeep`

#### Scenario: No framework or backend.server code is introduced during scaffolding

- **WHEN** files under `app/domains/platform-operations/` are inspected after Phase 1a
- **THEN** zero `.ts` or `.tsx` files SHALL exist in `app/domains/platform-operations/`
- **AND** zero imports from `drizzle-orm`, `@nestjs`, or `~/backend.server` SHALL be present
