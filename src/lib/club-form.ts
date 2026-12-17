export interface ClubCreateFormValues {
  name: string;
  slug: string;
  slugEdited: boolean;
  sport: string;
  region: string;
  location: string;
  description: string;
  phone: string;
  adminUsername: string;
  adminPassword: string;
  viewPassword: string;
  defaultLossFeePerPlayer: number;
}

export const CLUB_SPORT_OPTIONS = ['Cầu lông', 'Pickleball', 'Tennis', 'Bóng đá', 'Bóng bàn', 'Khác'];

export const CLUB_REGION_SUGGESTIONS = [
  'TP. Hồ Chí Minh',
  'Hà Nội',
  'Đà Nẵng',
  'Bình Dương',
  'Đồng Nai',
  'Cần Thơ',
  'Hải Phòng',
];

export const emptyClubCreateForm = (): ClubCreateFormValues => ({
  name: '',
  slug: '',
  slugEdited: false,
  sport: 'Cầu lông',
  region: '',
  location: '',
  description: '',
  phone: '',
  adminUsername: '',
  adminPassword: '',
  viewPassword: '',
  defaultLossFeePerPlayer: 20000,
});

export function toClubSlug(val: string): string {
  return val
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export interface ClubCreateValidationResult {
  message: string | null;
  slugError: string | null;
}

export function validateClubCreateForm(
  values: ClubCreateFormValues,
  existingSlugs: string[] = []
): ClubCreateValidationResult {
  const required = [
    values.name,
    values.adminUsername,
    values.adminPassword,
    values.viewPassword,
    values.phone,
  ];
  if (required.some((item) => !String(item || '').trim())) {
    return {
      message: 'Vui lòng điền đủ Tên CLB, ID Admin, Mật khẩu Admin, Mật khẩu CLB và SĐT.',
      slugError: null,
    };
  }

  if (values.viewPassword.trim() === values.adminPassword.trim()) {
    return {
      message: 'Mật khẩu CLB (để xem) phải khác với Mật khẩu Admin.',
      slugError: null,
    };
  }

  const finalSlug = toClubSlug(values.slug.trim() || values.name);
  if (!finalSlug) {
    return {
      message: null,
      slugError: 'Không thể tạo đường dẫn từ tên CLB này, vui lòng nhập slug thủ công.',
    };
  }
  if (existingSlugs.some((slug) => slug.toLowerCase() === finalSlug)) {
    return {
      message: null,
      slugError: 'Slug này đã được sử dụng, vui lòng chọn slug khác.',
    };
  }

  return { message: null, slugError: null };
}

export function buildClubCreatePayload(values: ClubCreateFormValues) {
  const finalSlug = toClubSlug(values.slug.trim() || values.name);
  return {
    name: values.name.trim(),
    slug: finalSlug,
    adminUsername: values.adminUsername.trim(),
    adminPassword: values.adminPassword,
    viewPassword: values.viewPassword.trim(),
    phone: values.phone.trim(),
    location: values.location.trim(),
    description: values.description.trim(),
    sport: values.sport.trim() || 'Cầu lông',
    region: values.region.trim(),
    defaultLossFeePerPlayer: Number(values.defaultLossFeePerPlayer) || 0,
    currency: 'VND',
  };
}
