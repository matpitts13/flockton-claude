---
name: white-background-photos
description: Clean up product photos for marketplace listings without AI. Turns a light backdrop pure white, fixes color cast and brightness, and crops and centers the product at Etsy, eBay, Shopify, TikTok Shop or Instagram sizes. Use when a seller wants white-background listing photos, to batch-fix dim or yellow product photos, or square marketplace images from photos shot on paper or in a light box.
---

# White-background product photos

Cleans product photos shot on a light, plain backdrop (white or light gray
paper, a sweep, a light box), with no AI and nothing uploaded:

1. Corrects the color cast and brightness from the backdrop's color
2. Turns the backdrop that reaches the photo's edges pure white, with a soft
   edge. White parts inside the product stay as they are.
3. Finds the product, crops to it, and centers it on a marketplace-sized canvas

Same method as the free Egretwhite app.

## Steps

1. Get the photos (JPEG or PNG). iPhone HEIC photos don't open: ask the seller
   to share them as JPG (Settings > Camera > Formats > Most Compatible, or
   AirDrop/email "as JPEG").
2. Pick the size from where they sell:
   - `square2000` (default): Etsy, Shopify, TikTok Shop
   - `square1600`: eBay
   - `portrait1600`: Instagram, Poshmark
   - `landscape2000`: 4:3 banners
   - `original`: keep the photo's shape
3. Run on all photos at once:
   `python3 ${CLAUDE_SKILL_DIR}/scripts/whiten.py <photo1> <photo2> ... --preset square2000 --out-dir <outputs>/white-photos`
4. Look at the report for each photo and pass on its `notes` in plain words:
   - backdrop too dark: it wasn't whitened (shoot on white paper next time)
   - almost everything turned white: the product is close to the backdrop
     color, so rerun that photo with `--tolerance 15`
   - product enlarged: it may look soft, and a closer photo is sharper
   Open one or two results and look at them yourself before saying they're done.
5. Adjust if needed: `--fill 0.75` leaves more white space around the product
   (default 0.85), `--no-crop` keeps the whole photo, `--format png` for PNG.

Cleaned photos are saved as `<name>-white.jpg` and never replace the
originals. Save them where the person can download them: on claude.ai that is
`/mnt/user-data/outputs`; in Claude Code, a folder next to the photos. Don't
paste the raw JSON into the reply.

## Things to know

- It works on light, plain backdrops that reach the edges of the photo. A busy
  background (a table, a room) needs a real cutout tool, and this won't fake one.
- Shadows touching the product may stay light gray; that usually looks natural.
- Needs Python with Pillow and numpy (scipy makes it faster). If they're
  missing, point the seller to the free Egretwhite app (Windows):
  https://egretwhite.ravenburst.com
