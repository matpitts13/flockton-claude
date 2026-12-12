# flockton-claude

The Flockton Seller Tools plugin for Claude: seven skills for small online
sellers, built from the free [Flockton](https://flock-ton.ravenburst.com)
apps. The plugin is the [`flockton/`](flockton/) folder; see its
[README](flockton/README.md) for what it does and what data it touches
(none leaves your machine).

## Install

- **From the Claude directory** (once listed): Customize > Plugins, search "Flockton".
- **From this repository**: in Claude, Customize > Plugins > Add > Add marketplace,
  and enter `matpitts13/flockton-claude`. In Claude Code:
  `/plugin marketplace add matpitts13/flockton-claude`, then `/plugin install flockton@flockton`.

## Develop

- `shared/`: the PDF writer, CSV reader and command-line helpers. Each skill
  needs its own copy (Claude loads one skill folder at a time), so after
  editing, run `npm run sync`. The tests fail if a copy is out of date.
- The rule modules in each skill's `scripts/` (barcode.mjs, ingredients.mjs,
  expenses.mjs…) are copies of the apps' `src/shared/` files, with `.mjs`
  import paths. Keep them in step with the apps.
- `npm test` runs the Node tests. The Python tests need pypdf, pypdfium2,
  Pillow and numpy: `python -m unittest discover -s test -p "test_*.py"`.
- `claude plugin validate ./flockton --profile directory` before every release;
  raise `version` in `flockton/.claude-plugin/plugin.json`.

Not tested here: real prints on each label brand and printer, and scanning
printed barcodes with a handheld scanner. Barcodes are checked by decoding the
rendered PDF in the tests.

MIT license.
