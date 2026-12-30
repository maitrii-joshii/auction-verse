import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { AppError } from '../http/errors';

/**
 * Listing photo uploads (§10, P5.2, EC-P5-04): JPEG/PNG/WebP only, max 4 files, 5 MB each, random
 * server-side names. Files are kept in memory until every check passes, so a rejected request
 * writes nothing to the uploads volume.
 */

export const UPLOAD_MAX_FILES = 4;
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const UPLOAD_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

/** The multipart parser. Size/count limits are enforced here; the type check runs again below. */
export const listingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: UPLOAD_MAX_FILES, fileSize: UPLOAD_MAX_BYTES, fields: 10, fieldSize: 8_000 },
  fileFilter: (_req, file, cb) => {
    if ((UPLOAD_MIME_TYPES as readonly string[]).includes(file.mimetype)) cb(null, true);
    else
      cb(new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only JPEG, PNG and WebP images are allowed'));
  },
}).array('photos', UPLOAD_MAX_FILES);

export function mapUploadError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof multer.MulterError) {
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        return new AppError(413, 'FILE_TOO_LARGE', 'Each photo must be at most 5 MB');
      case 'LIMIT_FILE_COUNT':
      case 'LIMIT_UNEXPECTED_FILE':
        return new AppError(
          400,
          'TOO_MANY_FILES',
          `At most ${UPLOAD_MAX_FILES} photos are allowed`,
        );
      default:
        return new AppError(400, 'UPLOAD_FAILED', 'Could not read the uploaded photos');
    }
  }
  return new AppError(400, 'UPLOAD_FAILED', 'Could not read the uploaded photos');
}

/** Checks the leading bytes, so a renamed executable is not accepted as an image. */
export function detectImageMime(buffer: Buffer): (typeof UPLOAD_MIME_TYPES)[number] | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateUploadFiles(files: Express.Multer.File[]): void {
  if (files.length > UPLOAD_MAX_FILES) {
    throw new AppError(400, 'TOO_MANY_FILES', `At most ${UPLOAD_MAX_FILES} photos are allowed`);
  }
  for (const file of files) {
    if (!(UPLOAD_MIME_TYPES as readonly string[]).includes(file.mimetype)) {
      throw new AppError(
        415,
        'UNSUPPORTED_FILE_TYPE',
        'Only JPEG, PNG and WebP images are allowed',
      );
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Each photo must be at most 5 MB');
    }
    const detected = detectImageMime(file.buffer);
    if (detected === null || detected !== file.mimetype) {
      throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'The file content is not a valid image');
    }
  }
}

/** Writes every validated file under a random name and returns its public `/uploads/...` URL. */
export async function saveUploads(
  files: Express.Multer.File[],
  uploadDir: string,
): Promise<string[]> {
  validateUploadFiles(files);
  if (files.length === 0) return [];

  await fs.mkdir(uploadDir, { recursive: true });
  const urls: string[] = [];
  for (const file of files) {
    const name = `${crypto.randomUUID()}${EXTENSIONS[file.mimetype]}`;
    await fs.writeFile(path.join(uploadDir, name), file.buffer);
    urls.push(`/uploads/${name}`);
  }
  return urls;
}
