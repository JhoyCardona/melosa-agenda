import multer from 'multer';

const storage = multer.memoryStorage();

// Thrown by the fileFilter below. A dedicated class lets the top-level error
// handler (index.ts) show this message to the client while hiding every other
// unexpected error, whose message may carry internal details (DB host, etc.).
export class UploadFileTypeError extends Error {}


const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 }, // 8 MB máximo
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new UploadFileTypeError('Solo se permiten archivos de imagen'));
    }
  },
});

export default upload;