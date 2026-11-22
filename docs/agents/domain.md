# Domain Docs

## Before Exploring

Read `GLOSSARY.md` at the repo root and ADRs in `docs/adr/` relevant to the work.

If either is absent, proceed silently. `/domain-modeling` creates domain docs when terms or decisions are resolved.

## File Structure

- `GLOSSARY.md`: domain vocabulary for the repo.
- `docs/adr/`: architecture decisions for the repo.

## Use the Glossary's Vocabulary

Use the terms defined in `GLOSSARY.md` when naming domain concepts in issues, proposals, hypotheses, and tests. Respect any synonyms the glossary explicitly avoids.

If a needed concept is missing, reconsider whether the project uses it. Note a real vocabulary gap for `/domain-modeling`.

## Flag ADR Conflicts

If a proposal contradicts an existing ADR, name the ADR and explain why the decision should be reconsidered.
