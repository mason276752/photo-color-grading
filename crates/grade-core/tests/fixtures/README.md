# Test fixtures

- `synthetic.dng`: 96 × 64 RGGB Bayer DNG, 14-bit, two colour matrices and an as-shot neutral of
  (0.5, 1, 0.7). The pixels are a synthetic colour gradient (no photograph), written once with
  LightCraft's own DNG writer (`lightcraft_raw::write_dng`). It is a file, not code, so the tests
  don't depend on that writer's API.
- `formats/sample.*`: one synthetic 96 × 64 scene (a colour gradient with a red block, no
  photograph) in every format LightCraft imports besides raw: JPEG, PNG, TIFF, WebP, PSD,
  JPEG XL and AVIF written by LightCraft's own export, HEIC by craft-heif's lossless synthetic
  writer (`craft_heif::testdata`), GIF and BMP by craft-image-codecs. Made once; they are files,
  so the tests don't depend on those writers' APIs.
