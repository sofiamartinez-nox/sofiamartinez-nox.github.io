import type { ImageMetadata } from 'astro';

interface ManifestImage {
  file: string;
  alt: string;
  caption?: string;
  tags?: string[];
  isPixelArt?: boolean;
  fitMaxHeight?: boolean;
  fullWidth?: boolean;
}
interface ProjectPlacement {
  categorySlug: string;
  folderSlug: string;
}

interface ProjectManifest {
  slug: string;
  title: string;
  categorySlug: string;
  folderSlug: string;
  cover: string;
  date?: string;
  summary?: string;
  software?: string[];
  isPixelArt?: boolean;
  hidden?: boolean;
  images: ManifestImage[];
  placements?: ProjectPlacement[];
}

const manifestModules = import.meta.glob<ProjectManifest>(
  '../content-data/projects/*/manifest.json',
  { eager: true, import: 'default' }
);

const imageModules = import.meta.glob<{ default: ImageMetadata }>(
  '../content-data/projects/*/*.{png,jpg,jpeg,webp,gif,PNG,JPG,JPEG,WEBP,GIF}',
  { eager: true }
);

function resolveProjectImage(projectSlug: string, file: string): string {
  const key = `../content-data/projects/${projectSlug}/${file}`;
  const mod = imageModules[key];
  if (!mod) {
    throw new Error(`Missing image asset for ${projectSlug}: ${key}`);
  }
  return mod.default.src;
}

export const PROJECTS = Object.entries(manifestModules)
  .filter(([, manifest]) => !manifest.hidden)
  .map(([path, manifest]) => {
    const folderSlugFromPath = path.split('/').at(-2)!;
    const slug = (manifest.slug || folderSlugFromPath).trim();
    const categorySlug = manifest.categorySlug.trim().toLowerCase();
    const folderSlug = manifest.folderSlug.trim().toLowerCase();

    const images = manifest.images.map((img, index) => ({
          id: `${slug}-${index + 1}`,
          src: resolveProjectImage(folderSlugFromPath, img.file),
          alt: img.alt,
          caption: img.caption,
          isPixelArt: img.isPixelArt ?? manifest.isPixelArt,
          fitMaxHeight: Boolean(img.fitMaxHeight),
          fullWidth: Boolean(img.fullWidth),
          tags: Array.from(
            new Set((img.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))
          ),
        }));

    // Project tags = unique union of all image tags
    const derivedTags = Array.from(new Set(images.flatMap((img) => img.tags))).sort();
    const placements: ProjectPlacement[] =
      Array.isArray(manifest.placements) && manifest.placements.length > 0
        ? manifest.placements.map((pl) => ({
            categorySlug: pl.categorySlug.trim().toLowerCase(),
            folderSlug: pl.folderSlug.trim().toLowerCase(),
          }))
        : [{ categorySlug, folderSlug }];

    return {
      slug,
      title: manifest.title,
      categorySlug: placements[0].categorySlug,
      folderSlug: placements[0].folderSlug,
      placements,
      coverImage: resolveProjectImage(folderSlugFromPath, manifest.cover),
      date: manifest.date ?? '',
      summary: manifest.summary ?? '',
      software: manifest.software ?? [],
      isPixelArt: manifest.isPixelArt,
      tags: derivedTags,
      images,
    };
  });

export type ProjectEntry = (typeof PROJECTS)[number];

export function getProjectsInFolder(categorySlug: string, folderSlug: string) {
  const targetCat = categorySlug.trim().toLowerCase();
  const targetFolder = folderSlug.trim().toLowerCase();

  return PROJECTS.filter((p) => {
    const list = p.placements?.length
      ? p.placements
      : [{ categorySlug: p.categorySlug, folderSlug: p.folderSlug }];
    return list.some(
      (pl) => pl.categorySlug === targetCat && pl.folderSlug === targetFolder
    );
  });
}
