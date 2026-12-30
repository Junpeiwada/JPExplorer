/** 内蔵アイコンの種類と拡張子。名前は media/icons の SVG と同じにする */
const KINDS: Record<string, string> = {
  text: "txt log rtf tex rst adoc srt vtt",
  md: "md markdown mdx",
  code: "js mjs cjs jsx ts mts cts tsx vue svelte astro html htm css scss sass less py pyw ipynb rb php java kt kts scala groovy "
    + "c h cc cpp cxx hpp hh ino cs fs vb swift m mm go rs zig dart lua pl r jl ex exs erl hs clj sql sh bash zsh fish ps1 psm1 bat cmd "
    + "asm s glsl hlsl wgsl vert frag scad cshtml razor aspx",
  data: "json jsonc json5 jsonl ndjson xml yaml yml toml geojson gpx kml proto graphql db sqlite sqlite3 parquet",
  conf: "ini conf cfg config env properties editorconfig lock plist reg csproj vbproj fsproj sln slnx props targets gradle",
  image: "png jpg jpeg gif webp avif heic heif bmp tif tiff ico icns svg psd ai eps raw dng cr2 cr3 nef arw raf orf rw2",
  video: "mp4 mov m4v avi mkv webm wmv mpg mpeg m2ts flv",
  audio: "mp3 m4a wav aac flac aif aiff ogg opus wma mid midi",
  pdf: "pdf",
  doc: "doc docx docm odt pages",
  sheet: "xls xlsx xlsm xlsb ods csv tsv numbers",
  slide: "ppt pptx pptm odp",
  zip: "zip 7z rar tar gz tgz bz2 xz zst cab iso dmg jar vsix nupkg",
  cube: "stl 3mf obj step stp iges igs usdz usd gltf glb fbx blend ply f3d dxf dwg",
};
export const ICON_KINDS = ["folder", "file", ...Object.keys(KINDS)];

const byExtension = new Map(Object.entries(KINDS).flatMap(([kind, list]) => list.split(" ").map((ext) => [ext, kind] as const)));

/** key は "dir" か "ext:拡張子"（小文字）。知らないものは無地の紙 */
export function iconKind(key: string): string {
  return key === "dir" ? "folder" : byExtension.get(key.slice(4)) ?? "file";
}
