const publicUrl = (import.meta.env.VITE_PUBLIC_URL || 'https://v-arena.houseandlife.vn').replace(/\/+$/, '');
const ownerUrl = (import.meta.env.VITE_BRAND_OWNER_URL || 'https://houseandlife.vn').replace(/\/+$/, '');
const hotline = (import.meta.env.VITE_HOTLINE || '0947 92 43 43').trim();
const ownerPage = `${ownerUrl}/house-and-life`;

export const SITE = {
  serviceKey: 'varena',
  brandName: (import.meta.env.VITE_BRAND_NAME || 'V-ARENA').trim() || 'V-ARENA',
  brandOwner: (import.meta.env.VITE_BRAND_OWNER || 'House & Life').trim() || 'House & Life',
  publicUrl,
  adminUrl: (import.meta.env.VITE_ADMIN_URL || `${publicUrl}/super-admin`).replace(/\/+$/, ''),
  hotline,
  ownerUrl,
  ownerLinks: {
    home: ownerPage,
    utilities: `${ownerPage}#tien-ich`,
    life: `${ownerPage}#life`,
    contact: `${ownerPage}#lien-he`,
    zalo: `https://zalo.me/${hotline.replace(/\D/g, '')}`,
  },
} as const;

export const IS_TEST_BUILD = import.meta.env.VITE_VARENA_TEST === '1';
