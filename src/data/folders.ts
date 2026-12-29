import type { ImageMetadata } from "astro";

export interface FolderEntry {
  slug: string;
  name: string;
  image: string;
  isPixelArt?: boolean;
}

export interface CategoryEntry {
  slug: string;
  name: string;
  image: string;
  isPixelArt?: boolean;
  folders: FolderEntry[];
}

export interface ResourceItem {
  title: string;
  description: string;
  href: string;
  lang: 'ES' | 'EN';
}

export const ITCH_IO_URL = 'https://nox-pff.itch.io/';
export const COVER_IMAGE = 'https://i.ibb.co/DfpdRNYB/Illustration.png';
const PLACEHOLDER_FOLDER_IMG = 'https://i.ibb.co/gMCqPdcY/Art-Station-Logo.png';
const imageModules = import.meta.glob<{ default: ImageMetadata }>(
  '../assets/*.{png,jpg,jpeg,webp,gif,PNG,JPG,JPEG,WEBP,GIF}',
  { eager: true }
);

function resolveImage(nameOrUrl: string): string {
  if (/^https?:\/\//.test(nameOrUrl)) return nameOrUrl;

  const match = Object.entries(imageModules).find(([path]) => {
    const fileName = path.split('/').pop() ?? '';
    const baseName = fileName.replace(/\.[^.]+$/, '');
    return fileName === nameOrUrl || baseName === nameOrUrl;
  });

  if (!match) {
    console.warn(`[folders.ts] Image not found in src/assets: "${nameOrUrl}"`);
    return nameOrUrl;
  }

  return match[1].default.src;
}

export const CATEGORIES: CategoryEntry[] = [
  {
    slug: 'illustration',
    name: 'Illustration',
    image: resolveImage('CategoryCover_Illustration'),
    folders: [
      { slug: 'character', name: 'Character', image: resolveImage('FolderCover_Character') },
      { slug: 'background', name: 'Background', image: resolveImage('FolderCover_Background') },
      { slug: 'asset', name: 'Asset', image: resolveImage('FolderCover_Item') },
      { slug: 'key-art', name: 'Key Art', image: resolveImage('FolderCover_KeyArt') },
    ],
  },
  {
    slug: 'animation',
    name: 'Animation',
    image: resolveImage('CategoryCover_Animation'),
    folders: [
      { slug: 'hand-drawn', name: 'Hand-drawn', image: PLACEHOLDER_FOLDER_IMG, isPixelArt: true },
      { slug: 'by-bones', name: 'By bones', image: PLACEHOLDER_FOLDER_IMG },
    ],
  },
  {
    slug: 'concept-art',
    name: 'Concept Art',
    image: resolveImage('CategoryCover_ConceptArt'),
    folders: [
      { slug: 'character', name: 'Character', image: PLACEHOLDER_FOLDER_IMG },
      { slug: 'background', name: 'Background', image: PLACEHOLDER_FOLDER_IMG },
    ],
  },
  {
    slug: 'graphic-design',
    name: 'Graphic Design',
    image: PLACEHOLDER_FOLDER_IMG,
    folders: [
      { slug: 'logo-design', name: 'Logo Design', image: PLACEHOLDER_FOLDER_IMG },
      { slug: 'general', name: 'General', image: PLACEHOLDER_FOLDER_IMG },
    ],
  },
];

export const RESOURCES: ResourceItem[] = [
  {
    title: 'Guía de UI en Videojuegos',
    description: 'Notas sobre jerarquía visual, HUD y legibilidad.',
    href: '/contact',
    lang: 'ES',
  },
  {
    title: 'Checklist de Entrega de Sprites',
    description: 'Atlas, pivotes y nomenclatura para motores 2D.',
    href: '/contact',
    lang: 'ES',
  },
  {
    title: 'Game UI Layout Notes',
    description: 'Hierarchy, contrast, and controller navigation basics.',
    href: '/contact',
    lang: 'EN',
  },
  {
    title: 'Sprite Sheet Handoff Guide',
    description: 'Pivot conventions and export checklist for Unity/UE.',
    href: '/contact',
    lang: 'EN',
  },
];

export function getCategory(slug: string) {
  return CATEGORIES.find((c) => c.slug === slug);
}

export function getFolder(categorySlug: string, folderSlug: string) {
  return getCategory(categorySlug)?.folders.find((f) => f.slug === folderSlug);
}

export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}
