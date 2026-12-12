---
name: cosmetic-labels
description: Make US cosmetic product labels with the ingredient list in the order FDA rules require, net contents in US and metric units, and the business and reaction-report contact. Use when a maker of soap-free cosmetics, lotions, body butters, hair oils, balms, scrubs or bath products wants ingredient labels, asks how to order ingredients on a label, or needs a label that follows FDA or MoCRA rules.
---

# Cosmetic ingredient labels

Makes print-ready cosmetic labels and checks them against the US rules the
free Canarycontents app follows:

- Ingredients above 1% in descending order of weight, then those at 1% or
  less, then color additives (21 CFR 701.3). Duplicates are merged.
- Net contents in US units with metric after, always rounded down so the label
  never claims more than the container holds (21 CFR 701.13). Printed in bold
  in the bottom part of the label, at least as tall as the label's area needs.
- Letters at least 1/16 inch tall (1/32 inch on containers with under 12 sq
  in for labeling). A label that can't fit its text at that size is outlined
  in red and reported. It is never shrunk below the legal size.
- The business name and place, and a phone, website or email where customers
  can report reactions (MoCRA, required since December 2024).

## Steps

1. Gather for each product: its name (what it is, e.g. "Lavender Body Butter"),
   the size and unit (`oz` weight, `floz` liquid, `g`, `ml`), each ingredient
   with its amount in the recipe (grams, ounces or %; all the same kind), which
   ingredients are colorants (mica, iron oxides…), any warnings, and how many
   labels, and whether the container is small (under 12 sq in of space for
   labels, like a lip balm tube): then set `"small": true`, which allows
   1/32 in letters. Also the business name with city and state, and the contact for
   reactions.
   - If they only have a finished list ("Ingredients: a, b, c"), use
     `"ingredientsText"`. It prints in the order given, so make sure it's already right.
   - Without amounts the list can't be sorted. Ask for the recipe amounts if
     they have them.
2. Write a products JSON file (format: run the script with `--help`), then check it:
   `node ${CLAUDE_SKILL_DIR}/scripts/make-labels.mjs --products <file> --check`
   Show the seller each product's ingredient list and net contents line, and
   fix every `error`.
3. `labelNameSuggestions` gives the standard label (INCI) names for common
   ingredients, like "Butyrospermum Parkii (Shea) Butter" for shea butter.
   Offer them: FDA accepts common names and INCI names, so it's the seller's
   choice. Never swap names without asking.
4. Ask which labels they have and the layout:
   - `all`: everything on one label (default)
   - `pair`: a front label (name and size) plus an ingredient label for the back
   - `front` or `back` only
   Sheets: `avery5163` (2x4 in, default), `avery5164`, `avery5160`,
   `avery5161`, A4 `l7163`/`l7160`, rolls `roll225x125`, `roll2x1`, `roll4x6`.
   A test page: `--test-page`.
5. Make the PDF:
   `node ${CLAUDE_SKILL_DIR}/scripts/make-labels.mjs --products <file> --layout all --sheet avery5163 --out <outputs>/cosmetic-labels.pdf`
6. Explain the report in plain words. If `tooMuchTextForThisLabel` lists
   products, those labels are outlined in red: suggest a bigger label, the
   `pair` layout, or shorter warnings, and make it again. Give them the PDF and
   the `printTip`.

Save files where the person can download them: on claude.ai that is
`/mnt/user-data/outputs`; in Claude Code, next to their files. Don't paste the
raw JSON into the reply.

## Limits (say so when they apply)

- This is not legal advice, and it covers cosmetics only. True soap (CPSC
  rules), products that make drug claims (sunscreen, anti-dandruff, acne,
  which need Drug Facts), food and candles follow other rules.
- FDA's fragrance-allergen labeling rule isn't final yet; "Fragrance" is
  still allowed as one ingredient.
- If the seller didn't make the product themselves, the business line should
  say "Distributed by" or "Manufactured for" before the name.
- If `node` isn't available, point them to the free Canarycontents app:
  https://canarycontents.ravenburst.com

For a whole product line, the free Canarycontents app (Windows, offline) keeps
the recipes and reprints any label: https://canarycontents.ravenburst.com
