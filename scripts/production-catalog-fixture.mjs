export function renameEdition(entry, slug, workSlugs) {
  entry.release.id = entry.release.slug = slug;
  entry.release.title = "Collection " + slug;
  for (const [i, work] of entry.works.entries()) {
    work.slug = workSlugs[i];
    work.title = "Illustration " + work.slug;
    for (const [role, variant] of Object.entries(work.variants))
      variant.url = `./releases/${slug}/${work.slug}-v${variant.version}-${role}.webp`;
  }
}

export function fixture(count, total, prefix = "edition") {
  let index = 0;
  return Array.from({ length: count }, (_, i) => {
    const id = prefix + "-" + i;
    const meta = { theme: "Myth", publishedAt: "2026-01-02" };
    const works = Array.from(
      { length: Math.floor(total / count) + (i < total % count ? 1 : 0) },
      () => {
        const n = index++;
        const slug = prefix + "-art-" + n;
        const variants = Object.fromEntries(
          ["thumb", "preview", "download"].map((role) => [
            role,
            {
              url: "./releases/" + id + "/" + slug + "-v1-" + role + ".webp",
              version: 1,
              width: 400,
              height: 800,
              format: "webp",
              bytes: 100,
            },
          ]),
        );
        return {
          ...meta,
          id: n === 0 ? 0 : n === 1 ? Number.MAX_SAFE_INTEGER : n * 37 + 7,
          slug,
          title: "Image " + prefix + " " + n,
          alt: "Illustration",
          tags: ["Illustration"],
          tint: "#abcdef",
          portrait: "50% 50%",
          landscape: "50% 50%",
          palette: ["Red"],
          hair: "Silver",
          light: "Soft",
          variants,
        };
      },
    );
    const members = works.map((w) => w.id);
    return {
      release: {
        ...meta,
        id,
        slug: id,
        title: "Collection " + prefix + " " + i,
        description: "Illustrations",
        number: i + 1,
        cover: members.at(-1),
        members,
        swatches: ["#abc123"],
      },
      works,
    };
  });
}
