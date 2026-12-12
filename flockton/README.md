# Flockton Seller Tools

Free tools for small online sellers (TikTok Shop, Etsy, eBay, Shopify and
craft markets), built from the free [Flockton](https://flock-ton.ravenburst.com)
apps. Upload your file, say what you need, and Claude makes a print-ready PDF
or spreadsheet.

![Flockton pigeon](.claude-plugin/icon.png)

## What it does

| Ask Claude for… | Skill | Same rules as |
|---|---|---|
| Packing slips from an order export (TikTok Shop, Etsy, eBay, Shopify, any CSV), two per page or 4x6 | `packing-slips` | [Wrenslip](https://wrenslip.ravenburst.com) |
| Shipping labels two to a letter sheet, trimmed to 4 x 6 in | `shipping-labels` | [Pigeonslip](https://pigeonslip.ravenburst.com) |
| Barcode or SKU labels (Code 128, UPC-A, EAN-13) on Avery sheets or label rolls | `barcode-labels` | [Sparrowtag](https://sparrowtag.ravenburst.com) |
| Cosmetic labels with ingredients in FDA order, net contents and the reaction-report contact | `cosmetic-labels` | [Canarycontents](https://canarycontents.ravenburst.com) |
| Thank-you stickers and package insert cards, with crop marks or on pre-cut sheets | `thank-you-stickers` | [Thankfinch](https://thankfinch.ravenburst.com) |
| White-background product photos at marketplace sizes, without AI | `white-background-photos` | [Egretwhite](https://egretwhite.ravenburst.com) |
| A Schedule C expense report from bank and card statements | `expense-report` | [Tallyjay](https://tallyjay.ravenburst.com) |

## Install

- In Claude (web, desktop or mobile): Customize > Plugins, search for Flockton.
- In Claude Code: `/plugin marketplace add matpitts13/flockton-claude`, then `/plugin install flockton@flockton`.

## How to use it

Attach the file and ask in plain words, for example:

- "Make packing slips from this Etsy orders file, two per page, with my shop name Juniper & Co."
- "Put these three shipping labels two to a page."
- "Barcode labels for these products on Avery 5160."
- "Make ingredient labels for my rosemary hair oil. Here's the recipe in grams."
- "Turn these product photos into white-background squares for Etsy."
- "Sort this year's card statement into Schedule C categories."

Claude asks for anything it needs (label sheet, layout, sizes), runs the
skill's script, explains any problems in plain words (a bad barcode check
digit, a label too small for its text at the legal size, an order with no
address) and gives you the file. Always print at actual size (100%), not
"Fit to page".

## Data and what runs

- **Nothing is uploaded or sent anywhere.** Each skill runs a script bundled in
  this plugin, inside your chat's code sandbox or on your own computer in
  Claude Code. The scripts make no network connections.
- Scripts: Node.js (packing slips, barcode labels, cosmetic labels, stickers,
  expense report) using only Node's built-in modules; Python (shipping labels:
  pypdf and Pillow, plus pypdfium2, PyMuPDF or pdfplumber when present to find the label
  on a full page; photos: Pillow and numpy, plus scipy when present). Nothing
  is downloaded or installed.
- The skills only read the files you give them and write the files they make.
- The links in the skills point to the free Flockton apps, for people who
  print every day. Following them is up to you.

## Limits

- Not legal or tax advice. Cosmetic labels follow FDA cosmetic rules (21 CFR
  701.3 and 701.13) and MoCRA's contact rule, not soap (CPSC), drug or food
  rules. The expense report is a starting point for your tax preparer.
- Photo cleanup needs a light, plain backdrop; it doesn't cut products out of
  busy backgrounds.
- Text prints in Helvetica. Characters outside Western European alphabets show
  as "?", and Claude tells you when that happens.

## License and source

MIT. Source, tests and issues: https://github.com/matpitts13/flockton-claude.
Feedback: support@ravenburst.com
