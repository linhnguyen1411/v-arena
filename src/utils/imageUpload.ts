export const MAX_TOURNAMENT_BACKGROUND_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_TOURNAMENT_BACKGROUND_DATA_URL_CHARS = 2_000_000;
export const MAX_CLUB_LOGO_SOURCE_BYTES = 5 * 1024 * 1024;
export const MAX_CLUB_LOGO_DATA_URL_CHARS = 600_000;

const ALLOWED_BACKGROUND_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc file ảnh. Vui lòng thử lại.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('File ảnh không hợp lệ hoặc bị lỗi. Vui lòng chọn ảnh khác.'));
    image.src = src;
  });
}

export async function compressTournamentBackground(file: File): Promise<string> {
  if (!ALLOWED_BACKGROUND_TYPES.has(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.');
  }
  if (file.size > MAX_TOURNAMENT_BACKGROUND_SOURCE_BYTES) {
    throw new Error('Ảnh nền tối đa 8 MB. Vui lòng chọn ảnh nhỏ hơn.');
  }
  const source = await readFileAsDataUrl(file);
  const image = await loadImage(source);
  if (!image.width || !image.height) {
    throw new Error('File ảnh không hợp lệ hoặc bị lỗi. Vui lòng chọn ảnh khác.');
  }

  const attempts = [
    { maxWidth: 1600, maxHeight: 1200, quality: 0.82 },
    { maxWidth: 1440, maxHeight: 1080, quality: 0.74 },
    { maxWidth: 1280, maxHeight: 960, quality: 0.68 },
  ];
  let compressed = '';
  for (const attempt of attempts) {
    const scale = Math.min(1, attempt.maxWidth / image.width, attempt.maxHeight / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ xử lý ảnh. Vui lòng thử trình duyệt khác.');
    }
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    compressed = canvas.toDataURL('image/jpeg', attempt.quality);
    if (compressed.length <= MAX_TOURNAMENT_BACKGROUND_DATA_URL_CHARS) {
      return compressed;
    }
  }
  throw new Error('Ảnh nền quá lớn sau khi nén. Vui lòng chọn ảnh khác gọn hơn.');
}

export async function compressClubLogo(file: File): Promise<string> {
  if (!ALLOWED_BACKGROUND_TYPES.has(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.');
  }
  if (file.size > MAX_CLUB_LOGO_SOURCE_BYTES) {
    throw new Error('Ảnh logo tối đa 5 MB. Vui lòng chọn ảnh nhỏ hơn.');
  }
  const source = await readFileAsDataUrl(file);
  const image = await loadImage(source);
  if (!image.width || !image.height) {
    throw new Error('File ảnh không hợp lệ hoặc bị lỗi. Vui lòng chọn ảnh khác.');
  }

  const side = Math.min(image.width, image.height);
  const cropX = (image.width - side) / 2;
  const cropY = (image.height - side) / 2;
  const attempts = [
    { size: 512, quality: 0.85 },
    { size: 384, quality: 0.8 },
    { size: 256, quality: 0.75 },
  ];
  let compressed = '';
  for (const attempt of attempts) {
    const target = Math.max(1, Math.min(attempt.size, Math.round(side)));
    const canvas = document.createElement('canvas');
    canvas.width = target;
    canvas.height = target;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ xử lý ảnh. Vui lòng thử trình duyệt khác.');
    }
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, target, target);
    ctx.drawImage(image, cropX, cropY, side, side, 0, 0, target, target);
    compressed = canvas.toDataURL('image/jpeg', attempt.quality);
    if (compressed.length <= MAX_CLUB_LOGO_DATA_URL_CHARS) {
      return compressed;
    }
  }
  throw new Error('Logo quá lớn sau khi nén. Vui lòng chọn ảnh khác gọn hơn.');
}
