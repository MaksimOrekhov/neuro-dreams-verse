// Only the disposable lab container needs this volume. Docker initializes it
// from the image's node-owned home and removes it with compose run --rm.
// Keep the copy, inventory and any sort spill off the 32 MiB /tmp tmpfs.
const scratch = "/home/node";
const copyMedia = 'cp -R -- "$1" "$2/restore"';
export const verifyMedia = `
export LC_ALL=C TMPDIR="$2"
inventory() (
  cd "$1"
  find . -type f -exec sha256sum -- {} + > "$2.raw"
  sort -S 8M "$2.raw" > "$2.sorted"
  sha256sum < "$2.sorted" > "$2.digest"
)
inventory "$1" "$2/source"
inventory "$2/restore" "$2/copy"
read -r original < "$2/source.digest"
read -r restored < "$2/copy.digest"
test "$original" = "$restored"
`;

export function rehearseMedia(run) {
  return run(
    "--volume",
    scratch,
    "--entrypoint",
    "sh",
    "maintenance",
    "-ec",
    copyMedia + "\n" + verifyMedia,
    "media-drill",
    "/data/media",
    scratch,
  );
}
