# Art sources

Source files that are **not** shipped with the game. Files the game loads live in `public/`.

| Source | Shipped as | How it was made |
|---|---|---|
| `call-of-ducky-logo-source.png` (1536×1024, white background) | `public/logo.png` | White background connected to the edges made transparent, trimmed, scaled to 1200 px wide |
| same | `public/favicon.png` (64 px), `public/icon-180.png` (180 px) | Square crop of the duck's head from `logo.png` |

To regenerate (ImageMagick):

```sh
magick art/call-of-ducky-logo-source.png -bordercolor white -border 1 -alpha set -fuzz 4% \
  -fill none -draw "color 0,0 floodfill" -shave 1x1 -trim +repage -resize '1200x>' public/logo.png
magick public/logo.png -crop 360x360+385+28 +repage -resize 180x180 public/icon-180.png
magick public/icon-180.png -resize 64x64 public/favicon.png
```
