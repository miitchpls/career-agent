<!-- One purpose per PR, about 400 changed lines at most leaving out tests and translations. -->

- [ ] `scripts/check.sh` passes
- [ ] No fact written by two writers; no rule written both in Python and in TypeScript (docs/reference.md, Invariants)
- [ ] Every read, decide, write sequence inside one `db.write()`
- [ ] Schema change: a numbered migration, its fixture, the migration tests, tried on a copy (`python -m career_agent.migrations --check`)
- [ ] API answer changed: `tests/contract` written again (`--update-contract`) and the UI's types follow
- [ ] Heuristics change: a corpus case for it, every changed snapshot explained
- [ ] `docs/reference.md` and the skill updated; translations in their own commit
- [ ] No personal data in the diff
